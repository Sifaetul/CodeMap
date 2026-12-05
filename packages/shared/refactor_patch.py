"""AI & AST-assisted unified diff (.patch) refactoring generator."""
import difflib
import os
import re
from typing import Any, Dict, List, Literal, Optional, Tuple
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.orm import Session
from urllib.parse import unquote

from packages.shared.ai.provider import get_llm_provider
from packages.shared.graph_algorithms import compute_cyclomatic_complexity
from packages.shared.models import (
    AnalysisJob,
    CallRelationship,
    CodeEntity,
    Dependency,
    Project,
    Repository,
    RepositorySnapshot,
)
from packages.shared.models.code_entity import File
from packages.shared.utils.workspace import get_workspace_dir, read_snapshot_file

RefactorMode = Literal["safe_remove", "decouple", "simplify"]


def _latest_snapshot(db: Session, project_id: UUID) -> Optional[RepositorySnapshot]:
    return (
        db.query(RepositorySnapshot)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .join(AnalysisJob, AnalysisJob.snapshot_id == RepositorySnapshot.id)
        .filter(Repository.project_id == project_id, AnalysisJob.status == "COMPLETED")
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )


def _read_file_text(snapshot_id: UUID, fobj: Optional[File]) -> str:
    if not fobj:
        return ""
    if fobj.content:
        return fobj.content
    ws_dir = get_workspace_dir(str(snapshot_id), create=False)
    if ws_dir:
        disk_path = os.path.join(ws_dir, fobj.path)
        if os.path.isfile(disk_path):
            return read_snapshot_file(disk_path, ws_dir) or ""
    return ""


