from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from uuid import UUID
from typing import Dict, Any

from packages.shared.models import Project, User, Repository, RepositorySnapshot
from packages.shared.ai.retriever import collect_snapshot_documents
from packages.shared.ai.search import hybrid_code_search
from apps.api.core.deps import get_db, get_current_user

router = APIRouter()


@router.get("/{project_id}/search")
def semantic_code_search(
    project_id: UUID,
    q: str = Query(..., min_length=1, max_length=300),
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """Hybrid TF-IDF semantic search across entity names, file paths, and stored code snippets."""
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return build_semantic_search_payload(db, project, q=q, limit=limit)


def build_semantic_search_payload(db: Session, project: Project, q: str, limit: int = 10) -> Dict[str, Any]:
    """Run hybrid semantic search over the project's latest analyzed snapshot."""
    snapshot = (
        db.query(RepositorySnapshot)
        .join(Repository)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )
    if not snapshot:
        return {"query": q, "results": []}

    docs = collect_snapshot_documents(db, snapshot.id)
    ranked = hybrid_code_search(q, docs, top_k=limit)
    return {
        "query": q,
        "results": [
            {
                "id": item["document"]["id"],
                "name": item["document"]["name"],
                "type": item["document"]["type"],
                "file_path": item["document"]["path"],
                "start_line": item["document"]["start_line"],
                "score": item["score"],
                "preview": (item["document"]["snippet"] or "")[:240],
            }
            for item in ranked
        ],
    }
