"""End-to-end request and execution flow tracer across endpoints, calls, and DB entities."""
from collections import deque
from typing import Any, Dict, List, Optional, Set, Tuple
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.orm import Session

from packages.shared.models import (
    ApiEndpoint,
    CallRelationship,
    CodeEntity,
    DatabaseEntity,
    DatabaseReference,
    Dependency,
    Project,
    Repository,
    RepositorySnapshot,
)
from packages.shared.models.code_entity import File


def _latest_snapshot(db: Session, project: Project) -> Optional[RepositorySnapshot]:
    return (
        db.query(RepositorySnapshot)
        .join(Repository)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )


def _infer_step_role(
    ent: CodeEntity,
    file_path: str,
    endpoint_map: Dict[str, ApiEndpoint],
    db_ent_ids: Set[str],
    db_ops: List[str],
) -> str:
    eid = str(ent.id)
    if eid in endpoint_map:
        return "endpoint"
    if eid in db_ent_ids or ent.type == "class" and ("/models" in file_path or "model" in ent.name.lower()):
        return "database"
    low_name = ent.name.lower()
    low_path = file_path.lower()
    if any(k in low_name or k in low_path for k in ("auth", "token", "guard", "perm", "jwt")):
        return "auth"
    if db_ops:
        return "data_access"
    if "/services" in low_path or "service" in low_name:
        return "service"
    return ent.type or "function"


def list_project_flows(db: Session, project: Project) -> Dict[str, Any]:
    """List HTTP API endpoints and top entrypoint candidates available to trace."""
    snapshot = _latest_snapshot(db, project)
    if not snapshot:
        return {"flows": [], "suggested_entries": []}

    ep_rows = (
        db.query(ApiEndpoint, CodeEntity, File)
        .join(CodeEntity, ApiEndpoint.entity_id == CodeEntity.id)
        .outerjoin(File, CodeEntity.file_id == File.id)
        .filter(ApiEndpoint.snapshot_id == snapshot.id)
        .all()
    )
    flows = [
        {
            "id": str(ep.id),
            "entity_id": str(ce.id),
            "method": ep.method,
            "route": ep.route,
            "framework": ep.framework or "http",
            "handler_name": ce.name,
            "file_path": f.path if f else "",
            "start_line": ce.start_line,
        }
        for ep, ce, f in ep_rows
    ]
    flows.sort(key=lambda x: (x["route"], x["method"]))

    # Also suggest non-endpoint functions with outgoing calls (useful for CLI/library repos)
    calls = db.query(CallRelationship).filter(
        CallRelationship.snapshot_id == snapshot.id,
        CallRelationship.caller_id.isnot(None),
        CallRelationship.callee_id.isnot(None),
    ).all()
    out_counts: Dict[str, int] = {}
    in_counts: Dict[str, int] = {}
    for c in calls:
        s, t = str(c.caller_id), str(c.callee_id)
        if s == t:
            continue
        out_counts[s] = out_counts.get(s, 0) + 1
        in_counts[t] = in_counts.get(t, 0) + 1

    ep_ent_ids = {f["entity_id"] for f in flows}
    ent_rows = (
        db.query(CodeEntity, File)
        .outerjoin(File, CodeEntity.file_id == File.id)
        .filter(CodeEntity.snapshot_id == snapshot.id)
        .all()
    )
    candidates = []
    for ce, f in ent_rows:
        sid = str(ce.id)
        if sid in ep_ent_ids or ce.type not in ("function", "method"):
            continue
        if f and f.is_test:
            continue
        oc = out_counts.get(sid, 0)
        if oc > 0:
            score = oc * 2 - in_counts.get(sid, 0)
            candidates.append((
                score,
                {
                    "entity_id": sid,
                    "name": ce.name,
                    "type": ce.type,
                    "file_path": f.path if f else "",
                    "start_line": ce.start_line,
                    "outgoing_calls": oc,
                },
            ))
    candidates.sort(key=lambda pair: (-pair[0], pair[1]["name"]))
    suggested_entries = [c[1] for c in candidates[:12]]
    return {"flows": flows, "suggested_entries": suggested_entries}


