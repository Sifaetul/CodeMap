from typing import Dict, Any, List, Optional, Tuple
from collections import Counter
import re
import uuid
from sqlalchemy.orm import Session
from packages.shared.models import (
    CodeEntity,
    File,
    CallRelationship,
    Dependency,
    AnalysisFinding,
    ApiEndpoint,
    DatabaseEntity,
)
from packages.shared.utils.workspace import get_workspace_dir, read_snapshot_file
from packages.shared.ai.search import hybrid_code_search
from packages.shared.ai.code_analyzer import analyze_source_details, format_numbered_excerpt


_DEICTIC_RE = re.compile(
    r"\b(this|it|its|current|selected|here|this node|this file|this folder|this function|this class|ei|eita|etar|eta)\b",
    re.IGNORECASE,
)
_LINE_MENTION_RE = re.compile(r"\blines?\s*(\d{1,5})\b", re.IGNORECASE)
_CODE_INTENT_RE = re.compile(
    r"\b(source|code|snippet|impl\w*|line|lines|how|work|works|explain|walk\w*|logic|body|return|param\w*|dekhaw|bujhaw|kivabe|ki\s+kore)\b",
    re.IGNORECASE,
)
_DEP_INTENT_RE = re.compile(
    r"\b(depend\w*|call\w*|caller\w*|callee\w*|import\w*|ripple|impact|affect\w*|break\w*|usages?|used|connect\w*)\b",
    re.IGNORECASE,
)
_HEALTH_INTENT_RE = re.compile(
    r"\b(health|complex\w*|smell\w*|finding\w*|issue\w*|cycle\w*|risk\w*|fragile|refactor\w*|improv\w*|optimiz\w*|bug\w*|dead|secur\w*)\b",
    re.IGNORECASE,
)
_LANG_FENCE_MAP = {
    "python": "python",
    "typescript": "tsx",
    "javascript": "jsx",
    "tsx": "tsx",
    "jsx": "jsx",
    "java": "java",
    "go": "go",
    "rust": "rust",
    "sql": "sql",
    "json": "json",
    "yaml": "yaml",
    "markdown": "markdown",
}


def _read_file_text(file_obj: Optional[File], ws_dir: str) -> str:
    if not file_obj:
        return ""
    try:
        text = read_snapshot_file(file_obj, ws_dir)
        if text is not None:
            return text
    except Exception:
        pass
    return getattr(file_obj, "content", None) or ""


def _lang_fence(language: Optional[str], path: str = "") -> str:
    low = (language or "").strip().lower()
    if low in _LANG_FENCE_MAP:
        return _LANG_FENCE_MAP[low]
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    return {
        "py": "python",
        "ts": "typescript",
        "tsx": "tsx",
        "js": "javascript",
        "jsx": "jsx",
        "yml": "yaml",
        "yaml": "yaml",
        "json": "json",
        "md": "markdown",
        "sh": "bash",
    }.get(ext, ext or "text")


def collect_snapshot_documents(
    db: Session,
    snapshot_id: uuid.UUID,
    include_files: bool = False,
) -> List[Dict[str, Any]]:
    """Build searchable code documents (entities, plus files when include_files=True)."""
    all_entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snapshot_id).all()
    all_files = {
        f.id: f
        for f in db.query(File).filter(File.snapshot_id == snapshot_id).all()
    }
    ws_dir = get_workspace_dir(str(snapshot_id))

    file_text_cache: Dict[uuid.UUID, str] = {}
    files_with_children = {e.file_id for e in all_entities if e.file_id and e.type != "module"}

    def get_text(f_obj: Optional[File]) -> str:
        if not f_obj:
            return ""
        if f_obj.id not in file_text_cache:
            file_text_cache[f_obj.id] = _read_file_text(f_obj, ws_dir)
        return file_text_cache[f_obj.id]

    docs: List[Dict[str, Any]] = []
    if include_files:
        for f_obj in all_files.values():
            text = get_text(f_obj)
            lines = text.splitlines() if text else []
            docs.append({
                "id": f"file-{f_obj.id}",
                "name": f_obj.path.split("/")[-1],
                "type": "file",
                "path": f_obj.path,
                "start_line": 1,
                "end_line": len(lines) or f_obj.line_count or 1,
                "snippet": "\n".join(lines[:75])[:2000],
            })

    for e in all_entities:
        if e.type == "module" and e.file_id in files_with_children:
            continue
        f_obj = all_files.get(e.file_id)
        text = get_text(f_obj)
        snippet = ""
        if text and e.start_line and e.end_line:
            snippet = "\n".join(text.splitlines()[e.start_line - 1 : min(e.end_line, e.start_line + 75)])
        elif text:
            snippet = text[:1600]
        docs.append({
            "id": str(e.id),
            "name": e.name,
            "type": e.type,
            "path": f_obj.path if f_obj else "",
            "start_line": e.start_line,
            "end_line": e.end_line,
            "snippet": snippet[:2000],
        })
    return docs


