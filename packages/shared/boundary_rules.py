"""Architecture Boundary Rules engine ("Architecture Linter").

Evaluates layer import/call boundaries, circular dependencies, and coupling caps
against the latest analyzed repository snapshot.
"""
from collections import defaultdict
from fnmatch import fnmatchcase
from typing import Any, Dict, List, Optional, Set, Tuple
from uuid import UUID

from sqlalchemy.orm import Session

from packages.shared.graph_algorithms import detect_cycles
from packages.shared.models import (
    AnalysisJob,
    ArchitectureRule,
    CallRelationship,
    CodeEntity,
    Dependency,
    Project,
    Repository,
    RepositorySnapshot,
)
from packages.shared.models.code_entity import File


RULE_PRESETS: List[Dict[str, Any]] = [
    {
        "key": "no-routes-to-models",
        "name": "Routes must not import DB Models directly",
        "description": "Enforces layered architecture: route handlers should delegate to services instead of touching ORM/models.",
        "rule_type": "forbidden_edge",
        "source_pattern": "*/api/*,*/routes/*,*/controllers/*",
        "target_pattern": "*/models/*,*/db/*,*/repositories/*",
        "threshold": None,
        "severity": "error",
    },
    {
        "key": "ui-no-backend",
        "name": "UI layers must not import Server / DB modules",
        "description": "Prevents client components or pages from pulling in backend routes, ORM models, or DB drivers.",
        "rule_type": "forbidden_edge",
        "source_pattern": "*components*,*pages*,*/web/*",
        "target_pattern": "*models*,*database*,*repositories*,*/routers/*",
        "threshold": None,
        "severity": "error",
    },
    {
        "key": "zero-circular-deps",
        "name": "Zero Circular Dependencies",
        "description": "Flags strongly connected dependency/call cycles between files or modules.",
        "rule_type": "no_cycles",
        "source_pattern": None,
        "target_pattern": None,
        "threshold": None,
        "severity": "warning",
    },
    {
        "key": "max-coupling-ce",
        "name": "Max File Outbound Coupling (Ce <= 6)",
        "description": "Detects god-modules importing or calling too many external files.",
        "rule_type": "max_coupling",
        "source_pattern": "*",
        "target_pattern": None,
        "threshold": 6,
        "severity": "warning",
    },
]


def _match_patterns(pattern_str: Optional[str], file_path: str, entity_name: str = "") -> bool:
    if not pattern_str or not pattern_str.strip():
        return True
    rel = (file_path or "").strip().lstrip("/").lower()
    rooted = f"/{rel}" if rel else ""
    ent = (entity_name or "").strip().lower()
    tokens = [tok.strip().lower() for tok in pattern_str.split(",") if tok.strip()]
    for tok in tokens:
        if "*" in tok or "?" in tok:
            if (rel and fnmatchcase(rel, tok)) or (rooted and fnmatchcase(rooted, tok)) or (ent and fnmatchcase(ent, tok)):
                return True
        else:
            if (rel and tok in rel) or (ent and tok in ent):
                return True
    return False


def _latest_completed_snapshot(db: Session, project_id: UUID) -> Optional[RepositorySnapshot]:
    return (
        db.query(RepositorySnapshot)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .join(AnalysisJob, AnalysisJob.snapshot_id == RepositorySnapshot.id)
        .filter(Repository.project_id == project_id, AnalysisJob.status == "COMPLETED")
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )


def serialize_rule(rule: ArchitectureRule) -> Dict[str, Any]:
    return {
        "id": str(rule.id),
        "name": rule.name,
        "rule_type": rule.rule_type,
        "source_pattern": rule.source_pattern,
        "target_pattern": rule.target_pattern,
        "threshold": rule.threshold,
        "severity": rule.severity,
        "enabled": bool(rule.enabled),
        "is_preset": False,
    }