def trace_execution_flow(
    db: Session,
    project: Project,
    entity_id: str,
    max_depth: int = 6,
) -> Dict[str, Any]:
    """Trace forward execution flow from an API handler, function, class, or file."""
    snapshot = _latest_snapshot(db, project)
    if not snapshot:
        raise HTTPException(status_code=404, detail="No snapshot found for project")

    all_ent_rows = (
        db.query(CodeEntity, File)
        .outerjoin(File, CodeEntity.file_id == File.id)
        .filter(CodeEntity.snapshot_id == snapshot.id)
        .all()
    )
    ent_by_id: Dict[str, CodeEntity] = {str(e.id): e for e, _ in all_ent_rows}
    file_by_ent: Dict[str, Optional[File]] = {str(e.id): f for e, f in all_ent_rows}

    seed_ids: List[str] = []
    root_label = entity_id
    if entity_id.startswith("file-"):
        try:
            fid = UUID(entity_id[len("file-"):])
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid file UUID")
        f_obj = db.query(File).filter(File.id == fid, File.snapshot_id == snapshot.id).first()
        if not f_obj:
            raise HTTPException(status_code=404, detail="File not found")
        root_label = f_obj.path
        seed_ids = [
            str(e.id) for e, f in all_ent_rows
            if e.file_id == f_obj.id and e.type in ("function", "method", "class")
        ] or [str(e.id) for e, _ in all_ent_rows if e.file_id == f_obj.id]
    else:
        try:
            UUID(entity_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid entity UUID")
        if entity_id not in ent_by_id:
            raise HTTPException(status_code=404, detail="Entity not found")
        root_label = ent_by_id[entity_id].name
        seed_ids = [entity_id]

    if not seed_ids:
        raise HTTPException(status_code=404, detail="No traceable code entities found for this selection")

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

    ep_rows = db.query(ApiEndpoint).filter(ApiEndpoint.snapshot_id == snapshot.id).all()
    endpoint_map: Dict[str, ApiEndpoint] = {str(ep.entity_id): ep for ep in ep_rows}

    db_entities = db.query(DatabaseEntity).filter(DatabaseEntity.snapshot_id == snapshot.id).all()
    db_ent_by_eid: Dict[str, DatabaseEntity] = {str(de.entity_id): de for de in db_entities}
    db_ent_ids: Set[str] = set(db_ent_by_eid.keys())

    db_refs = db.query(DatabaseReference).filter(DatabaseReference.snapshot_id == snapshot.id).all()
    db_ops_by_eid: Dict[str, List[str]] = {}
    for dr in db_refs:
        eid = str(dr.entity_id)
        db_ops_by_eid.setdefault(eid, [])
        if dr.operation and dr.operation not in db_ops_by_eid[eid]:
            db_ops_by_eid[eid].append(dr.operation)

    # Adjacency list sorted deterministically by line_number then callee name
    forward_calls: Dict[str, List[Tuple[str, Optional[int], str]]] = {}
    for c in calls:
        src, tgt = str(c.caller_id), str(c.callee_id)
        if src == tgt:
            continue
        forward_calls.setdefault(src, []).append((tgt, c.line_number, "call"))
    for src, lst in forward_calls.items():
        lst.sort(key=lambda item: (item[1] or 10**9, ent_by_id[item[0]].name if item[0] in ent_by_id else ""))

    forward_deps: Dict[str, List[Tuple[str, Optional[int], str]]] = {}
    for d in deps:
        src, tgt = str(d.source_id), str(d.target_id)
        if src == tgt:
            continue
        forward_deps.setdefault(src, []).append((tgt, None, "dependency"))

    # BFS over call graph starting from seeds
    visited: Set[str] = set()
    ordered_entries: List[Tuple[str, int, Optional[str], str, Optional[int]]] = []
    traced_edges: List[Dict[str, Any]] = []
    queue: deque[Tuple[str, int, Optional[str], str, Optional[int]]] = deque()

    for sid in seed_ids:
        if sid not in visited:
            visited.add(sid)
            queue.append((sid, 0, None, "entry", None))

    max_nodes = 40
    while queue and len(ordered_entries) < max_nodes:
        cur_id, depth, parent_id, edge_type, line_no = queue.popleft()
        ordered_entries.append((cur_id, depth, parent_id, edge_type, line_no))
        if parent_id:
            traced_edges.append({
                "id": f"flow-edge-{parent_id}-{cur_id}",
                "source": parent_id,
                "target": cur_id,
                "edge_type": edge_type,
                "line_number": line_no,
            })

        if depth >= max_depth:
            continue

        neighbors = forward_calls.get(cur_id, [])
        if not neighbors and depth == 0 and ent_by_id.get(cur_id) and ent_by_id[cur_id].type == "module":
            neighbors = forward_deps.get(cur_id, [])

        for nxt_id, nxt_line, nxt_type in neighbors:
            if nxt_id not in visited:
                visited.add(nxt_id)
                queue.append((nxt_id, depth + 1, cur_id, nxt_type, nxt_line))
            elif nxt_id != cur_id and len(traced_edges) < 80:
                # Preserve fan-in connection between flow nodes without revisiting node
                traced_edges.append({
                    "id": f"flow-edge-{cur_id}-{nxt_id}",
                    "source": cur_id,
                    "target": nxt_id,
                    "edge_type": nxt_type,
                    "line_number": nxt_line,
                })

    steps: List[Dict[str, Any]] = []
    node_depths: Dict[str, int] = {}
    file_depths: Dict[str, int] = {}
    database_touches: List[Dict[str, Any]] = []
    seen_db_names: Set[str] = set()
    touched_files: Set[str] = set()

    for idx, (nid, depth, parent_id, edge_type, line_no) in enumerate(ordered_entries, start=1):
        ent = ent_by_id.get(nid)
        if not ent:
            continue
        f_obj = file_by_ent.get(nid)
        fpath = f_obj.path if f_obj else ""
        if fpath:
            touched_files.add(fpath)
        node_depths[nid] = idx
        if f_obj:
            fk = f"file-{f_obj.id}"
            file_depths.setdefault(fk, idx)

        ep = endpoint_map.get(nid)
        db_ops = db_ops_by_eid.get(nid, [])
        role = _infer_step_role(ent, fpath, endpoint_map, db_ent_ids, db_ops)

        db_ent = db_ent_by_eid.get(nid)
        if db_ent and db_ent.name not in seen_db_names:
            seen_db_names.add(db_ent.name)
            database_touches.append({
                "name": db_ent.name,
                "kind": db_ent.type,
                "entity_id": nid,
                "file_path": fpath,
                "operations": db_ops or ["ACCESS"],
            })

        steps.append({
            "step_index": idx,
            "id": nid,
            "name": ent.name,
            "type": ent.type,
            "role": role,
            "depth": depth,
            "file_path": fpath,
            "start_line": ent.start_line,
            "parent_id": parent_id,
            "edge_type": edge_type,
            "line_number": line_no,
            "api_method": ep.method if ep else None,
            "api_route": ep.route if ep else None,
            "db_operations": db_ops,
        })

    if entity_id.startswith("file-") and steps:
        node_depths[entity_id] = 1

    root_ep = endpoint_map.get(seed_ids[0])
    root_title = f"{root_ep.method} {root_ep.route}" if root_ep else root_label
    db_part = (
        f" and touches {', '.join(d['name'] for d in database_touches[:4])}"
        if database_touches
        else ""
    )
    summary = (
        f"{root_title} traverses {len(steps)} component(s) across "
        f"{len(touched_files)} file(s){db_part}."
    )

    return {
        "root": {
            "id": entity_id,
            "name": root_label,
            "method": root_ep.method if root_ep else None,
            "route": root_ep.route if root_ep else None,
            "title": root_title,
        },
        "summary": summary,
        "step_count": len(steps),
        "files_count": len(touched_files),
        "steps": steps,
        "edges": traced_edges,
        "database_touches": database_touches,
        "depths": {**node_depths, **file_depths},
    }