def _infer_target_id_from_query(
    db: Session,
    snapshot_id: uuid.UUID,
    query: str,
    all_files: List[File],
    all_entities: List[CodeEntity],
) -> Optional[str]:
    """Match an explicit node, file path, folder, or symbol named in the user prompt."""
    q = query.strip()
    if not q:
        return None
    q_low = q.lower()

    # Check backticked targets first, then filename-like tokens, then identifier tokens
    quoted = re.findall(r"`([^`]{2,120})`", q)
    file_tokens = re.findall(r"([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})", q)
    ident_tokens = re.findall(r"\b([A-Za-z_][A-Za-z0-9_]{2,80})\b", q)
    quoted_set = {t.strip().lower() for t in quoted}
    candidates = quoted + file_tokens + ident_tokens
    stop = {
        "the", "and", "for", "this", "that", "what", "how", "does", "show", "explain",
        "source", "code", "file", "files", "node", "nodes", "folder", "folders", "class",
        "function", "method", "module", "imports", "import", "calls", "call", "caller",
        "callers", "callee", "callees", "line", "lines", "work", "works", "from", "with",
        "about", "tell", "describe", "repository", "repo", "project", "architecture",
        "codebase", "overview", "summary", "root", "implementation", "walkthrough",
        "complexity", "risk", "risks", "dependencies", "dependency", "endpoint", "endpoints",
        "database", "graph", "structure", "details", "detail",
        "kivabe", "kotha", "niye", "bolo", "dekhaw", "bujhaw", "kore", "ki",
    }

    # 1. Exact path / basename / folder match
    folder_paths = sorted(
        {"/".join(f.path.split("/")[:-1]) for f in all_files if "/" in f.path},
        key=len,
        reverse=True,
    )
    for cand in candidates:
        c_low = cand.strip().lower().lstrip("./")
        if not c_low or (c_low in stop and c_low not in quoted_set):
            continue
        for f in all_files:
            p_low = f.path.lower()
            base_low = p_low.split("/")[-1]
            if c_low == p_low or p_low.endswith("/" + c_low) or c_low == base_low:
                return f"file-{f.id}"

    # 2. Exact entity name match (prefer non-module functions/classes/methods)
    non_mod = [e for e in all_entities if e.type != "module"]
    for pool in (non_mod, all_entities):
        for cand in candidates:
            c_low = cand.strip().lower()
            if not c_low or (c_low in stop and c_low not in quoted_set):
                continue
            for e in pool:
                if e.name.lower() == c_low:
                    return str(e.id)

    # 3. Folder match when path token explicitly appears in query
    for fp in folder_paths:
        if len(fp) >= 3 and re.search(rf"(?<![\w/]){re.escape(fp.lower())}(?![\w/])", q_low):
            return f"folder-{fp}"

    return None