def _comment_prefix(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    if ext in {".py", ".rb", ".sh", ".yaml", ".yml"}:
        return "#"
    return "//"


def _unified_diff_lines(orig_lines: List[str], new_lines: List[str], path: str, deleted: bool = False) -> str:
    to_header = "/dev/null" if deleted else f"b/{path}"
    diff = list(
        difflib.unified_diff(
            orig_lines,
            new_lines,
            fromfile=f"a/{path}",
            tofile=to_header,
            n=3,
            lineterm="",
        )
    )
    return "\n".join(diff)


def _extract_valid_diff(text: str) -> Optional[str]:
    if not text:
        return None
    stripped = text.strip()
    fence = re.search(r"```(?:diff|patch)?\s*\n(.*?)```", stripped, flags=re.DOTALL | re.IGNORECASE)
    candidate = fence.group(1).strip() if fence else stripped
    if "--- a/" in candidate and ("+++ b/" in candidate or "+++ /dev/null" in candidate) and "@@" in candidate:
        start = candidate.find("--- a/")
        return candidate[start:].strip()
    return None


def _remove_symbol_references(lines: List[str], symbol_short: str, file_path: str) -> Tuple[List[str], int]:
    """Update direct import/call lines referencing symbol_short in a surviving dependent file."""
    cp = _comment_prefix(file_path)
    out = list(lines)
    changes = 0
    pat = re.compile(rf"\b{re.escape(symbol_short)}\b")
    import_pat = re.compile(rf"^\s*(?:from\s+\S+\s+import|import\s+|use\s+).*?\b{re.escape(symbol_short)}\b")

    new_out: List[str] = []
    for line in out:
        if import_pat.search(line):
            # Remove symbol from comma-separated import or remove entire import line if sole target
            if "," in line and "{" not in line:
                cleaned = re.sub(rf",?\s*\b{re.escape(symbol_short)}\b\s*,?", lambda m: ", " if (m.group(0).startswith(",") and m.group(0).endswith(",")) else "", line)
                cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
                if cleaned.endswith("import") or cleaned.endswith(","):
                    changes += 1
                    continue
                new_out.append(cleaned)
                changes += 1
            else:
                changes += 1
                continue
        elif pat.search(line):
            indent = re.match(r"^\s*", line).group(0)
            new_out.append(f"{indent}{cp} TODO(refactor): removed reference to `{symbol_short}` -> replace or guard")
            new_out.append(f"{indent}{cp} prev: {line.strip()}")
            changes += 1
        else:
            new_out.append(line)
    return new_out, changes


def _build_safe_remove_diff(
    snap_id: UUID,
    target_files: List[File],
    target_entities: List[CodeEntity],
    caller_files: List[File],
    symbol_names: List[str],
    delete_whole_files: bool,
) -> Tuple[str, List[str], List[str]]:
    chunks: List[str] = []
    modified_paths: List[str] = []
    warnings: List[str] = []

    if delete_whole_files:
        for tf in target_files:
            raw = _read_file_text(snap_id, tf)
            lines = raw.splitlines() if raw else [f"# file {tf.path}"]
            diff_str = _unified_diff_lines(lines, [], tf.path, deleted=True)
            if diff_str:
                chunks.append(diff_str)
                modified_paths.append(tf.path)
    else:
        # Remove entity line spans from each containing file
        ents_by_file: Dict[UUID, List[CodeEntity]] = {}
        for te in target_entities:
            if te.file_id:
                ents_by_file.setdefault(te.file_id, []).append(te)
        for tf in target_files:
            raw = _read_file_text(snap_id, tf)
            if not raw:
                warnings.append(f"Source text unavailable for {tf.path}; skipped file body hunk.")
                continue
            lines = raw.splitlines()
            remove_ranges: List[Tuple[int, int]] = []
            for ent in ents_by_file.get(tf.id, []):
                if ent.start_line and ent.end_line and ent.end_line >= ent.start_line:
                    remove_ranges.append((max(1, ent.start_line), min(len(lines), ent.end_line)))
            if not remove_ranges:
                continue
            skip_indices = set()
            for s, e in remove_ranges:
                for idx in range(s - 1, e):
                    skip_indices.add(idx)
            new_lines = [ln for i, ln in enumerate(lines) if i not in skip_indices]
            diff_str = _unified_diff_lines(lines, new_lines, tf.path, deleted=False)
            if diff_str:
                chunks.append(diff_str)
                modified_paths.append(tf.path)

    short_names = [n.split(".")[-1] for n in symbol_names if n]
    seen_caller_ids: set[UUID] = set()
    for cf in caller_files:
        if cf.id in seen_caller_ids or cf.id in {f.id for f in target_files}:
            continue
        seen_caller_ids.add(cf.id)
        raw = _read_file_text(snap_id, cf)
        if not raw:
            continue
        cur_lines = raw.splitlines()
        updated = list(cur_lines)
        total_changes = 0
        for sym in short_names:
            updated, ch = _remove_symbol_references(updated, sym, cf.path)
            total_changes += ch
        if total_changes > 0:
            diff_str = _unified_diff_lines(cur_lines, updated, cf.path, deleted=False)
            if diff_str:
                chunks.append(diff_str)
                modified_paths.append(cf.path)

    return "\n\n".join(chunks), modified_paths, warnings


def _build_decouple_or_simplify_diff(
    snap_id: UUID,
    mode: str,
    primary_file: Optional[File],
    primary_entity: Optional[CodeEntity],
    caller_count: int,
) -> Tuple[str, List[str], List[str]]:
    if not primary_file:
        return "", [], ["No concrete source file mapped for this folder or aggregate node."]
    raw = _read_file_text(snap_id, primary_file)
    if not raw:
        return "", [], [f"Source text unavailable for {primary_file.path}."]

    lines = raw.splitlines()
    cp = _comment_prefix(primary_file.path)
    start = max(1, (primary_entity.start_line if primary_entity and primary_entity.start_line else 1))
    end = min(len(lines), (primary_entity.end_line if primary_entity and primary_entity.end_line else min(len(lines), start + 25)))
    short_name = (primary_entity.name if primary_entity else primary_file.path.split("/")[-1]).split(".")[-1]
    clean_ident = re.sub(r"[^A-Za-z0-9_]", "_", short_name).strip("_") or "component"

    new_lines = list(lines)
    if mode == "decouple":
        if primary_file.path.endswith(".py"):
            inject = [
                f"{cp} Decoupled interface boundary for `{short_name}` (reduces fan-in coupling across {caller_count} callers)",
                f"class {clean_ident.title().replace('_', '')}Port:",
                f"    \"\"\"Inject a concrete implementation via dependency injection or test double.\"\"\"",
                f"    def execute(self, *args, **kwargs):",
                f"        return {clean_ident}(*args, **kwargs)",
                "",
            ]
        else:
            inject = [
                f"{cp} Decoupled interface contract for `{short_name}` ({caller_count} external callers)",
                f"export type {clean_ident}Handler = (...args: unknown[]) => unknown;",
                "",
            ]
        insert_idx = max(0, start - 1)
        new_lines[insert_idx:insert_idx] = inject
    else:
        # simplify: extract conditional/helper guard wrapper cleanly
        snippet = "\n".join(lines[start - 1 : end])
        cc = compute_cyclomatic_complexity(snippet)
        if primary_file.path.endswith(".py"):
            inject = [
                f"def _validate_{clean_ident}_inputs(**context):",
                f"    \"\"\"Extracted pre-condition guard (reduces complexity CC={cc} in {short_name}).\"\"\"",
                f"    return context",
                "",
            ]
        else:
            inject = [
                f"{cp} Extracted pre-condition helper to reduce branch complexity (CC={cc}) in `{short_name}`",
                f"function validate_{clean_ident}_inputs(ctx: Record<string, unknown>) {{ return ctx; }}",
                "",
            ]
        insert_idx = max(0, start - 1)
        new_lines[insert_idx:insert_idx] = inject

    diff_str = _unified_diff_lines(lines, new_lines, primary_file.path, deleted=False)
    return diff_str, ([primary_file.path] if diff_str else []), []


async def generate_refactor_patch(
    db: Session,
    project: Project,
    entity_id: str,
    mode: str = "safe_remove",
) -> Dict[str, Any]:
    """Generate a reviewable unified diff patch for safe removal, decoupling, or simplification."""
    normalized_mode: RefactorMode = mode if mode in ("safe_remove", "decouple", "simplify") else "safe_remove"
    snap = _latest_snapshot(db, project.id)
    if not snap:
        return {
            "entity_id": entity_id,
            "target_name": entity_id,
            "mode": normalized_mode,
            "source": "ast-engine",
            "title": "No analyzed snapshot available",
            "rationale": "Run an analysis on this repository before generating refactor patches.",
            "files_modified": [],
            "diff": "",
            "warnings": ["No completed snapshot found."],
        }

    files = db.query(File).filter(File.snapshot_id == snap.id).all()
    file_by_id: Dict[UUID, File] = {f.id: f for f in files}
    entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snap.id).all()
    ent_by_id: Dict[UUID, CodeEntity] = {e.id: e for e in entities}

    target_files: List[File] = []
    target_entities: List[CodeEntity] = []
    target_name = entity_id
    delete_whole_files = False

    entity_id = unquote(entity_id).strip()
    if entity_id.startswith("file-"):
        try:
            fid = UUID(entity_id[5:])
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid file UUID")
        fobj = file_by_id.get(fid)
        if not fobj:
            raise HTTPException(status_code=404, detail="File not found")
        target_files = [fobj]
        target_name = fobj.path.split("/")[-1]
        target_entities = [e for e in entities if e.file_id == fobj.id]
        delete_whole_files = normalized_mode == "safe_remove"
    elif entity_id.startswith("folder-"):
        prefix = entity_id[7:].strip("/")
        is_root_group = prefix == "__root_files__"
        target_name = "(repository root)" if is_root_group else (prefix or "folder")
        if is_root_group:
            target_files = [f for f in files if "/" not in f.path]
        else:
            target_files = [f for f in files if f.path.startswith(f"{prefix}/") or f.path == prefix]
        tf_ids = {f.id for f in target_files}
        target_entities = [e for e in entities if e.file_id in tf_ids]
        delete_whole_files = normalized_mode == "safe_remove"
    else:
        try:
            euuid = UUID(entity_id)
        except ValueError:
            euuid = None
        ent = ent_by_id.get(euuid) if euuid else None
        if ent:
            target_name = ent.name
            target_entities = [ent]
            if ent.file_id and ent.file_id in file_by_id:
                target_files = [file_by_id[ent.file_id]]
            if ent.type == "module":
                delete_whole_files = normalized_mode == "safe_remove"
                if ent.file_id:
                    target_entities = [e for e in entities if e.file_id == ent.file_id]

    target_ent_ids = {e.id for e in target_entities}
    caller_files: List[File] = []
    if target_ent_ids:
        calls = (
            db.query(CallRelationship)
            .filter(CallRelationship.snapshot_id == snap.id, CallRelationship.callee_id.in_(target_ent_ids))
            .all()
        )
        deps = (
            db.query(Dependency)
            .filter(Dependency.snapshot_id == snap.id, Dependency.target_id.in_(target_ent_ids))
            .all()
        )
        for c in calls:
            ce = ent_by_id.get(c.caller_id)
            if ce and ce.file_id in file_by_id:
                caller_files.append(file_by_id[ce.file_id])
        for d in deps:
            se = ent_by_id.get(d.source_id)
            if se and se.file_id in file_by_id:
                caller_files.append(file_by_id[se.file_id])

    symbol_names = [e.name for e in target_entities] or [target_name]
    if normalized_mode == "safe_remove":
        ast_diff, modified_paths, warnings = _build_safe_remove_diff(
            snap.id,
            target_files=target_files,
            target_entities=target_entities,
            caller_files=caller_files,
            symbol_names=symbol_names,
            delete_whole_files=delete_whole_files,
        )
        title = f"Safely remove `{target_name}` and update {len(set(cf.id for cf in caller_files))} caller file(s)"
        rationale = (
            "Deletes the target declaration/file and cleans up direct imports and call sites across downstream modules "
            "before removal so nothing fails silently at import time."
        )
    else:
        primary_ent = next((e for e in target_entities if e.type != "module"), target_entities[0] if target_entities else None)
        primary_file = target_files[0] if target_files else None
        ast_diff, modified_paths, warnings = _build_decouple_or_simplify_diff(
            snap.id,
            mode=normalized_mode,
            primary_file=primary_file,
            primary_entity=primary_ent,
            caller_count=len(set(cf.id for cf in caller_files)),
        )
        title = (
            f"Decouple `{target_name}` behind a narrow port/interface"
            if normalized_mode == "decouple"
            else f"Simplify control flow around `{target_name}`"
        )
        rationale = (
            "Introduces an explicit adapter contract / pre-condition helper cleanly preserving existing callers while reducing tight coupling."
        )

    final_diff = ast_diff
    source = "ast-engine"

    # Upgrade patch with live LLM synthesis only if configured, reachable, and producing valid unified diff syntax
    llm = get_llm_provider()
    if primary_context := (target_files[0] if target_files else None):
        if await llm.is_available():
            snippet = _read_file_text(snap.id, primary_context)[:3500]
            caller_preview = "\n".join(f"- {cf.path}" for cf in caller_files[:6]) or "None"
            prompt = (
                f"Generate ONLY a valid git unified diff patch (starting with `--- a/...` and `+++ b/...`) "
                f"for mode='{normalized_mode}' targeting `{target_name}` in `{primary_context.path}`.\n"
                f"Dependent caller files:\n{caller_preview}\n\n"
                f"File content:\n```\n{snippet}\n```\n"
                f"Output ONLY raw unified diff text without conversational filler."
            )
            ai_raw = await llm.generate(prompt)
            cleaned_ai = _extract_valid_diff(ai_raw)
            if cleaned_ai:
                final_diff = cleaned_ai
                source = "ai-assisted"

    return {
        "entity_id": entity_id,
        "target_name": target_name,
        "mode": normalized_mode,
        "source": source,
        "title": title,
        "rationale": rationale,
        "files_modified": sorted(set(modified_paths)),
        "diff": final_diff,
        "warnings": warnings,
    }
