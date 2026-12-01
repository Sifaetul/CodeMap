from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from uuid import UUID
import re
from typing import List, Dict, Any, Set, Optional

from packages.shared.models import Project, User, Repository, RepositorySnapshot, CodeEntity, CallRelationship, Dependency
from apps.api.core.deps import get_db, get_current_user

router = APIRouter()

@router.get("/{project_id}/graph")
def get_project_graph(
    project_id: UUID, 
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")


    # Get the latest snapshot
    snapshot = db.query(RepositorySnapshot).join(Repository).filter(Repository.project_id == project.id).order_by(RepositorySnapshot.created_at.desc()).first()
    if not snapshot:
        return {"nodes": [], "edges": []}

    files = db.query(File).filter(File.snapshot_id == snapshot.id).all()
    entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snapshot.id).all()
    calls = db.query(CallRelationship).filter(CallRelationship.snapshot_id == snapshot.id).all()
    dependencies = db.query(Dependency).filter(Dependency.snapshot_id == snapshot.id).all()

    nodes = []
    edges = []
    
    # 1. Create File and Folder nodes
    folder_set = set()
    file_map = {}
    
    for f in files:
        file_map[f.id] = f
        
        # Determine folder path
        parts = f.path.split('/')
        if len(parts) > 1:
            folder_path = '/'.join(parts[:-1])
            folder_set.add(folder_path)
            
            # Create edge from folder to file
            edges.append({
                "id": f"edge-contain-{folder_path}-{f.id}",
                "source": f"folder-{folder_path}",
                "target": f"file-{f.id}",
                "type": "containment"
            })
            
            # Ensure folder chain exists
            current_path = ""
            for i, part in enumerate(parts[:-1]):
                next_path = f"{current_path}/{part}" if current_path else part
                if current_path:
                    edges.append({
                        "id": f"edge-contain-{current_path}-{next_path}",
                        "source": f"folder-{current_path}",
                        "target": f"folder-{next_path}",
                        "type": "containment"
                    })
                current_path = next_path
                folder_set.add(current_path)

        # File Node
        nodes.append({
            "id": f"file-{f.id}",
            "type": "file",
            "data": {
                "label": f"File: {parts[-1]}",
                "name": parts[-1],
                "type": "file",
                "full_path": f.path
            }
        })

    # Folder Nodes
    for folder in folder_set:
        folder_name = folder.split('/')[-1]
        nodes.append({
            "id": f"folder-{folder}",
            "type": "folder",
            "data": {
                "label": f"Folder: {folder_name}",
                "name": folder_name,
                "type": "folder",
                "full_path": folder
            }
        })

    # 2. Entity Nodes with Centrality & Coupling Metrics
    from packages.shared.graph_algorithms import compute_pagerank, compute_coupling_metrics
    call_edges = [(str(c.caller_id), str(c.callee_id)) for c in calls if c.caller_id and c.callee_id]
    entity_id_strs = [str(ent.id) for ent in entities]
    pageranks = compute_pagerank(entity_id_strs, call_edges)
    couplings = compute_coupling_metrics(entity_id_strs, call_edges)

    for ent in entities:
        node_id_str = str(ent.id)
        node_pr = pageranks.get(node_id_str, 0.0)
        node_coupling = couplings.get(node_id_str, {"ca": 0, "ce": 0, "instability": 0.0})

        nodes.append({
            "id": node_id_str,
            "type": "custom",
            "data": {
                "label": f"{ent.type}: {ent.name}",
                "name": ent.name,
                "type": ent.type,
                "pagerank": node_pr,
                "ca": node_coupling["ca"],
                "ce": node_coupling["ce"],
                "instability": node_coupling["instability"]
            }
        })
        # Link entity to its file
        if ent.file_id:
            edges.append({
                "id": f"edge-contain-file-{ent.file_id}-{ent.id}",
                "source": f"file-{ent.file_id}",
                "target": str(ent.id),
                "type": "containment"
            })

    # 3. Call Edges (Entity to Entity)
    for i, call in enumerate(calls):
        if call.caller_id and call.callee_id:
            edges.append({
                "id": f"edge-call-{call.id}",
                "source": str(call.caller_id),
                "target": str(call.callee_id),
                "type": "call"
            })

    # 4. Dependency Edges (Module Imports)
    for dep in dependencies:
        if dep.source_id and dep.target_id:
            edges.append({
                "id": f"edge-dep-{dep.id}",
                "source": str(dep.source_id),
                "target": str(dep.target_id),
                "type": "dependency",
                "label": dep.type
            })

    return {"nodes": nodes, "edges": edges}