def evaluate_boundary_rules(
    db: Session,
    project: Project,
    preview_rule: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Evaluate persisted or preset architecture boundary rules on the latest snapshot."""
    saved_rules = (
        db.query(ArchitectureRule)
        .filter(ArchitectureRule.project_id == project.id)
        .order_by(ArchitectureRule.created_at.asc())
        .all()
    )

    using_default_presets = False
    if saved_rules:
        effective_rules = [serialize_rule(r) for r in saved_rules]
    else:
        using_default_presets = True
        effective_rules = [
            {
                "id": f"preset-{p['key']}",
                "name": p["name"],
                "rule_type": p["rule_type"],
                "source_pattern": p["source_pattern"],
                "target_pattern": p["target_pattern"],
                "threshold": p["threshold"],
                "severity": p["severity"],
                "enabled": True,
                "is_preset": True,
            }
            for p in RULE_PRESETS
            if p["key"] != "ui-no-backend"
        ]

    if preview_rule:
        effective_rules = [
            {
                "id": "preview-rule",
                "name": str(preview_rule.get("name") or "Preview Rule")[:120],
                "rule_type": str(preview_rule.get("rule_type") or "forbidden_edge"),
                "source_pattern": preview_rule.get("source_pattern"),
                "target_pattern": preview_rule.get("target_pattern"),
                "threshold": preview_rule.get("threshold"),
                "severity": "warning" if preview_rule.get("severity") == "warning" else "error",
                "enabled": True,
                "is_preset": False,
                "is_preview": True,
            }
        ] + [r for r in effective_rules if r.get("enabled")]

    snap = _latest_completed_snapshot(db, project.id)
    if not snap:
        return {
            "using_default_presets": using_default_presets,
            "rules": effective_rules,
            "presets": RULE_PRESETS,
            "summary": {
                "total_rules": len([r for r in effective_rules if r["enabled"]]),
                "passed_rules": len([r for r in effective_rules if r["enabled"]]),
                "failed_rules": 0,
                "error_count": 0,
                "warning_count": 0,
                "violation_count": 0,
                "pass_rate": 100.0,
            },
            "violations": [],
            "node_violations": {},
            "violated_edge_ids": [],
            "violated_node_pairs": [],
        }

    files = db.query(File).filter(File.snapshot_id == snap.id).all()
    file_by_id: Dict[UUID, File] = {f.id: f for f in files}
    entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snap.id).all()
    ent_by_id: Dict[UUID, CodeEntity] = {e.id: e for e in entities}

    deps = db.query(Dependency).filter(Dependency.snapshot_id == snap.id).all()
    calls = (
        db.query(CallRelationship)
        .filter(
            CallRelationship.snapshot_id == snap.id,
            CallRelationship.callee_id.isnot(None),
        )
        .all()
    )

    # Precompute cross-file edges & outbound coupling per file
    file_graph_edges: List[Tuple[str, str]] = []
    outbound_files: Dict[UUID, Set[UUID]] = defaultdict(set)
    cross_edges: List[Dict[str, Any]] = []

    for d in deps:
        s_ent = ent_by_id.get(d.source_id)
        t_ent = ent_by_id.get(d.target_id)
        if not s_ent or not t_ent or not s_ent.file_id or not t_ent.file_id:
            continue
        if s_ent.file_id == t_ent.file_id:
            continue
        s_file = file_by_id.get(s_ent.file_id)
        t_file = file_by_id.get(t_ent.file_id)
        if not s_file or not t_file:
            continue
        if s_file.is_test or t_file.is_test:
            continue
        file_graph_edges.append((str(s_file.id), str(t_file.id)))
        outbound_files[s_file.id].add(t_file.id)
        cross_edges.append({
            "edge_id": f"edge-dep-{d.id}",
            "kind": "import",
            "line_number": d.line_number,
            "s_ent": s_ent,
            "t_ent": t_ent,
            "s_file": s_file,
            "t_file": t_file,
        })

    for c in calls:
        s_ent = ent_by_id.get(c.caller_id)
        t_ent = ent_by_id.get(c.callee_id) if c.callee_id else None
        if not s_ent or not t_ent or not s_ent.file_id or not t_ent.file_id:
            continue
        if s_ent.file_id == t_ent.file_id:
            continue
        s_file = file_by_id.get(s_ent.file_id)
        t_file = file_by_id.get(t_ent.file_id)
        if not s_file or not t_file or s_file.is_test or t_file.is_test:
            continue
        file_graph_edges.append((str(s_file.id), str(t_file.id)))
        outbound_files[s_file.id].add(t_file.id)
        cross_edges.append({
            "edge_id": f"edge-call-{c.id}",
            "kind": "call",
            "line_number": c.line_number,
            "s_ent": s_ent,
            "t_ent": t_ent,
            "s_file": s_file,
            "t_file": t_file,
        })

    violations: List[Dict[str, Any]] = []
    node_violations: Dict[str, Dict[str, Any]] = {}
    violated_edge_ids: Set[str] = set()
    violated_pair_keys: Set[Tuple[str, str]] = set()
    violated_node_pairs: List[Dict[str, str]] = []
    failed_rule_ids: Set[str] = set()

    def _mark_node(nid: str, sev: str):
        cur = node_violations.get(nid)
        if not cur:
            node_violations[nid] = {"severity": sev, "count": 1}
        else:
            cur["count"] += 1
            if sev == "error":
                cur["severity"] = "error"

    active_rules = [r for r in effective_rules if r.get("enabled")]
    for rule in active_rules:
        rid = rule["id"]
        rtype = rule["rule_type"]
        sev = "warning" if rule["severity"] == "warning" else "error"

        if rtype == "forbidden_edge":
            seen_pair_for_rule: Set[Tuple[str, str, str]] = set()
            for ce in cross_edges:
                s_file: File = ce["s_file"]
                t_file: File = ce["t_file"]
                s_ent: CodeEntity = ce["s_ent"]
                t_ent: CodeEntity = ce["t_ent"]
                if not _match_patterns(rule.get("source_pattern"), s_file.path, s_ent.name):
                    continue
                if not _match_patterns(rule.get("target_pattern"), t_file.path, t_ent.name):
                    continue

                dedup_k = (str(s_file.id), str(t_file.id), ce["kind"])
                violated_edge_ids.add(ce["edge_id"])
                sf_nid = f"file-{s_file.id}"
                tf_nid = f"file-{t_file.id}"
                se_nid = sf_nid if s_ent.type == "module" else str(s_ent.id)
                te_nid = tf_nid if t_ent.type == "module" else str(t_ent.id)
                for a, b in ((sf_nid, tf_nid), (se_nid, te_nid)):
                    if (a, b) not in violated_pair_keys:
                        violated_pair_keys.add((a, b))
                        violated_node_pairs.append({
                            "source": a,
                            "target": b,
                            "severity": sev,
                            "rule_name": rule["name"],
                        })

                if dedup_k in seen_pair_for_rule:
                    continue
                seen_pair_for_rule.add(dedup_k)
                failed_rule_ids.add(rid)
                _mark_node(sf_nid, sev)
                _mark_node(tf_nid, sev)
                if se_nid != sf_nid:
                    _mark_node(se_nid, sev)
                violations.append({
                    "id": f"viol-{rid}-{len(violations)+1}",
                    "rule_id": rid,
                    "rule_name": rule["name"],
                    "rule_type": rtype,
                    "severity": sev,
                    "kind": ce["kind"],
                    "edge_id": ce["edge_id"],
                    "source_node_id": sf_nid,
                    "target_node_id": tf_nid,
                    "source_path": s_file.path,
                    "target_path": t_file.path,
                    "line_number": ce["line_number"] or s_ent.start_line or 1,
                    "message": f"{s_file.path} ({ce['kind']}s) {t_file.path}, violating '{rule['name']}'",
                })

        elif rtype == "no_cycles":
            cycles = detect_cycles(list(set(file_graph_edges)))
            for idx, cycle in enumerate(cycles):
                cycle_uuids = set(cycle)
                failed_rule_ids.add(rid)
                cycle_names: List[str] = []
                first_nid = None
                for fid_str in cycle:
                    try:
                        fobj = file_by_id.get(UUID(fid_str))
                    except ValueError:
                        fobj = None
                    if fobj:
                        cycle_names.append(fobj.path.split("/")[-1])
                        nid = f"file-{fobj.id}"
                        _mark_node(nid, sev)
                        if not first_nid:
                            first_nid = nid
                for ce in cross_edges:
                    if str(ce["s_file"].id) in cycle_uuids and str(ce["t_file"].id) in cycle_uuids:
                        violated_edge_ids.add(ce["edge_id"])
                        pair = (f"file-{ce['s_file'].id}", f"file-{ce['t_file'].id}")
                        if pair not in violated_pair_keys:
                            violated_pair_keys.add(pair)
                            violated_node_pairs.append({
                                "source": pair[0],
                                "target": pair[1],
                                "severity": sev,
                                "rule_name": rule["name"],
                            })
                violations.append({
                    "id": f"viol-{rid}-cycle-{idx+1}",
                    "rule_id": rid,
                    "rule_name": rule["name"],
                    "rule_type": rtype,
                    "severity": sev,
                    "kind": "cycle",
                    "edge_id": None,
                    "source_node_id": first_nid,
                    "target_node_id": first_nid,
                    "source_path": " <-> ".join(cycle_names) if cycle_names else f"{len(cycle)} files",
                    "target_path": "",
                    "line_number": 1,
                    "message": f"Circular dependency cycle across {' -> '.join(cycle_names)}",
                })

        elif rtype == "max_coupling":
            cap = max(1, int(rule.get("threshold") or 6))
            for fid, targets in sorted(outbound_files.items(), key=lambda kv: -len(kv[1])):
                fobj = file_by_id.get(fid)
                if not fobj or fobj.is_test or fobj.is_generated:
                    continue
                if not _match_patterns(rule.get("source_pattern") or "*", fobj.path):
                    continue
                ce_count = len(targets)
                if ce_count > cap:
                    failed_rule_ids.add(rid)
                    fnid = f"file-{fobj.id}"
                    _mark_node(fnid, sev)
                    violations.append({
                        "id": f"viol-{rid}-{fid}",
                        "rule_id": rid,
                        "rule_name": rule["name"],
                        "rule_type": rtype,
                        "severity": sev,
                        "kind": "coupling",
                        "edge_id": None,
                        "source_node_id": fnid,
                        "target_node_id": fnid,
                        "source_path": fobj.path,
                        "target_path": "",
                        "line_number": 1,
                        "message": f"{fobj.path} depends on {ce_count} external files (limit: {cap})",
                    })

    # Roll up file violations to ancestor folders so Folders view highlights violations clearly
    for fid, fobj in file_by_id.items():
        fnid = f"file-{fid}"
        f_viol = node_violations.get(fnid)
        if not f_viol or "/" not in fobj.path:
            continue
        cur_dir = ""
        for part in fobj.path.split("/")[:-1]:
            cur_dir = f"{cur_dir}/{part}" if cur_dir else part
            _mark_node(f"folder-{cur_dir}", f_viol["severity"])

    total_rules = len(active_rules)
    failed_count = len(failed_rule_ids)
    passed_count = max(0, total_rules - failed_count)
    error_count = sum(1 for v in violations if v["severity"] == "error")
    warning_count = sum(1 for v in violations if v["severity"] == "warning")
    pass_rate = round((passed_count / total_rules) * 100.0, 1) if total_rules else 100.0

    # Order errors before warnings
    violations.sort(key=lambda v: (0 if v["severity"] == "error" else 1, v["rule_name"], v["source_path"]))

    return {
        "using_default_presets": using_default_presets,
        "rules": effective_rules,
        "presets": RULE_PRESETS,
        "summary": {
            "total_rules": total_rules,
            "passed_rules": passed_count,
            "failed_rules": failed_count,
            "error_count": error_count,
            "warning_count": warning_count,
            "violation_count": len(violations),
            "pass_rate": pass_rate,
        },
        "violations": violations[:80],
        "node_violations": node_violations,
        "violated_edge_ids": sorted(violated_edge_ids),
        "violated_node_pairs": violated_node_pairs,
    }
