"""Public read-only endpoints for the interactive Live Demo and shared project links."""
from html import escape
import re
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from apps.api.core.deps import get_db
from apps.api.routes.analysis import (
    BoundaryRuleInput,
    build_project_findings_payload,
    build_project_inventory_payload,
    build_project_summary_payload,
)
from apps.api.routes.graph import (
    build_entity_details_payload,
    build_entity_impact_payload,
    build_project_graph_payload,
)
from apps.api.routes.search import build_semantic_search_payload
from packages.shared.ai.provider import get_llm_provider
from packages.shared.ai.retriever import (
    build_rag_prompt,
    retrieve_architecture_context,
    synthesize_architecture_fallback,
)
from packages.shared.demo_seed import DEMO_SHARE_TOKEN, ensure_demo_project
from packages.shared.flow_tracer import list_project_flows, trace_execution_flow
from packages.shared.onboarding_tour import build_onboarding_tour
from packages.shared.security_audit import run_security_audit
from packages.shared.churn_analysis import build_churn_hotspots
from packages.shared.boundary_rules import evaluate_boundary_rules
from packages.shared.refactor_patch import generate_refactor_patch
from packages.shared.models import Project, Repository, RepositorySnapshot

router = APIRouter()
llm_provider = get_llm_provider()
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{3,128}$")


class PublicChatRequest(BaseModel):
    message: str
    context_entity_id: Optional[str] = None


def resolve_public_project(token: str, db: Session) -> Project:
    """Resolve either the built-in interactive demo or an actively shared public project."""
    cleaned = (token or "").strip()
    if not _TOKEN_RE.match(cleaned):
        raise HTTPException(status_code=404, detail="Shared architecture map not found")
    if cleaned in ("demo", DEMO_SHARE_TOKEN):
        return ensure_demo_project(db)
    project = (
        db.query(Project)
        .filter(Project.share_token == cleaned, Project.is_public.is_(True))
        .first()
    )
    if not project:
        raise HTTPException(status_code=404, detail="Shared architecture map not found or link was revoked")
    return project


