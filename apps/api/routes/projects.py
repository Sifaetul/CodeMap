import io
import re
import secrets
import zipfile
from fastapi import APIRouter, Body, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID

from packages.shared.models import Project, User, Repository, RepositorySnapshot, AnalysisJob
from packages.shared.models.code_entity import File
from packages.shared.utils.db_cleanup import delete_project_records
from packages.shared.utils.workspace import cleanup_workspace
from apps.api.schemas.project import ProjectCreate, ProjectResponse, ProjectShareUpdate, ProjectUpdate
from apps.api.core.deps import get_db, get_current_user

router = APIRouter()

@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    project_in: ProjectCreate, 
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    project = Project(
        name=project_in.name,
        description=project_in.description,
        user_id=current_user.id
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return project

@router.get("", response_model=List[ProjectResponse])
def list_projects(
    skip: int = 0, limit: int = 100, 
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    projects = db.query(Project).filter(Project.user_id == current_user.id).offset(skip).limit(limit).all()
    return projects

@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: UUID, 
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project

@router.patch("/{project_id}", response_model=ProjectResponse)
def update_project(
    project_id: UUID,
    project_in: ProjectUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if project_in.name is not None:
        trimmed = project_in.name.strip()
        if not trimmed:
            raise HTTPException(status_code=400, detail="Project name cannot be empty")
        project.name = trimmed
    if project_in.description is not None:
        project.description = project_in.description
    db.commit()
    db.refresh(project)
    return project

@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: UUID, 
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    snapshot_ids = delete_project_records(db, project)
    for snap_id in snapshot_ids:
        cleanup_workspace(snap_id)
    return None


@router.post("/{project_id}/share")
def enable_or_rotate_project_share(
    project_id: UUID,
    payload: Optional[ProjectShareUpdate] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Enable public read-only sharing (or rotate share token) for an owned project."""
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    rotate = bool(payload and payload.rotate)
    if not project.share_token or rotate:
        project.share_token = secrets.token_urlsafe(16)
    project.is_public = True
    db.commit()
    db.refresh(project)
    return {
        "is_public": project.is_public,
        "share_token": project.share_token,
        "share_path": f"/share/{project.share_token}",
        "badge_path": f"/api/public/share/{project.share_token}/badge.svg",
    }


@router.delete("/{project_id}/share")
def revoke_project_share(
    project_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Revoke public read-only sharing for an owned project."""
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    project.is_public = False
    project.share_token = None
    db.commit()
    return {"is_public": False, "share_token": None}


@router.get("/{project_id}/download")
def download_project_files(
    project_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """ZIP of the text files from the project's latest completed analysis."""
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    snapshot = (
        db.query(RepositorySnapshot)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .join(AnalysisJob, AnalysisJob.snapshot_id == RepositorySnapshot.id)
        .filter(Repository.project_id == project.id, AnalysisJob.status == "COMPLETED")
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )
    if not snapshot:
        raise HTTPException(status_code=404, detail="Nothing has been analyzed yet")

    files = db.query(File.path, File.content).filter(File.snapshot_id == snapshot.id, File.content.isnot(None)).all()
    if not files:
        raise HTTPException(status_code=404, detail="No stored files for this analysis")

    root = re.sub(r"[^A-Za-z0-9._-]+", "-", project.name).strip("-") or "project"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for path, content in files:
            safe = path.replace("\\", "/").lstrip("/")
            if ".." in safe.split("/"):
                continue
            zf.writestr(f"{root}/{safe}", content)
    return Response(
        content=buffer.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{root}.zip"'},
    )