import os
from packages.shared.models.code_entity import File
from packages.shared.utils.workspace import get_workspace_dir, is_within_directory, read_snapshot_file

def _is_safe_path(target_path: str, base_dir: str) -> bool:
    return is_within_directory(target_path, base_dir)


def _to_node_ref(ent: CodeEntity, file_map: Dict[UUID, File], dep_role: bool = False) -> Dict[str, str]:
    """Map module entities to their visible file-* graph node so UI clicks focus smoothly."""
    if ent.type == "module" and ent.file_id in file_map:
        f = file_map[ent.file_id]
        return {"id": f"file-{f.id}", "name": f.path.split("/")[-1], "type": "import" if dep_role else "file"}
    if dep_role and ent.file_id in file_map:
        f = file_map[ent.file_id]
        return {"id": f"file-{f.id}", "name": f.path.split("/")[-1], "type": "import"}
    return {"id": str(ent.id), "name": ent.name, "type": ent.type}


def _collect_incoming_for_scope(
    db: Session,
    snapshot_id: UUID,
    target_ent_ids: Set[UUID],
    file_map: Dict[UUID, File],
    limit: int = 50,
) -> List[Dict[str, str]]:
    """Collect external callers (CallRelationship) and importers (Dependency) targeting a file or folder."""
    if not target_ent_ids:
        return []

    incoming_calls = (
        db.query(CallRelationship)
        .filter(
            CallRelationship.snapshot_id == snapshot_id,
            CallRelationship.callee_id.in_(target_ent_ids),
            CallRelationship.caller_id.isnot(None),
        )
        .all()
    )
    incoming_deps = (
        db.query(Dependency)
        .filter(
            Dependency.snapshot_id == snapshot_id,
            Dependency.target_id.in_(target_ent_ids),
            Dependency.source_id.isnot(None),
        )
        .all()
    )

    ext_caller_ids = [c.caller_id for c in incoming_calls if c.caller_id and c.caller_id not in target_ent_ids]
    ext_dep_ids = [d.source_id for d in incoming_deps if d.source_id and d.source_id not in target_ent_ids]
    needed_ids = set(ext_caller_ids) | set(ext_dep_ids)
    if not needed_ids:
        return []

    ent_lookup = {e.id: e for e in db.query(CodeEntity).filter(CodeEntity.id.in_(needed_ids)).all()}
    seen_ids: Set[str] = set()
    results: List[Dict[str, str]] = []

    for cid in ext_caller_ids:
        ce = ent_lookup.get(cid)
        if not ce:
            continue
        ref = _to_node_ref(ce, file_map, dep_role=False)
        if ref["id"] not in seen_ids:
            seen_ids.add(ref["id"])
            results.append(ref)
            if len(results) >= limit:
                return results

    for did in ext_dep_ids:
        de = ent_lookup.get(did)
        if not de:
            continue
        ref = _to_node_ref(de, file_map, dep_role=True)
        if ref["id"] not in seen_ids:
            seen_ids.add(ref["id"])
            results.append(ref)
            if len(results) >= limit:
                return results

    return results

