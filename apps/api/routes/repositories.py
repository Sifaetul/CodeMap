from fastapi import APIRouter, Body, Depends, HTTPException, Query, status, UploadFile, File
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session
from typing import Optional
from uuid import UUID
import os
import httpx

from packages.shared.models import (
    AnalysisFinding,
    AnalysisJob,
    CodeEntity,
    Project,
    Repository,
    RepositorySnapshot,
    User,
)
from packages.shared.models.code_entity import File as RepoFile
from packages.shared.models.relationship import CallRelationship, Dependency
from apps.api.schemas.repository import GithubImportRequest, RepositoryResponse
from apps.api.core.deps import get_db, get_current_user
from packages.shared.utils.workspace import cleanup_workspace, get_workspace_dir
from packages.shared.utils.git import clone_repository, GitError, validate_git_ref, validate_github_url
from packages.shared.utils.zip import MAX_ZIP_SIZE, ZipExtractionError, extract_zip
from packages.shared.branch_diff import compare_branch_architecture

router = APIRouter()

# How analysis jobs run:
#   celery (default) - queued to the Celery worker over Redis (docker-compose setup)
#   inline           - run inside the request (serverless hosts with no long-lived worker)
ANALYSIS_MODE = os.getenv("ANALYSIS_MODE", "celery").lower()
_celery_client = None

def _get_celery_client():
    global _celery_client
    if _celery_client is None:
        from celery import Celery
        redis_url = os.getenv("REDIS_URL", "redis://localhost:6379/0")
        _celery_client = Celery("codeatlas_api", broker=redis_url)
    return _celery_client

def dispatch_analysis(job_id: str, snapshot_id: str, workspace_dir: str):
    if ANALYSIS_MODE == "inline":
        from apps.analyzer.jobs import run_analysis_job
        run_analysis_job(job_id, snapshot_id, workspace_dir)
        return
    # Dispatch to Celery asynchronously without blocking HTTP thread
    _get_celery_client().send_task(
        "apps.worker.main.analyze_repository_task",
        args=[job_id, snapshot_id, workspace_dir]
    )

def verify_project_access(project_id: UUID, db: Session, user: User) -> Project:
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project

class GithubRepoBrowseRequest(BaseModel):
    github_token: str = Field(..., min_length=4, max_length=256)


class GithubReanalyzeRequest(BaseModel):
    branch: Optional[str] = Field(default=None, max_length=128)
    github_token: Optional[str] = Field(default=None, max_length=256)


class BranchCompareRequest(BaseModel):
    base_ref: str = Field(default="main", min_length=1, max_length=128)
    head_ref: str = Field(..., min_length=1, max_length=128)
    url: Optional[str] = Field(default=None, max_length=300)
    github_token: Optional[str] = Field(default=None, max_length=256)


def _enqueue_github_snapshot(
    db: Session,
    repo: Repository,
    branch: Optional[str] = None,
    github_token: Optional[str] = None,
):
    """Create a snapshot & job, clone the GitHub repo, and dispatch background analysis."""
    if branch and not validate_git_ref(branch):
        raise HTTPException(status_code=400, detail="Invalid Git branch or ref format")

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)

    job = AnalysisJob(snapshot_id=snapshot.id, status="PENDING", current_stage="DOWNLOADING", progress="5%")
    db.add(job)
    db.commit()
    db.refresh(job)

    workspace_dir = get_workspace_dir(str(snapshot.id), create=True)
    try:
        clone_repository(
            repo.url,
            workspace_dir,
            github_token=github_token,
            branch=branch,
        )
    except GitError as e:
        db.delete(job)
        db.delete(snapshot)
        db.commit()
        cleanup_workspace(str(snapshot.id))
        raise HTTPException(status_code=400, detail=str(e))

    job.current_stage = "QUEUED"
    job.progress = "10%"
    db.commit()

    dispatch_analysis(str(job.id), str(snapshot.id), workspace_dir)
    return snapshot, job


@router.post("/github/repos")
def list_user_github_repositories(
    payload: GithubRepoBrowseRequest,
    current_user: User = Depends(get_current_user),
):
    """Browse the authenticated user's private & public GitHub repositories via transient PAT."""
    token = payload.github_token.strip()
    try:
        with httpx.Client(timeout=15.0) as client:
            res = client.get(
                "https://api.github.com/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator,organization_member",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept": "application/vnd.github+json",
                    "User-Agent": "codeatlas",
                },
            )
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"GitHub API request failed: {e}")
    if res.status_code == 401:
        raise HTTPException(status_code=401, detail="Invalid or expired GitHub token")
    if res.status_code >= 400:
        raise HTTPException(status_code=400, detail=f"GitHub API returned HTTP {res.status_code}")

    repos = []
    for item in res.json():
        if not isinstance(item, dict) or not item.get("html_url"):
            continue
        repos.append({
            "id": item.get("id"),
            "full_name": item.get("full_name"),
            "name": item.get("name"),
            "html_url": item.get("html_url"),
            "private": bool(item.get("private")),
            "default_branch": item.get("default_branch") or "main",
            "language": item.get("language"),
            "updated_at": item.get("pushed_at") or item.get("updated_at"),
        })
    return {"repositories": repos}


