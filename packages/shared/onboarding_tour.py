"""Curated 5-minute interactive architecture onboarding tour generator."""
from typing import Any, Dict, List, Optional, Set
from sqlalchemy.orm import Session

from packages.shared.graph_algorithms import compute_coupling_metrics, compute_pagerank
from packages.shared.models import (
    AnalysisFinding,
    ApiEndpoint,
    CallRelationship,
    CodeEntity,
    DatabaseEntity,
    Dependency,
    Project,
    Repository,
    RepositorySnapshot,
    TestEntity,
)
from packages.shared.models.code_entity import File


def build_onboarding_tour(db: Session, project: Project) -> Dict[str, Any]:
    """Generate ordered walkthrough chapters grounded in live graph topology and findings."""
    snapshot = (
        db.query(RepositorySnapshot)
        .join(Repository)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )
    if not snapshot:
        return {
            "project_name": project.name,
            "estimated_minutes": 0,
            "chapters": [],
        }

    files = db.query(File).filter(File.snapshot_id == snapshot.id).all()
    file_by_id = {f.id: f for f in files}
    ent_rows = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snapshot.id).all()
    ent_by_id = {str(e.id): e for e in ent_rows}

    calls = db.query(CallRelationship).filter(
        CallRelationship.snapshot_id == snapshot.id,
        CallRelationship.caller_id.isnot(None),
        CallRelationship.callee_id.isnot(None),
    ).all()
    deps = db.query(Dependency).filter(
        Dependency.snapshot_id == snapshot.id,
        Dependency.source_id.isnot(None),
        Dependency.target_id.isnot(None),
    ).all()
    endpoints = db.query(ApiEndpoint).filter(ApiEndpoint.snapshot_id == snapshot.id).all()
    db_models = db.query(DatabaseEntity).filter(DatabaseEntity.snapshot_id == snapshot.id).all()
    tests = db.query(TestEntity).filter(TestEntity.snapshot_id == snapshot.id).all()
    findings = db.query(AnalysisFinding).filter(AnalysisFinding.snapshot_id == snapshot.id).all()

    call_edges = [(str(c.caller_id), str(c.callee_id)) for c in calls if c.caller_id and c.callee_id]
    all_ent_ids = [str(e.id) for e in ent_rows]
    pageranks = compute_pagerank(all_ent_ids, call_edges)
    couplings = compute_coupling_metrics(all_ent_ids, call_edges)

    lang_counts: Dict[str, int] = {}
    top_dirs: Set[str] = set()
    for f in files:
        lang = f.language or "other"
        lang_counts[lang] = lang_counts.get(lang, 0) + 1
        if "/" in f.path:
            top_dirs.add(f.path.split("/")[0])

    top_langs = sorted(lang_counts.items(), key=lambda x: -x[1])[:4]
    lang_label = ", ".join(f"{lang} ({cnt})" for lang, cnt in top_langs) or "source files"

    chapters: List[Dict[str, Any]] = []
    used_node_ids: Set[str] = set()

    def _add_chapter(
        category: str,
        title: str,
        subtitle: str,
        node_id: str,
        node_name: str,
        node_type: str,
        file_path: str,
        explanation: str,
        key_facts: List[str],
        ai_prompt: str,
    ):
        used_node_ids.add(node_id)
        chapters.append({
            "step_number": len(chapters) + 1,
            "id": f"tour-step-{len(chapters) + 1}",
            "category": category,
            "title": title,
            "subtitle": subtitle,
            "node_id": node_id,
            "node_name": node_name,
            "node_type": node_type,
            "file_path": file_path,
            "explanation": explanation,
            "key_facts": key_facts,
            "ai_prompt": ai_prompt,
        })

    # Chapter 1: Big Picture Overview
    _add_chapter(
        category="OVERVIEW",
        title="System Shape & Tech Stack",
        subtitle=f"{len(files)} files · {len(ent_rows)} code symbols",
        node_id="project-root",
        node_name=project.name or "Repository Root",
        node_type="repository",
        file_path="/",
        explanation=(
            f"Start at the top level of {project.name}. This snapshot indexes {len(files)} file(s), "
            f"{len(call_edges)} function call links, {len(deps)} module imports, and {len(endpoints)} HTTP endpoint(s)."
        ),
        key_facts=[
            f"Primary languages: {lang_label}",
            f"Top directories: {', '.join(sorted(top_dirs)[:5]) or 'root level'}",
            f"Discovered endpoints: {len(endpoints)} · Database models: {len(db_models)}",
        ],
        ai_prompt=f"Give me a concise architectural overview of {project.name}, its layers, and main components.",
    )

    # Chapter 2: Primary HTTP Entrypoint (or top entrypoint file)
    if endpoints:
        ep = endpoints[0]
        ep_ent = ent_by_id.get(str(ep.entity_id))
        if ep_ent:
            ep_file = file_by_id.get(ep_ent.file_id)
            ep_path = ep_file.path if ep_file else ""
            route_summary = ", ".join(f"{e.method} {e.route}" for e in endpoints[:3])
            _add_chapter(
                category="ENTRYPOINT",
                title="Where Requests Enter",
                subtitle=f"{ep.method} {ep.route}",
                node_id=str(ep_ent.id),
                node_name=ep_ent.name,
                node_type=ep_ent.type,
                file_path=ep_path,
                explanation=(
                    f"`{ep_ent.name}` handles `{ep.method} {ep.route}` inside `{ep_path}`. "
                    f"From here, requests delegate down into authentication checks and core service handlers."
                ),
                key_facts=[
                    f"Exposed endpoints include: {route_summary}",
                    f"Location: {ep_path} (lines {ep_ent.start_line or 1}–{ep_ent.end_line or '?'})",
                    "Tip: Click 'Trace Flow' on this node to light up its full downstream path.",
                ],
                ai_prompt=f"Walk through how entrypoint `{ep_ent.name}` (`{ep.method} {ep.route}`) handles requests and what services it calls.",
            )
    elif files:
        first_non_test = next((f for f in sorted(files, key=lambda x: x.path) if not f.is_test), files[0])
        _add_chapter(
            category="ENTRYPOINT",
            title="Primary Module Entry",
            subtitle=first_non_test.path,
            node_id=f"file-{first_non_test.id}",
            node_name=first_non_test.path.split("/")[-1],
            node_type="file",
            file_path=first_non_test.path,
            explanation=(
                f"`{first_non_test.path}` is a key starting file in this repository "
                f"({first_non_test.language or 'code'}, {first_non_test.line_count or '?'} lines)."
            ),
            key_facts=[
                f"Path: {first_non_test.path}",
                f"Language: {first_non_test.language or 'unknown'}",
            ],
            ai_prompt=f"Explain the role of `{first_non_test.path}` and its exported symbols.",
        )

    # Chapter 3: Core Centrality Hub (highest PageRank function/method/class not yet visited)
    hub_candidates = []
    for eid, pr in pageranks.items():
        if eid in used_node_ids:
            continue
        ent = ent_by_id.get(eid)
        if not ent or ent.type not in ("function", "method", "class"):
            continue
        f_obj = file_by_id.get(ent.file_id)
        if f_obj and f_obj.is_test:
            continue
        c_metrics = couplings.get(eid, {"ca": 0, "ce": 0, "instability": 0.0})
        score = pr * 100 + c_metrics["ca"] * 2 + c_metrics["ce"]
        hub_candidates.append((score, ent, f_obj, c_metrics))

    if hub_candidates:
        hub_candidates.sort(key=lambda item: (-item[0], item[1].name))
        _, hub_ent, hub_file, hub_c = hub_candidates[0]
        hub_path = hub_file.path if hub_file else ""
        _add_chapter(
            category="CORE HUB",
            title="High-Centrality Architectural Hub",
            subtitle=f"{hub_ent.name} (Ca={hub_c['ca']}, Ce={hub_c['ce']})",
            node_id=str(hub_ent.id),
            node_name=hub_ent.name,
            node_type=hub_ent.type,
            file_path=hub_path,
            explanation=(
                f"`{hub_ent.name}` sits near the heart of the dependency graph: "
                f"{hub_c['ca']} incoming caller(s) rely on it and it coordinates {hub_c['ce']} outgoing call(s). "
                "Changes here ripple across multiple parts of the system."
            ),
            key_facts=[
                f"Incoming callers (Ca): {hub_c['ca']} · Outgoing calls (Ce): {hub_c['ce']}",
                f"Instability score: {round(hub_c['instability'], 2)}",
                f"Defined in `{hub_path}`",
            ],
            ai_prompt=f"Why is `{hub_ent.name}` a central hub in this architecture, and what breaks if we modify it?",
        )

    # Chapter 4: Persistence & Database Schema
    if db_models:
        dm = db_models[0]
        dm_ent = ent_by_id.get(str(dm.entity_id))
        dm_file = file_by_id.get(dm_ent.file_id) if dm_ent else None
        dm_path = dm_file.path if dm_file else ""
        dm_names = ", ".join(m.name for m in db_models[:4])
        node_target = str(dm_ent.id) if dm_ent else f"file-{dm_file.id}" if dm_file else "project-root"
        if node_target not in used_node_ids:
            _add_chapter(
                category="DATABASE",
                title="Data Models & Persistence",
                subtitle=f"{len(db_models)} data model(s) tracked",
                node_id=node_target,
                node_name=dm.name,
                node_type=dm_ent.type if dm_ent else "class",
                file_path=dm_path,
                explanation=(
                    f"`{dm.name}` represents persistent application state. "
                    f"CodeAtlas detected {len(db_models)} data model(s) ({dm_names}) that services read and write."
                ),
                key_facts=[
                    f"Models discovered: {dm_names}",
                    f"Schema location: {dm_path}",
                    "Check 'Called by' in the inspector to see every service touching this model.",
                ],
                ai_prompt=f"Explain the data model `{dm.name}` and which services or routes read/write it.",
            )

    # Chapter 5: Highest-Risk Coupling / Fan-Out Hotspot (different from Chapter 3)
    hotspot_candidates = [
        item for item in hub_candidates
        if str(item[1].id) not in used_node_ids and item[3]["ce"] >= 2
    ]
    if hotspot_candidates:
        hotspot_candidates.sort(key=lambda item: (-item[3]["ce"], -item[3]["instability"], item[1].name))
        _, hs_ent, hs_file, hs_c = hotspot_candidates[0]
        hs_path = hs_file.path if hs_file else ""
        _add_chapter(
            category="HOTSPOT",
            title="Key Orchestrator & Fan-Out Hotspot",
            subtitle=f"{hs_ent.name} ({hs_c['ce']} outgoing calls)",
            node_id=str(hs_ent.id),
            node_name=hs_ent.name,
            node_type=hs_ent.type,
            file_path=hs_path,
            explanation=(
                f"`{hs_ent.name}` orchestrates {hs_c['ce']} downstream collaborator(s). "
                "When onboarding or debugging multi-step side effects, this function is essential to inspect."
            ),
            key_facts=[
                f"Outgoing dependencies (Ce): {hs_c['ce']}",
                f"File: {hs_path}",
                "Run 'Analyze Impact' or 'Review Delete' to preview downstream effects.",
            ],
            ai_prompt=f"Explain the step-by-step control flow inside `{hs_ent.name}` and any side effects or edge cases.",
        )

    # Chapter 6: Tests & Cleanup Verification
    dead_findings = [f for f in findings if f.type == "DEAD_CODE"]
    cycle_findings = [f for f in findings if f.type == "CIRCULAR_DEPENDENCY"]
    if tests:
        te = tests[0]
        te_ent = ent_by_id.get(str(te.entity_id))
        if te_ent and str(te_ent.id) not in used_node_ids:
            te_file = file_by_id.get(te_ent.file_id)
            te_path = te_file.path if te_file else ""
            _add_chapter(
                category="TESTING",
                title="Test Suite & Cleanup Signals",
                subtitle=f"{len(tests)} test entity(s) · {len(dead_findings)} orphan signal(s)",
                node_id=str(te_ent.id),
                node_name=te_ent.name,
                node_type=te_ent.type,
                file_path=te_path,
                explanation=(
                    f"Verified tests such as `{te_ent.name}` anchor safe refactoring. "
                    f"Analysis also flagged {len(dead_findings)} potential unused symbol(s) and {len(cycle_findings)} cycle(s)."
                ),
                key_facts=[
                    f"Tracked test functions: {len(tests)}",
                    f"Circular dependency findings: {len(cycle_findings)}",
                    f"Dead-code cleanup candidates: {len(dead_findings)}",
                ],
                ai_prompt="Summarize the testing setup and top architectural cleanup opportunities in this codebase.",
            )

    return {
        "project_name": project.name,
        "estimated_minutes": max(2, min(8, len(chapters))),
        "chapters": chapters,
    }
