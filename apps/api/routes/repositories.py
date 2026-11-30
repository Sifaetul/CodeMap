from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File
from sqlalchemy.orm import Session
from uuid import UUID
import os

from packages.shared.models import Project, User, Repository, RepositorySnapshot, AnalysisJob
from apps.api.schemas.repository import GithubImportRequest, RepositoryResponse
from apps.api.core.deps import get_db, get_current_user
from packages.shared.utils.workspace import cleanup_workspace, get_workspace_dir
from packages.shared.utils.git import clone_repository, GitError, validate_github_url
from packages.shared.utils.zip import MAX_ZIP_SIZE, ZipExtractionError, extract_zip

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

def _enqueue_github_snapshot(db: Session, repo: Repository):
    """Create a snapshot & job, clone the GitHub repo, and dispatch background analysis."""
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
        clone_repository(repo.url, workspace_dir)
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


@router.post("/{project_id}/repositories/github", response_model=RepositoryResponse)
def import_github_repository(
    project_id: UUID,
    request: GithubImportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    project = verify_project_access(project_id, db, current_user)
    
    if not validate_github_url(request.url):
        raise HTTPException(status_code=400, detail="Invalid GitHub URL")

    repo = db.query(Repository).filter(Repository.project_id == project.id, Repository.url == request.url).first()
    if not repo:
        repo = Repository(project_id=project.id, url=request.url, source_type="github")
        db.add(repo)
        db.commit()
        db.refresh(repo)

    _enqueue_github_snapshot(db, repo)
    return repo


@router.post("/{project_id}/repositories/reanalyze", response_model=RepositoryResponse)
def reanalyze_github_repository(
    project_id: UUID,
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

    _enqueue_github_snapshot(db, repo)
    return repo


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