@router.get("/demo")
def get_demo_metadata(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Return metadata and readiness for the guest interactive demo project."""
    project = ensure_demo_project(db)
    summary = build_project_summary_payload(db, project)
    return {
        "id": str(project.id),
        "name": project.name,
        "description": project.description,
        "share_token": "demo",
        "is_demo": True,
        "summary": summary,
    }


@router.get("/share/{token}")
def get_shared_project_info(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return {
        "id": str(project.id),
        "name": project.name,
        "description": project.description,
        "share_token": "demo" if project.share_token == DEMO_SHARE_TOKEN else project.share_token,
        "is_demo": project.share_token == DEMO_SHARE_TOKEN,
        "created_at": project.created_at,
    }


@router.get("/share/{token}/graph")
def get_shared_project_graph(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return build_project_graph_payload(db, project)


@router.get("/share/{token}/summary")
def get_shared_project_summary(token: str, db: Session = Depends(get_db)):
    project = resolve_public_project(token, db)
    return build_project_summary_payload(db, project)


@router.get("/share/{token}/findings")
def get_shared_project_findings(token: str, db: Session = Depends(get_db)):
    project = resolve_public_project(token, db)
    return build_project_findings_payload(db, project)


@router.get("/share/{token}/inventory")
def get_shared_project_inventory(token: str, db: Session = Depends(get_db)):
    project = resolve_public_project(token, db)
    return build_project_inventory_payload(db, project)


@router.get("/share/{token}/entities/{entity_id:path}")
def get_shared_entity_details(token: str, entity_id: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return build_entity_details_payload(db, project, entity_id)


@router.post("/share/{token}/entities/{entity_id:path}/impact")
def simulate_shared_entity_impact(
    token: str,
    entity_id: str,
    max_depth: int = Query(default=5, ge=1, le=10),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return build_entity_impact_payload(db, project, entity_id, max_depth=max_depth)


@router.post("/share/{token}/entities/{entity_id:path}/refactor-patch")
async def create_shared_refactor_patch(
    token: str,
    entity_id: str,
    mode: str = Query(default="safe_remove"),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return await generate_refactor_patch(db, project, entity_id=entity_id, mode=mode)


@router.get("/share/{token}/flows")
def get_shared_project_flows(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return list_project_flows(db, project)


@router.get("/share/{token}/flows/trace")
def trace_shared_project_flow(
    token: str,
    entity_id: str = Query(..., min_length=1),
    max_depth: int = Query(default=6, ge=1, le=12),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return trace_execution_flow(db, project, entity_id=entity_id, max_depth=max_depth)


@router.get("/share/{token}/onboarding-tour")
def get_shared_onboarding_tour(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return build_onboarding_tour(db, project)


@router.get("/share/{token}/security")
def get_shared_security_audit(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return run_security_audit(db, project)


@router.get("/share/{token}/churn")
def get_shared_churn_hotspots(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return build_churn_hotspots(db, project)


@router.get("/share/{token}/rules")
def get_shared_boundary_rules(token: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return evaluate_boundary_rules(db, project)


@router.post("/share/{token}/rules/preview")
def preview_shared_boundary_rule(
    token: str,
    payload: BoundaryRuleInput,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Evaluate a temporary boundary rule statelessly in Live Demo without persisting."""
    project = resolve_public_project(token, db)
    return evaluate_boundary_rules(db, project, preview_rule=payload.model_dump())


@router.get("/share/{token}/search")
def search_shared_project(
    token: str,
    q: str = Query(..., min_length=1, max_length=300),
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    project = resolve_public_project(token, db)
    return build_semantic_search_payload(db, project, q=q, limit=limit)


@router.post("/share/{token}/chat")
async def chat_with_shared_architecture(
    token: str,
    request: PublicChatRequest,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Stateless AI Q&A for guest demo visitors and shared links (does not write DB sessions)."""
    project = resolve_public_project(token, db)
    snapshot = (
        db.query(RepositorySnapshot)
        .join(Repository)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )
    if not snapshot:
        return {"reply": "No analyzed repository snapshot is available yet."}

    context = retrieve_architecture_context(
        db=db,
        snapshot_id=snapshot.id,
        query=request.message,
        context_entity_id=request.context_entity_id,
    )
    prompt = build_rag_prompt(request.message, context, history=[])

    reply = ""
    if await llm_provider.is_available():
        raw_reply = await llm_provider.generate(prompt)
        if not raw_reply.startswith("AI Error:"):
            reply = raw_reply
    if not reply:
        reply = synthesize_architecture_fallback(request.message, context)

    return {"reply": reply, "read_only": True}


@router.get("/share/{token}/badge.svg")
def get_shared_project_badge(token: str, db: Session = Depends(get_db)) -> Response:
    """Render an embeddable shields-style SVG architecture status badge."""
    project = resolve_public_project(token, db)
    summary = build_project_summary_payload(db, project)
    files_cnt = int((summary or {}).get("files", 0))
    entities_cnt = int(
        (summary or {}).get("modules", 0)
        + (summary or {}).get("classes", 0)
        + (summary or {}).get("functions", 0)
    )
    cycles = int(((summary or {}).get("finding_counts") or {}).get("CIRCULAR_DEPENDENCY", 0))
    status_color = "#10b981" if cycles == 0 else "#f59e0b"
    left_label = "CodeAtlas Map"
    right_label = escape(f"{files_cnt} files · {entities_cnt} nodes")

    left_w = max(92, len(left_label) * 7 + 16)
    right_w = max(110, len(right_label) * 6 + 22)
    total_w = left_w + right_w

    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{total_w}" height="22" role="img" aria-label="{left_label}: {right_label}">
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".12"/>
    <stop offset="1" stop-opacity=".12"/>
  </linearGradient>
  <clipPath id="r"><rect width="{total_w}" height="22" rx="4" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="{left_w}" height="22" fill="#1e1b4b"/>
    <rect x="{left_w}" width="{right_w}" height="22" fill="{status_color}"/>
    <rect width="{total_w}" height="22" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" font-weight="600">
    <text x="{left_w / 2:.1f}" y="15">{left_label}</text>
    <text x="{left_w + right_w / 2:.1f}" y="15">{right_label}</text>
  </g>
</svg>'''
    return Response(
        content=svg,
        media_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=120"},
    )