@router.get("/{project_id}/entities/{entity_id:path}")
def get_entity_details(
    project_id: UUID,
    entity_id: str,
    db: Session = Depends(get_db), 
    current_user: User = Depends(get_current_user)
):
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # Get latest snapshot for project
    snapshot = db.query(RepositorySnapshot).join(Repository).filter(Repository.project_id == project.id).order_by(RepositorySnapshot.created_at.desc()).first()

    # 1. Handle Project Root and Folder nodes (including nested paths with '/')
    if entity_id == "project-root":
        all_files = db.query(File).filter(File.snapshot_id == snapshot.id).order_by(File.path.asc()).all() if snapshot else []
        top_items = [
            {"id": f"file-{f.id}", "name": f.path, "type": "file"}
            for f in all_files[:30]
        ]
        return {
            "id": entity_id,
            "name": project.name or "Repository Root",
            "type": "repository",
            "file_path": "/",
            "start_line": 1,
            "end_line": max(len(all_files), 1),
            "source_code": f"# Repository: {project.name or 'CodeAtlas'}\n# Total files: {len(all_files)}\n" + "\n".join(f"#  - {f.path}" for f in all_files[:30]),
            "callers": [],
            "callees": top_items,
        }

    if entity_id.startswith("folder-"):
        folder_path = entity_id[len("folder-"):].strip("/")
        is_root_group = folder_path == "__root_files__"
        folder_name = "Root files" if is_root_group else (folder_path.split("/")[-1] if "/" in folder_path else folder_path)
        display_path = "(repository root)" if is_root_group else folder_path

        files_in_folder: List[File] = []
        if snapshot:
            if is_root_group:
                files_in_folder = (
                    db.query(File)
                    .filter(File.snapshot_id == snapshot.id, ~File.path.contains("/"))
                    .order_by(File.path.asc())
                    .all()
                )
            else:
                files_in_folder = (
                    db.query(File)
                    .filter(File.snapshot_id == snapshot.id, File.path.startswith(folder_path + "/"))
                    .order_by(File.path.asc())
                    .all()
                )

        contained_files = [f.path for f in files_in_folder]
        file_items = [
            {
                "id": f"file-{f.id}",
                "name": f.path[len(folder_path) + 1 :] if (not is_root_group and f.path.startswith(folder_path + "/")) else f.path,
                "type": "file",
            }
            for f in files_in_folder[:40]
        ]

        folder_callers: List[Dict[str, str]] = []
        if snapshot and files_in_folder:
            snapshot_files = db.query(File).filter(File.snapshot_id == snapshot.id).all()
            file_map = {f.id: f for f in snapshot_files}
            folder_file_ids = [f.id for f in files_in_folder]
            folder_ent_ids = {
                row[0]
                for row in db.query(CodeEntity.id).filter(CodeEntity.file_id.in_(folder_file_ids)).all()
            }
            folder_callers = _collect_incoming_for_scope(db, snapshot.id, folder_ent_ids, file_map)

        return {
            "id": entity_id,
            "name": folder_name,
            "type": "folder",
            "file_path": display_path,
            "start_line": 1,
            "end_line": max(len(contained_files), 1),
            "source_code": (
                f"# Directory: {display_path}\n"
                f"# Contains {len(contained_files)} file(s):\n"
                + ("\n".join(f"#  - {p}" for p in contained_files[:40]) if contained_files else "#  (no tracked files)")
            ),
            "callers": folder_callers,
            "callees": file_items,
        }

    # 2. Handle File nodes
    if entity_id.startswith("file-"):
        raw_id = entity_id[len("file-"):]
        try:
            file_uuid = UUID(raw_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid file UUID")

        file_obj = (
            db.query(File)
            .join(RepositorySnapshot, File.snapshot_id == RepositorySnapshot.id)
            .join(Repository, RepositorySnapshot.repository_id == Repository.id)
            .filter(File.id == file_uuid, Repository.project_id == project.id)
            .first()
        )
        if not file_obj:
            raise HTTPException(status_code=404, detail="File not found")

        source_code = ""
        workspace_dir = get_workspace_dir(str(file_obj.snapshot_id))
        try:
            source_code = read_snapshot_file(file_obj, workspace_dir) or ""
        except Exception:
            source_code = "# Unable to read file content"

        file_name = file_obj.path.split("/")[-1]
        
        # Entities inside this file
        file_entities = db.query(CodeEntity).filter(CodeEntity.file_id == file_obj.id).all()
        file_ent_ids = {e.id for e in file_entities}
        snapshot_files = db.query(File).filter(File.snapshot_id == file_obj.snapshot_id).all()
        file_map = {f.id: f for f in snapshot_files}
        file_callers = _collect_incoming_for_scope(db, file_obj.snapshot_id, file_ent_ids, file_map)

        return {
            "id": entity_id,
            "name": file_name,
            "type": "file",
            "file_path": file_obj.path,
            "start_line": 1,
            "end_line": len(source_code.splitlines()) if source_code else None,
            "source_code": source_code,
            "callers": file_callers,
            "callees": [{"id": str(e.id), "name": e.name, "type": e.type} for e in file_entities]
        }

    # 3. Handle Code Entity UUID
    try:
        parsed_entity_uuid = UUID(entity_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid entity UUID")

    ent = (
        db.query(CodeEntity)
        .join(RepositorySnapshot, CodeEntity.snapshot_id == RepositorySnapshot.id)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .filter(CodeEntity.id == parsed_entity_uuid, Repository.project_id == project.id)
        .first()
    )
    if not ent:
        raise HTTPException(status_code=404, detail="Entity not found")
        
    file_obj = db.query(File).filter(File.id == ent.file_id).first()
    
    source_code = ""
    if file_obj:
        workspace_dir = get_workspace_dir(str(ent.snapshot_id))
        try:
            text = read_snapshot_file(file_obj, workspace_dir)
            if text is not None:
                lines = text.splitlines(keepends=True)
                if ent.start_line and ent.end_line:
                    source_code = "".join(lines[ent.start_line - 1 : ent.end_line])
                else:
                    source_code = "".join(lines)
        except Exception:
            source_code = "# Unable to read source code snippet"
    
    snapshot_files = db.query(File).filter(File.snapshot_id == ent.snapshot_id).all()
    file_map = {f.id: f for f in snapshot_files}

    # Find direct resolved callers and callees
    callers = db.query(CallRelationship).filter(CallRelationship.callee_id == ent.id).all()
    callees = db.query(CallRelationship).filter(CallRelationship.caller_id == ent.id).all()
    
    caller_ids = [c.caller_id for c in callers if c.caller_id]
    callee_ids = [c.callee_id for c in callees if c.callee_id]
    
    caller_entities = db.query(CodeEntity).filter(CodeEntity.id.in_(caller_ids)).all() if caller_ids else []
    callee_entities = db.query(CodeEntity).filter(CodeEntity.id.in_(callee_ids)).all() if callee_ids else []

    seen_caller_ids: Set[str] = set()
    caller_items: List[Dict[str, str]] = []
    for ce in caller_entities:
        ref = _to_node_ref(ce, file_map, dep_role=False)
        if ref["id"] not in seen_caller_ids:
            seen_caller_ids.add(ref["id"])
            caller_items.append(ref)

    seen_callee_ids: Set[str] = set()
    callee_items: List[Dict[str, str]] = []
    for ce in callee_entities:
        ref = _to_node_ref(ce, file_map, dep_role=False)
        if ref["id"] not in seen_callee_ids:
            seen_callee_ids.add(ref["id"])
            callee_items.append(ref)

    # Also include file/module import dependents + importing files referencing this symbol
    sibling_ent_ids = {
        row[0]
        for row in db.query(CodeEntity.id).filter(CodeEntity.file_id == ent.file_id).all()
    } if ent.file_id else {ent.id}
    if not sibling_ent_ids:
        sibling_ent_ids = {ent.id}

    dep_in = (
        db.query(Dependency)
        .filter(
            Dependency.snapshot_id == ent.snapshot_id,
            Dependency.target_id.in_(sibling_ent_ids),
            Dependency.source_id.isnot(None),
        )
        .all()
    )
    importer_src_ids = [d.source_id for d in dep_in if d.source_id and d.source_id not in sibling_ent_ids]
    importer_ents = db.query(CodeEntity).filter(CodeEntity.id.in_(importer_src_ids)).all() if importer_src_ids else []
    importer_file_ids = {ie.file_id for ie in importer_ents if ie.file_id}

    if ent.type == "module":
        for ie in importer_ents:
            ref = _to_node_ref(ie, file_map, dep_role=True)
            if ref["id"] not in seen_caller_ids:
                seen_caller_ids.add(ref["id"])
                caller_items.append(ref)
        dep_out = (
            db.query(Dependency)
            .filter(Dependency.snapshot_id == ent.snapshot_id, Dependency.source_id == ent.id, Dependency.target_id.isnot(None))
            .all()
        )
        out_ids = [d.target_id for d in dep_out if d.target_id]
        out_ents = db.query(CodeEntity).filter(CodeEntity.id.in_(out_ids)).all() if out_ids else []
        for oe in out_ents:
            ref = _to_node_ref(oe, file_map, dep_role=True)
            if ref["id"] not in seen_callee_ids:
                seen_callee_ids.add(ref["id"])
                callee_items.append(ref)
    else:
        # Match unresolved cross-file CallRelationship by callee_name in importing/same files or unique symbol
        unresolved_rows = (
            db.query(CallRelationship)
            .filter(
                CallRelationship.snapshot_id == ent.snapshot_id,
                CallRelationship.callee_id.is_(None),
                CallRelationship.callee_name == ent.name,
                CallRelationship.caller_id.isnot(None),
                CallRelationship.caller_id != ent.id,
            )
            .all()
        )
        if unresolved_rows:
            u_caller_ids = {r.caller_id for r in unresolved_rows if r.caller_id}
            u_callers = db.query(CodeEntity).filter(CodeEntity.id.in_(u_caller_ids)).all()
            is_unique_symbol = (
                len(ent.name) >= 4
                and not ent.name.startswith("__")
                and db.query(CodeEntity)
                .filter(
                    CodeEntity.snapshot_id == ent.snapshot_id,
                    CodeEntity.name == ent.name,
                    CodeEntity.type != "module",
                )
                .count()
                == 1
            )
            for uc in u_callers:
                if uc.file_id == ent.file_id or uc.file_id in importer_file_ids or is_unique_symbol:
                    ref = _to_node_ref(uc, file_map, dep_role=False)
                    if ref["id"] not in seen_caller_ids:
                        seen_caller_ids.add(ref["id"])
                        caller_items.append(ref)

        # Match importing files that explicitly reference this symbol (e.g. Depends(get_db), db.query(Model))
        if importer_file_ids and ent.name and len(ent.name) >= 2:
            ws_dir = get_workspace_dir(str(ent.snapshot_id))
            sym_re = re.compile(rf"\b{re.escape(ent.name)}\b")
            for imp_fid in importer_file_ids:
                imp_file = file_map.get(imp_fid)
                if not imp_file:
                    continue
                node_key = f"file-{imp_file.id}"
                if node_key in seen_caller_ids:
                    continue
                try:
                    imp_text = read_snapshot_file(imp_file, ws_dir) or ""
                except Exception:
                    imp_text = ""
                if imp_text and sym_re.search(imp_text):
                    seen_caller_ids.add(node_key)
                    caller_items.append({
                        "id": node_key,
                        "name": imp_file.path.split("/")[-1],
                        "type": "import",
                    })

    return {
        "id": str(ent.id),
        "name": ent.name,
        "type": ent.type,
        "file_path": file_obj.path if file_obj else "",
        "start_line": ent.start_line,
        "end_line": ent.end_line,
        "source_code": source_code,
        "callers": caller_items[:50],
        "callees": callee_items[:50],
    }


@router.post("/{project_id}/entities/{entity_id:path}/impact")
def simulate_entity_impact(
    project_id: UUID,
    entity_id: str,
    max_depth: int = Query(default=5, ge=1, le=10),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Computes transitive upstream blast radius for a code entity or file node."""
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    snapshot = (
        db.query(RepositorySnapshot)
        .join(Repository)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )
    if not snapshot:
        raise HTTPException(status_code=404, detail="No snapshot found for project")

    from packages.shared.graph_algorithms import compute_blast_radius, classify_blast_risk

    target_name = entity_id
    seed_ids: List[str] = []

    if entity_id.startswith("file-"):
        try:
            file_uuid = UUID(entity_id[len("file-"):])
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid file UUID")
        file_obj = db.query(File).filter(File.id == file_uuid, File.snapshot_id == snapshot.id).first()
        if not file_obj:
            raise HTTPException(status_code=404, detail="File not found")
        target_name = file_obj.path
        file_entities = db.query(CodeEntity).filter(CodeEntity.file_id == file_obj.id).all()
        seed_ids = [str(e.id) for e in file_entities]
    elif entity_id.startswith("folder-"):
        folder_path = entity_id[len("folder-"):]
        target_name = folder_path
        folder_files = db.query(File).filter(
            File.snapshot_id == snapshot.id,
            File.path.startswith(folder_path + "/")
        ).all()
        if not folder_files:
            raise HTTPException(status_code=404, detail="Folder not found")
        file_ids = [f.id for f in folder_files]
        seed_ids = [str(e.id) for e in db.query(CodeEntity).filter(CodeEntity.file_id.in_(file_ids)).all()]
    else:
        try:
            ent_uuid = UUID(entity_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid entity UUID")
        ent = db.query(CodeEntity).filter(CodeEntity.id == ent_uuid, CodeEntity.snapshot_id == snapshot.id).first()
        if not ent:
            raise HTTPException(status_code=404, detail="Entity not found")
        target_name = ent.name
        seed_ids = [str(ent.id)]

    calls = db.query(CallRelationship).filter(CallRelationship.snapshot_id == snapshot.id).all()
    deps = db.query(Dependency).filter(Dependency.snapshot_id == snapshot.id).all()
    combined_edges = [
        (str(c.caller_id), str(c.callee_id)) for c in calls if c.caller_id and c.callee_id
    ] + [
        (str(d.source_id), str(d.target_id)) for d in deps if d.source_id and d.target_id
    ]

    merged_depths: Dict[str, int] = {}
    seed_set = set(seed_ids)
    for sid in seed_ids:
        res = compute_blast_radius(sid, combined_edges, max_depth=max_depth)
        for nid, depth in res["depths"].items():
            if nid in seed_set:
                continue
            if nid not in merged_depths or depth < merged_depths[nid]:
                merged_depths[nid] = depth

    impacted_uuids = [UUID(nid) for nid in merged_depths.keys()]
    impacted_entities = (
        db.query(CodeEntity, File.path)
        .outerjoin(File, CodeEntity.file_id == File.id)
        .filter(CodeEntity.id.in_(impacted_uuids))
        .all()
        if impacted_uuids
        else []
    )

    impacted_nodes = sorted(
        [
            {
                "id": str(ent.id),
                "name": ent.name,
                "type": ent.type,
                "file_path": fpath or "",
                "depth": merged_depths[str(ent.id)],
            }
            for ent, fpath in impacted_entities
        ],
        key=lambda x: (x["depth"], x["name"]),
    )
    affected_files = sorted({n["file_path"] for n in impacted_nodes if n["file_path"]})
    # Also map file node IDs for highlighting in the UI
    affected_file_objs = (
        db.query(File.id)
        .filter(File.snapshot_id == snapshot.id, File.path.in_(affected_files))
        .all()
        if affected_files
        else []
    )
    file_depths = {f"file-{fid}": 1 for (fid,) in affected_file_objs}

    direct_count = sum(1 for n in impacted_nodes if n["depth"] == 1)
    transitive_count = sum(1 for n in impacted_nodes if n["depth"] > 1)
    total = len(impacted_nodes)

    return {
        "target_id": entity_id,
        "target_name": target_name,
        "max_depth": max_depth,
        "risk_level": classify_blast_risk(total),
        "total_impacted": total,
        "direct_count": direct_count,
        "transitive_count": transitive_count,
        "affected_files_count": len(affected_files),
        "affected_files": affected_files,
        "impacted_nodes": impacted_nodes,
        "depths": {**merged_depths, **file_depths},
    }