def _resolve_node_context(
    db: Session,
    snapshot_id: uuid.UUID,
    node_id: str,
    ws_dir: str,
    all_files: List[File],
    file_by_id: Dict[uuid.UUID, File],
    all_entities: List[CodeEntity],
    entity_by_id: Dict[uuid.UUID, CodeEntity],
    all_calls: List[CallRelationship],
    all_deps: List[Dependency],
    all_findings: List[AnalysisFinding],
) -> Optional[Dict[str, Any]]:
    """Build rich AST, graph coupling, and source snippet metadata for any graph node."""
    # Compute global entity centrality once so file/entity explanations include metrics
    from packages.shared.graph_algorithms import compute_pagerank, compute_coupling_metrics

    call_pairs = [(str(c.caller_id), str(c.callee_id)) for c in all_calls if c.caller_id and c.callee_id]
    ent_ids = [str(e.id) for e in all_entities]
    pageranks = compute_pagerank(ent_ids, call_pairs) if ent_ids else {}
    couplings = compute_coupling_metrics(ent_ids, call_pairs) if ent_ids else {}

    def ent_label(e: CodeEntity) -> str:
        f = file_by_id.get(e.file_id)
        loc = f" ({f.path}:{e.start_line or '?'})" if f else ""
        return f"`{e.name}` ({e.type}){loc}"

    # Root summary node
    if node_id == "project-root":
        lang_counts = Counter((f.language or "other") for f in all_files)
        top_folders = Counter(f.path.split("/")[0] if "/" in f.path else "(root)" for f in all_files)
        in_counts = Counter(str(c.callee_id) for c in all_calls if c.callee_id)
        top_hubs = [
            f"`{entity_by_id[uuid.UUID(eid)].name}` ({cnt} callers)"
            for eid, cnt in in_counts.most_common(6)
            if uuid.UUID(eid) in entity_by_id
        ]
        return {
            "resolved_id": "project-root",
            "name": "Repository Root",
            "type": "repository",
            "file_path": "/",
            "language": ", ".join(f"{k} ({v})" for k, v in lang_counts.most_common(5)),
            "total_files": len(all_files),
            "contained_symbols": [f"{folder}/ ({cnt} files)" for folder, cnt in top_folders.most_common(8)],
            "callers": top_hubs,
            "callees": [],
            "imports": [],
            "imported_by": [],
            "source_snippet": "",
        }

    # Folder / virtual Root files node
    if node_id.startswith("folder-"):
        folder_path = node_id[len("folder-"):]
        is_root_group = folder_path == "__root_files__"
        if is_root_group:
            folder_files = [f for f in all_files if "/" not in f.path]
            label = "Root files"
            rel_prefix = "(repository root)"
        else:
            folder_files = [f for f in all_files if f.path.startswith(folder_path + "/") or f.path == folder_path]
            label = folder_path.split("/")[-1]
            rel_prefix = folder_path

        folder_file_ids = {f.id for f in folder_files}
        folder_entities = [e for e in all_entities if e.file_id in folder_file_ids]
        folder_ent_ids = {e.id for e in folder_entities}

        ext_in_files: List[str] = []
        ext_out_files: List[str] = []
        for d in all_deps:
            s_ent = entity_by_id.get(d.source_id)
            t_ent = entity_by_id.get(d.target_id)
            if not s_ent or not t_ent:
                continue
            if d.source_id in folder_ent_ids and d.target_id not in folder_ent_ids:
                tf = file_by_id.get(t_ent.file_id)
                if tf and tf.path not in ext_out_files:
                    ext_out_files.append(tf.path)
            elif d.target_id in folder_ent_ids and d.source_id not in folder_ent_ids:
                sf = file_by_id.get(s_ent.file_id)
                if sf and sf.path not in ext_in_files:
                    ext_in_files.append(sf.path)

        subfolders = sorted({
            f.path[len(folder_path) + 1 :].split("/")[0]
            for f in folder_files
            if not is_root_group and "/" in f.path[len(folder_path) + 1 :]
        })
        key_symbols = [
            f"`{e.name}` ({e.type} in {file_by_id[e.file_id].path.split('/')[-1]})"
            for e in folder_entities
            if e.type != "module" and e.file_id in file_by_id
        ]
        summary_lines = [f"# Directory: {rel_prefix} ({len(folder_files)} files)"]
        if subfolders:
            summary_lines.append("# Subfolders: " + ", ".join(subfolders[:12]))
        for f in folder_files[:18]:
            summary_lines.append(f"- {f.path} ({f.language or 'text'}, {f.line_count or '?'} lines)")

        return {
            "resolved_id": node_id,
            "name": label,
            "type": "folder",
            "file_path": rel_prefix,
            "language": ", ".join(f"{k} ({v})" for k, v in Counter((f.language or "other") for f in folder_files).most_common(4)),
            "contained_files": [f.path for f in folder_files[:25]],
            "total_files": len(folder_files),
            "contained_symbols": key_symbols[:18],
            "imports": ext_out_files[:12],
            "imported_by": ext_in_files[:12],
            "callers": [],
            "callees": [],
            "source_snippet": "\n".join(summary_lines),
        }

    # File node
    if node_id.startswith("file-"):
        raw_id = node_id[len("file-"):]
        try:
            file_uuid = uuid.UUID(raw_id)
        except ValueError:
            return None
        f_obj = file_by_id.get(file_uuid)
        if not f_obj:
            return None

        text = _read_file_text(f_obj, ws_dir)
        file_entities = sorted(
            [e for e in all_entities if e.file_id == f_obj.id],
            key=lambda e: (e.start_line or 0, e.name),
        )
        file_ent_ids = {e.id for e in file_entities}

        imports_targets: List[str] = []
        imported_by_sources: List[str] = []
        for d in all_deps:
            if d.source_id in file_ent_ids and d.target_id not in file_ent_ids:
                t_ent = entity_by_id.get(d.target_id)
                tf = file_by_id.get(t_ent.file_id) if t_ent else None
                if tf and tf.path not in imports_targets:
                    imports_targets.append(tf.path)
            elif d.target_id in file_ent_ids and d.source_id not in file_ent_ids:
                s_ent = entity_by_id.get(d.source_id)
                sf = file_by_id.get(s_ent.file_id) if s_ent else None
                if sf and sf.path not in imported_by_sources:
                    imported_by_sources.append(sf.path)

        callers: List[str] = []
        callees: List[str] = []
        for c in all_calls:
            if c.callee_id in file_ent_ids and c.caller_id not in file_ent_ids:
                caller_e = entity_by_id.get(c.caller_id)
                if caller_e:
                    lbl = ent_label(caller_e)
                    if lbl not in callers:
                        callers.append(lbl)
            elif c.caller_id in file_ent_ids and c.callee_id not in file_ent_ids:
                if c.callee_id and c.callee_id in entity_by_id:
                    lbl = ent_label(entity_by_id[c.callee_id])
                    if lbl not in callees:
                        callees.append(lbl)
                elif c.callee_name and c.callee_name not in callees:
                    callees.append(f"`{c.callee_name}` (external)")

        non_mod = [e for e in file_entities if e.type != "module"]
        contained_symbols = [
            f"`{e.name}` ({e.type}, L{e.start_line or '?'}-L{e.end_line or '?'})"
            for e in non_mod
        ]
        ast_info = analyze_source_details(text, f_obj.language, f_obj.path.split("/")[-1])

        endpoints = (
            db.query(ApiEndpoint)
            .filter(ApiEndpoint.snapshot_id == snapshot_id, ApiEndpoint.entity_id.in_(list(file_ent_ids)))
            .all()
            if file_ent_ids else []
        )
        file_findings = [
            {"type": fn.type, "severity": fn.severity, "description": fn.description}
            for fn in all_findings
            if f_obj.path in (fn.description or "") or str(fn.evidence or "").find(f_obj.path) >= 0
        ]

        ca_count = len(callers) + len(imported_by_sources)
        ce_count = len(callees) + len(imports_targets)
        instab = round(ce_count / (ca_count + ce_count), 2) if (ca_count + ce_count) > 0 else 0.0

        return {
            "resolved_id": node_id,
            "name": f_obj.path.split("/")[-1],
            "type": "file",
            "file_path": f_obj.path,
            "start_line": 1,
            "end_line": len(text.splitlines()) if text else (f_obj.line_count or 1),
            "language": f_obj.language or _lang_fence(None, f_obj.path),
            "source_snippet": text[:12000],
            "contained_symbols": contained_symbols[:25],
            "imports": imports_targets[:15],
            "imported_by": imported_by_sources[:15],
            "callers": callers[:15],
            "callees": callees[:15],
            "ca": ca_count,
            "ce": ce_count,
            "instability": instab,
            "ast_analysis": ast_info,
            "api_endpoints": [f"{ep.method} {ep.route}" for ep in endpoints],
            "entity_findings": file_findings[:5],
        }

    # Code entity node (function, class, method, module)
    try:
        ent_uuid = uuid.UUID(node_id)
    except ValueError:
        return None
    ent = entity_by_id.get(ent_uuid)
    if not ent:
        return None

    f_obj = file_by_id.get(ent.file_id)
    full_text = _read_file_text(f_obj, ws_dir)
    snippet = full_text
    if full_text and ent.start_line and ent.end_line:
        lines = full_text.splitlines(keepends=True)
        snippet = "".join(lines[ent.start_line - 1 : ent.end_line])
    if not snippet and full_text:
        snippet = full_text

    callers: List[str] = []
    callees: List[str] = []
    for c in all_calls:
        if c.callee_id == ent.id and c.caller_id in entity_by_id:
            lbl = ent_label(entity_by_id[c.caller_id])
            if lbl not in callers:
                callers.append(lbl)
        elif c.caller_id == ent.id:
            if c.callee_id and c.callee_id in entity_by_id:
                lbl = ent_label(entity_by_id[c.callee_id])
                if lbl not in callees:
                    callees.append(lbl)
            elif c.callee_name:
                ext_lbl = f"`{c.callee_name}`"
                if ext_lbl not in callees:
                    callees.append(ext_lbl)

    imports_targets: List[str] = []
    imported_by_sources: List[str] = []
    sibling_ids = {e.id for e in all_entities if e.file_id == ent.file_id}
    for d in all_deps:
        if d.source_id in sibling_ids and d.target_id not in sibling_ids:
            t_ent = entity_by_id.get(d.target_id)
            tf = file_by_id.get(t_ent.file_id) if t_ent else None
            if tf and tf.path not in imports_targets:
                imports_targets.append(tf.path)
        elif d.target_id in sibling_ids and d.source_id not in sibling_ids:
            s_ent = entity_by_id.get(d.source_id)
            sf = file_by_id.get(s_ent.file_id) if s_ent else None
            if sf and sf.path not in imported_by_sources:
                imported_by_sources.append(sf.path)

    ast_info = analyze_source_details(snippet, f_obj.language if f_obj else None, ent.name)
    child_methods = [
        f"`{m.name}` ({m.type}, L{m.start_line or '?'}-L{m.end_line or '?'})"
        for m in all_entities
        if m.parent_id == ent.id
    ]
    endpoints = (
        db.query(ApiEndpoint)
        .filter(ApiEndpoint.snapshot_id == snapshot_id, ApiEndpoint.entity_id == ent.id)
        .all()
    )
    db_refs = (
        db.query(DatabaseEntity)
        .filter(DatabaseEntity.snapshot_id == snapshot_id, DatabaseEntity.entity_id == ent.id)
        .all()
    )
    ent_findings = [
        {"type": fn.type, "severity": fn.severity, "description": fn.description}
        for fn in all_findings
        if ent.name in (fn.description or "") or (f_obj and f_obj.path in (fn.description or ""))
    ]

    coup = couplings.get(str(ent.id), {"ca": len(callers), "ce": len(callees), "instability": 0.0})
    return {
        "resolved_id": str(ent.id),
        "name": ent.name,
        "type": ent.type,
        "file_path": f_obj.path if f_obj else "",
        "start_line": ent.start_line or 1,
        "end_line": ent.end_line or ast_info["line_count"],
        "language": (f_obj.language if f_obj else None) or _lang_fence(None, f_obj.path if f_obj else ""),
        "source_snippet": (snippet or "")[:12000],
        "contained_symbols": child_methods[:20],
        "callers": callers[:15],
        "callees": callees[:15],
        "imports": imports_targets[:12],
        "imported_by": imported_by_sources[:12],
        "ca": coup.get("ca", 0),
        "ce": coup.get("ce", 0),
        "instability": coup.get("instability", 0.0),
        "pagerank": round(pageranks.get(str(ent.id), 0.0), 5),
        "ast_analysis": ast_info,
        "api_endpoints": [f"{ep.method} {ep.route}" for ep in endpoints],
        "db_entities": [f"{db_e.name} ({db_e.type})" for db_e in db_refs],
        "entity_findings": ent_findings[:5],
    }