@router.post("/{project_id}/repositories/github", response_model=RepositoryResponse)
def import_github_repository(
    project_id: UUID,
    request: GithubImportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    project = verify_project_access(project_id, db, current_user)
    clean_url = request.url.strip().rstrip("/")
    if clean_url.endswith(".git"):
        clean_url = clean_url[:-4]

    if not validate_github_url(clean_url):
        raise HTTPException(status_code=400, detail="Invalid GitHub URL")

    repo = db.query(Repository).filter(Repository.project_id == project.id, Repository.url == clean_url).first()
    if not repo:
        repo = Repository(project_id=project.id, url=clean_url, source_type="github")
        db.add(repo)
        db.commit()
        db.refresh(repo)

    _enqueue_github_snapshot(
        db,
        repo,
        branch=request.branch,
        github_token=request.github_token,
    )
    return repo


@router.post("/{project_id}/repositories/reanalyze", response_model=RepositoryResponse)
def reanalyze_github_repository(
    project_id: UUID,
    request: Optional[GithubReanalyzeRequest] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Clone and re-analyze the project's most recent GitHub repository without re-entering its URL."""
    project = verify_project_access(project_id, db, current_user)
    repo = (
        db.query(Repository)
        .filter(Repository.project_id == project.id, Repository.source_type == "github")
        .order_by(Repository.created_at.desc())
        .first()
    )
    if not repo:
        raise HTTPException(status_code=404, detail="No GitHub repository found for this project")

    _enqueue_github_snapshot(
        db,
        repo,
        branch=request.branch if request else None,
        github_token=request.github_token if request else None,
    )
    return repo


@router.post("/{project_id}/compare-ref")
def compare_project_branches(
    project_id: UUID,
    payload: BranchCompareRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Compare architecture across two Git branches, tags, or PR refs and build a PR report."""
    project = verify_project_access(project_id, db, current_user)
    target_url = payload.url.strip().rstrip("/") if payload.url else None
    if not target_url:
        repo = (
            db.query(Repository)
            .filter(Repository.project_id == project.id, Repository.source_type == "github")
            .order_by(Repository.created_at.desc())
            .first()
        )
        target_url = repo.url if repo else None

    if not target_url:
        raise HTTPException(
            status_code=400,
            detail="No GitHub repository URL provided or linked to this project.",
        )
    if target_url.endswith(".git"):
        target_url = target_url[:-4]
    if not validate_github_url(target_url):
        raise HTTPException(status_code=400, detail="Invalid GitHub URL")

    try:
        return compare_branch_architecture(
            repo_url=target_url,
            base_ref=payload.base_ref,
            head_ref=payload.head_ref,
            github_token=payload.github_token,
        )
    except GitError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{project_id}/snapshots")
def list_project_snapshots(
    project_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List analysis snapshots and job statuses for a project."""
    project = verify_project_access(project_id, db, current_user)
    rows = (
        db.query(RepositorySnapshot, Repository, AnalysisJob)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .outerjoin(AnalysisJob, AnalysisJob.snapshot_id == RepositorySnapshot.id)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .limit(20)
        .all()
    )
    return [
        {
            "snapshot_id": str(snap.id),
            "source": repo.url,
            "source_type": repo.source_type,
            "created_at": snap.created_at.isoformat() if snap.created_at else None,
            "status": job.status if job else "UNKNOWN",
            "stage": job.current_stage if job else None,
            "progress": job.progress if job else None,
        }
        for snap, repo, job in rows
    ]


def _snapshot_metrics(db: Session, snapshot_id: UUID) -> dict:
    return {
        "files": db.query(func.count(RepoFile.id)).filter(RepoFile.snapshot_id == snapshot_id).scalar() or 0,
        "entities": db.query(func.count(CodeEntity.id)).filter(CodeEntity.snapshot_id == snapshot_id).scalar() or 0,
        "findings": db.query(func.count(AnalysisFinding.id)).filter(AnalysisFinding.snapshot_id == snapshot_id).scalar() or 0,
        "calls": db.query(func.count(CallRelationship.id)).filter(CallRelationship.snapshot_id == snapshot_id).scalar() or 0,
        "imports": db.query(func.count(Dependency.id)).filter(Dependency.snapshot_id == snapshot_id).scalar() or 0,
    }


@router.get("/{project_id}/snapshots/diff")
def diff_project_snapshots(
    project_id: UUID,
    base_id: Optional[UUID] = Query(default=None),
    head_id: Optional[UUID] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Compare two snapshots of a project (defaults to previous vs latest snapshot)."""
    project = verify_project_access(project_id, db, current_user)

    def _owned_snapshot(snap_uuid: UUID):
        return (
            db.query(RepositorySnapshot)
            .join(Repository, RepositorySnapshot.repository_id == Repository.id)
            .filter(Repository.project_id == project.id, RepositorySnapshot.id == snap_uuid)
            .first()
        )

    if base_id and head_id:
        base_snap = _owned_snapshot(base_id)
        head_snap = _owned_snapshot(head_id)
        if not base_snap or not head_snap:
            raise HTTPException(status_code=404, detail="Snapshot not found")
    else:
        recent = (
            db.query(RepositorySnapshot)
            .join(Repository, RepositorySnapshot.repository_id == Repository.id)
            .outerjoin(AnalysisJob, AnalysisJob.snapshot_id == RepositorySnapshot.id)
            .filter(Repository.project_id == project.id)
            .order_by(RepositorySnapshot.created_at.desc())
            .limit(2)
            .all()
        )
        if len(recent) < 2:
            return {"comparable": False, "detail": "At least two snapshots are required for a diff."}
        head_snap, base_snap = recent[0], recent[1]

    base_paths = {
        row[0]
        for row in db.query(RepoFile.path).filter(RepoFile.snapshot_id == base_snap.id).all()
    }
    head_paths = {
        row[0]
        for row in db.query(RepoFile.path).filter(RepoFile.snapshot_id == head_snap.id).all()
    }

    base_entities = {
        (path, etype, name)
        for path, etype, name in (
            db.query(RepoFile.path, CodeEntity.type, CodeEntity.name)
            .join(RepoFile, CodeEntity.file_id == RepoFile.id)
            .filter(CodeEntity.snapshot_id == base_snap.id, CodeEntity.type != "module")
            .all()
        )
    }
    head_entities = {
        (path, etype, name)
        for path, etype, name in (
            db.query(RepoFile.path, CodeEntity.type, CodeEntity.name)
            .join(RepoFile, CodeEntity.file_id == RepoFile.id)
            .filter(CodeEntity.snapshot_id == head_snap.id, CodeEntity.type != "module")
            .all()
        )
    }

    base_findings = {
        (f.type, f.description)
        for f in db.query(AnalysisFinding).filter(AnalysisFinding.snapshot_id == base_snap.id).all()
    }
    head_findings = {
        (f.type, f.description)
        for f in db.query(AnalysisFinding).filter(AnalysisFinding.snapshot_id == head_snap.id).all()
    }

    base_metrics = _snapshot_metrics(db, base_snap.id)
    head_metrics = _snapshot_metrics(db, head_snap.id)
    deltas = {key: head_metrics[key] - base_metrics[key] for key in base_metrics}

    added_files = sorted(head_paths - base_paths)
    removed_files = sorted(base_paths - head_paths)
    added_entities = [
        {"path": p, "type": t, "name": n}
        for p, t, n in sorted(head_entities - base_entities)[:50]
    ]
    removed_entities = [
        {"path": p, "type": t, "name": n}
        for p, t, n in sorted(base_entities - head_entities)[:50]
    ]
    introduced_findings = [
        {"type": t, "description": d}
        for t, d in sorted(head_findings - base_findings)[:30]
    ]
    resolved_findings = [
        {"type": t, "description": d}
        for t, d in sorted(base_findings - head_findings)[:30]
    ]

    return {
        "comparable": True,
        "base_snapshot_id": str(base_snap.id),
        "head_snapshot_id": str(head_snap.id),
        "base_metrics": base_metrics,
        "head_metrics": head_metrics,
        "deltas": deltas,
        "added_files": added_files[:50],
        "removed_files": removed_files[:50],
        "added_entities": added_entities,
        "removed_entities": removed_entities,
        "introduced_findings": introduced_findings,
        "resolved_findings": resolved_findings,
    }

@router.post("/{project_id}/repositories/upload", response_model=RepositoryResponse)
def upload_zip_repository(
    project_id: UUID,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    project = verify_project_access(project_id, db, current_user)
    
    if not file.filename or not file.filename.lower().endswith('.zip'):
        raise HTTPException(status_code=400, detail="Only ZIP files are supported")

    repo = Repository(project_id=project.id, url=file.filename, source_type="zip")
    db.add(repo)
    db.commit()
    db.refresh(repo)

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)

    job = AnalysisJob(snapshot_id=snapshot.id, status="PENDING", current_stage="EXTRACTING", progress="5%")
    db.add(job)
    db.commit()
    db.refresh(job)

    workspace_dir = get_workspace_dir(str(snapshot.id), create=True)
    temp_zip_path = os.path.join(workspace_dir, "upload.zip")

    try:
        uploaded_bytes = 0
        with open(temp_zip_path, "wb") as buffer:
            while True:
                chunk = file.file.read(64 * 1024)
                if not chunk:
                    break
                uploaded_bytes += len(chunk)
                if uploaded_bytes > MAX_ZIP_SIZE:
                    raise ZipExtractionError("ZIP file exceeds maximum allowed size.")
                buffer.write(chunk)
        extract_zip(temp_zip_path, workspace_dir)
        os.remove(temp_zip_path)
    except Exception as e:
        db.delete(job)
        db.delete(snapshot)
        db.commit()
        cleanup_workspace(str(snapshot.id))
        raise HTTPException(status_code=400, detail=f"Failed to process ZIP: {str(e)}")

    job.current_stage = "QUEUED"
    job.progress = "10%"
    db.commit()

    dispatch_analysis(str(job.id), str(snapshot.id), workspace_dir)

    return repo