def retrieve_architecture_context(
    db: Session,
    snapshot_id: uuid.UUID,
    query: str,
    context_entity_id: Optional[str] = None,
    fallback_entity_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Retrieves rich architectural, AST, coupling, and source-code context from DB graph + workspace
    so both external LLMs and deterministic analysis answer accurately about ANY node or its code.
    """
    all_files = db.query(File).filter(File.snapshot_id == snapshot_id).all()
    all_entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snapshot_id).all()
    all_calls = db.query(CallRelationship).filter(CallRelationship.snapshot_id == snapshot_id).all()
    all_deps = db.query(Dependency).filter(Dependency.snapshot_id == snapshot_id).all()
    all_findings = db.query(AnalysisFinding).filter(AnalysisFinding.snapshot_id == snapshot_id).all()

    file_by_id = {f.id: f for f in all_files}
    entity_by_id = {e.id: e for e in all_entities}
    ws_dir = get_workspace_dir(str(snapshot_id))

    context: Dict[str, Any] = {
        "focused_entity": None,
        "related_entities": [],
        "call_relationships": [],
        "dependencies": [],
        "findings": [
            {"type": f.type, "severity": f.severity, "description": f.description}
            for f in all_findings[:8]
        ],
        "stats": {
            "files_count": len(all_files),
            "entities_count": len(all_entities),
            "calls_count": len(all_calls),
            "dependencies_count": len(all_deps),
        },
        "target_line": None,
    }

    line_match = _LINE_MENTION_RE.search(query or "")
    if line_match:
        try:
            context["target_line"] = int(line_match.group(1))
        except ValueError:
            pass

    # Determine which node user is asking about:
    # 1. Explicit file/symbol/folder named inside query (unless query uses deictics on current card)
    # 2. Explicitly selected context_entity_id
    # 3. Previous conversation's entity (for follow-up pronouns like "show its code")
    # 4. Top hybrid code search match when score is high
    explicit_from_query = _infer_target_id_from_query(db, snapshot_id, query, all_files, all_entities)
    target_id = context_entity_id
    if explicit_from_query and (
        not context_entity_id
        or not _DEICTIC_RE.search(query)
        or explicit_from_query != context_entity_id
    ):
        target_id = explicit_from_query
    elif not target_id and fallback_entity_id and _DEICTIC_RE.search(query):
        target_id = fallback_entity_id

    if target_id:
        context["focused_entity"] = _resolve_node_context(
            db, snapshot_id, target_id, ws_dir,
            all_files, file_by_id, all_entities, entity_by_id,
            all_calls, all_deps, all_findings,
        )

    # Hybrid TF-IDF search over files + entities
    search_docs = collect_snapshot_documents(db, snapshot_id, include_files=True)
    ranked = hybrid_code_search(query, search_docs, top_k=6)
    context["related_entities"] = [
        {
            "id": r["document"]["id"],
            "name": r["document"]["name"],
            "type": r["document"]["type"],
            "file_path": r["document"]["path"],
            "start_line": r["document"].get("start_line"),
            "end_line": r["document"].get("end_line"),
            "snippet": r["document"]["snippet"][:900],
            "score": r["score"],
        }
        for r in ranked
    ]

    if not context["focused_entity"] and ranked and ranked[0]["score"] >= 0.42:
        context["focused_entity"] = _resolve_node_context(
            db, snapshot_id, ranked[0]["document"]["id"], ws_dir,
            all_files, file_by_id, all_entities, entity_by_id,
            all_calls, all_deps, all_findings,
        )

    return context


def build_rag_prompt(
    query: str,
    context: Dict[str, Any],
    history: Optional[List[Dict[str, str]]] = None,
) -> str:
    """Builds a grounded LLM prompt with AST facts, call graph, and source code."""
    stats = context.get("stats", {})
    prompt_parts = [
        "You are CodeAtlas Architecture Intelligence, an expert senior software architect.",
        "Answer ONLY from verified facts in the repository context below. When explaining code or nodes, reference exact file paths, line numbers, symbols, dependencies, and actual control flow.",
        "",
        "=== Repository Stats ===",
        f"- Files: {stats.get('files_count', 0)}, Code Entities: {stats.get('entities_count', 0)}, Calls: {stats.get('calls_count', 0)}, Imports: {stats.get('dependencies_count', 0)}",
    ]

    if context.get("focused_entity"):
        fe = context["focused_entity"]
        prompt_parts.append("\n=== Focused Node ===")
        prompt_parts.append(f"- Name: {fe.get('name')} ({fe.get('type')})")
        if fe.get("file_path"):
            span = f"Lines {fe.get('start_line')}-{fe.get('end_line')}" if fe.get("start_line") else ""
            prompt_parts.append(f"- Location: {fe.get('file_path')} {span}".strip())
        if fe.get("language"):
            prompt_parts.append(f"- Language: {fe['language']}")
        if fe.get("ca") is not None or fe.get("ce") is not None:
            prompt_parts.append(f"- Coupling: Ca(in)={fe.get('ca', 0)}, Ce(out)={fe.get('ce', 0)}, Instability={fe.get('instability', 0)}")
        if fe.get("api_endpoints"):
            prompt_parts.append(f"- API Endpoints: {', '.join(fe['api_endpoints'])}")
        if fe.get("db_entities"):
            prompt_parts.append(f"- Database References: {', '.join(fe['db_entities'])}")
        if fe.get("contained_symbols"):
            prompt_parts.append(f"- Contained Symbols: {', '.join(fe['contained_symbols'][:15])}")
        if fe.get("callers"):
            prompt_parts.append(f"- Inbound Callers: {', '.join(fe['callers'][:10])}")
        if fe.get("callees"):
            prompt_parts.append(f"- Outbound Calls: {', '.join(fe['callees'][:10])}")
        if fe.get("imports"):
            prompt_parts.append(f"- Imports Files: {', '.join(fe['imports'][:10])}")
        if fe.get("imported_by"):
            prompt_parts.append(f"- Imported By Files: {', '.join(fe['imported_by'][:10])}")

        ast_info = fe.get("ast_analysis") or {}
        if ast_info.get("signature"):
            prompt_parts.append(f"- Signature: {ast_info['signature']}")
        if ast_info.get("control_flow"):
            prompt_parts.append(f"- Control Flow: {'; '.join(ast_info['control_flow'])}")
        if ast_info.get("calls_in_code"):
            prompt_parts.append(f"- Calls Made in Body: {', '.join(ast_info['calls_in_code'][:12])}")

        if fe.get("source_snippet"):
            fence = _lang_fence(fe.get("language"), fe.get("file_path", ""))
            prompt_parts.append(f"\n=== Source Code ===\n```{fence}\n{fe['source_snippet'][:6500]}\n```")

    if context.get("related_entities"):
        prompt_parts.append("\n=== Related Search Matches ===")
        for re_item in context["related_entities"][:5]:
            loc = f" ({re_item['file_path']})" if re_item.get("file_path") else ""
            prompt_parts.append(f"- {re_item['type']}: {re_item['name']}{loc}")
            if re_item.get("snippet"):
                prompt_parts.append(f"  ```\n  {re_item['snippet'][:500]}\n  ```")

    if context.get("findings"):
        prompt_parts.append("\n=== Architectural Findings ===")
        for f in context["findings"][:5]:
            prompt_parts.append(f"- [{f['severity']}] {f['type']}: {f['description']}")

    if history:
        prompt_parts.append("\n=== Recent Conversation ===")
        for turn in history[-4:]:
            role = "User" if turn.get("role") == "user" else "Assistant"
            prompt_parts.append(f"{role}: {str(turn.get('content', ''))[:400]}")

    prompt_parts.append("\n=== User Question ===")
    prompt_parts.append(query)
    prompt_parts.append("\n=== Instructions ===")
    prompt_parts.append(
        "Answer clearly, thoroughly, and accurately using Markdown sections. Explain purpose, exact code behavior/parameters/returns when source code is asked, and callers/imports/risks grounded in the evidence above."
    )
    return "\n".join(prompt_parts)


def _format_source_walkthrough(fe: Dict[str, Any], target_line: Optional[int]) -> List[str]:
    """Build detailed AST & source-code breakdown lines for focused file or entity."""
    lines: List[str] = []
    ast_info = fe.get("ast_analysis") or {}
    snippet = fe.get("source_snippet") or ""

    if ast_info.get("signature") or ast_info.get("docstring") or ast_info.get("control_flow"):
        lines.append("#### Implementation & Logic Breakdown")
        if ast_info.get("signature"):
            lines.append(f"- **Declaration:** `{ast_info['signature']}`")
        if ast_info.get("docstring"):
            lines.append(f"- **Purpose / Docstring:** {ast_info['docstring']}")
        if ast_info.get("params"):
            lines.append(f"- **Parameters:** `{'`, `'.join(ast_info['params'])}`")
        if ast_info.get("control_flow"):
            lines.append(f"- **Control Flow & Mechanics:** {'; '.join(ast_info['control_flow'])}")
        if ast_info.get("calls_in_code"):
            lines.append(f"- **Invoked Calls / APIs:** `{'`, `'.join(ast_info['calls_in_code'][:12])}`")
        if ast_info.get("returns"):
            lines.append(f"- **Return Values:** `{'`, `'.join(ast_info['returns'][:3])}`")
        if ast_info.get("line_count"):
            lines.append(
                f"- **Complexity:** {ast_info['line_count']} lines · estimated cyclomatic complexity **{ast_info.get('complexity', 1)}**"
            )
        lines.append("")

    if fe.get("contained_symbols"):
        label = "Defined Symbols Inside File" if fe.get("type") == "file" else "Child Methods / Symbols"
        lines.append(f"#### {label}")
        lines.append(", ".join(fe["contained_symbols"][:16]))
        lines.append("")

    if snippet:
        start_ln = fe.get("start_line") or 1
        end_ln = fe.get("end_line") or (start_ln + len(snippet.splitlines()) - 1)
        fence = _lang_fence(fe.get("language"), fe.get("file_path", ""))
        numbered = format_numbered_excerpt(snippet, start_line=start_ln, max_lines=95, target_line=target_line)
        lines.append(f"#### Source Code (`{fe.get('file_path', fe.get('name'))}`, L{start_ln}–L{end_ln})")
        lines.append(f"```{fence}\n{numbered}\n```")
        lines.append("")

    return lines


def _format_coupling_section(fe: Dict[str, Any]) -> List[str]:
    """Build inbound/outbound callers, imports, and ripple-risk lines."""
    lines: List[str] = ["#### Connections & Impact"]
    callers = fe.get("callers") or []
    callees = fe.get("callees") or []
    imports = fe.get("imports") or []
    imported_by = fe.get("imported_by") or []

    if callers:
        lines.append(f"- **Inbound Callers ({len(callers)}):** {', '.join(callers[:10])}")
    else:
        lines.append("- **Inbound Callers:** None detected directly.")

    if callees:
        lines.append(f"- **Outbound Calls ({len(callees)}):** {', '.join(callees[:10])}")
    else:
        lines.append("- **Outbound Calls:** None detected.")

    if imports:
        lines.append(f"- **Imports Files ({len(imports)}):** `{'`, `'.join(imports[:10])}`")
    if imported_by:
        lines.append(f"- **Imported By ({len(imported_by)}):** `{'`, `'.join(imported_by[:10])}`")

    if fe.get("api_endpoints"):
        lines.append(f"- **Exposed Endpoints:** `{'`, `'.join(fe['api_endpoints'])}`")
    if fe.get("db_entities"):
        lines.append(f"- **Database Models/Queries:** `{'`, `'.join(fe['db_entities'])}`")

    if fe.get("ca") is not None or fe.get("ce") is not None:
        instab = fe.get("instability", 0.0)
        stability_note = (
            "high instability (frequent dependency fan-out)"
            if instab >= 0.72 and fe.get("ce", 0) >= 3
            else "core hub (many dependents rely on it — test callers before editing)"
            if fe.get("ca", 0) >= 4
            else "balanced coupling"
        )
        lines.append(
            f"- **Metrics:** Ca (in) = **{fe.get('ca', 0)}**, Ce (out) = **{fe.get('ce', 0)}**, Instability = **{instab}** ({stability_note})"
        )
    return lines


def synthesize_architecture_fallback(query: str, context: Dict[str, Any]) -> str:
    """
    Deterministic AST, graph-coupling, and source-code intelligence engine.
    Produces thorough grounded answers for any node, folder, file, entity, or code question
    even when no external LLM / Ollama service is configured.
    """
    fe = context.get("focused_entity")
    findings = context.get("findings", [])
    related = context.get("related_entities", [])
    stats = context.get("stats", {})
    target_line = context.get("target_line")

    msg = query.lower()
    asks_code = bool(_CODE_INTENT_RE.search(msg)) or target_line is not None
    asks_deps = bool(_DEP_INTENT_RE.search(msg))
    asks_health = bool(_HEALTH_INTENT_RE.search(msg))

    if fe:
        name = fe.get("name", "Component")
        ent_type = fe.get("type", "entity")
        path = fe.get("file_path", "")
        parts: List[str] = [f"### {ent_type.capitalize()}: `{name}`"]

        meta_bits: List[str] = []
        if path:
            span = f" (Lines {fe['start_line']}–{fe['end_line']})" if fe.get("start_line") and fe.get("end_line") else ""
            meta_bits.append(f"**Location:** `{path}`{span}")
        if fe.get("language"):
            meta_bits.append(f"**Language:** `{fe['language']}`")
        if meta_bits:
            parts.append(" · ".join(meta_bits))
        parts.append("")

        if ent_type in ("folder", "repository"):
            total_files = fe.get("total_files", len(fe.get("contained_files") or []))
            if total_files:
                parts.append(f"Contains **{total_files} files** tracked under `{path}`.")
                parts.append("")
            if fe.get("contained_files"):
                parts.append("#### Files in This Node")
                for fp in fe["contained_files"][:18]:
                    parts.append(f"- `{fp}`")
                parts.append("")
            if fe.get("contained_symbols"):
                parts.append("#### Key Symbols Inside")
                parts.append(", ".join(fe["contained_symbols"][:16]))
                parts.append("")
            parts.extend(_format_coupling_section(fe))
            return "\n".join(parts)

        # File or CodeEntity node
        if asks_code or not (asks_deps or asks_health):
            parts.extend(_format_source_walkthrough(fe, target_line))

        if asks_deps or not asks_code:
            parts.extend(_format_coupling_section(fe))
            parts.append("")
        elif fe.get("callers") or fe.get("imports"):
            parts.extend(_format_coupling_section(fe))
            parts.append("")

        ent_findings = fe.get("entity_findings") or []
        if asks_health or ent_findings:
            parts.append("#### Health & Refactoring Notes")
            ast_info = fe.get("ast_analysis") or {}
            cx = ast_info.get("complexity", 1)
            ln = ast_info.get("line_count", 0)
            if cx >= 12 or ln >= 100:
                parts.append(
                    f"- **Complexity Alert:** `{name}` spans **{ln} lines** with cyclomatic complexity **{cx}**; consider decomposing helper branches into smaller testable units."
                )
            elif ln:
                parts.append(f"- **Maintainability:** Compact scope (**{ln} lines**, complexity **{cx}**).")
            for fn in ent_findings:
                parts.append(f"- **[{fn['severity']}] {fn['type']}:** {fn['description']}")
            parts.append("")

        return "\n".join(parts).strip()

    if asks_health and findings:
        lines = ["### Architectural Findings & Health Diagnostics", ""]
        for f in findings:
            lines.append(f"- **[{f['severity']}] {f['type']}**: {f['description']}")
        return "\n".join(lines)

    if related:
        lines = [
            "### Matching Codebase Components",
            "",
            f"Repository scope: **{stats.get('files_count', 0)} files**, **{stats.get('entities_count', 0)} entities**, **{stats.get('calls_count', 0)} calls**, **{stats.get('dependencies_count', 0)} imports**.",
            "",
        ]
        for r in related[:5]:
            loc = f"`{r['file_path']}`" if r.get("file_path") else ""
            span = f" (L{r['start_line']}-L{r['end_line']})" if r.get("start_line") else ""
            lines.append(f"- **`{r['name']}`** ({r['type']}) — {loc}{span}")
            if r.get("snippet") and asks_code:
                fence = _lang_fence(None, r.get("file_path", ""))
                excerpt = "\n".join(r["snippet"].splitlines()[:22])
                lines.append(f"```{fence}\n{excerpt}\n```")
        lines.append("\nTip: Click any node card in the Architecture Map or ask directly with an exact file or function name (for example, `Explain ArchitectureCanvas.tsx source code`).")
        return "\n".join(lines)

    return (
        "### Codebase Architecture Overview\n\n"
        f"This codebase contains **{stats.get('files_count', 0)} files** and **{stats.get('entities_count', 0)} analyzed code entities**, "
        f"connected by **{stats.get('calls_count', 0)} call relationships** and **{stats.get('dependencies_count', 0)} imports**.\n\n"
        "Click any folder, file, class, or function node on the map (or mention its name directly in your question) to inspect its implementation, source code, callers, and imports."
    )
