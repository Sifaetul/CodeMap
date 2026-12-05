"""Branch / Pull Request Architecture Diff Analyzer & GitHub PR Markdown Bot."""
import os
import tempfile
from typing import Any, Dict, List, Optional, Set, Tuple

from apps.analyzer.discovery import discover_endpoints_and_models
from apps.analyzer.parsers import detect_language, get_parser_for_path
from apps.analyzer.scanner import RepositoryScanner
from packages.shared.graph_algorithms import compute_cyclomatic_complexity
from packages.shared.utils.git import GitError, clone_repository, validate_git_ref


def _scan_branch_workspace(workspace_dir: str) -> Dict[str, Any]:
    scanner = RepositoryScanner(workspace_dir)
    files_by_ext = scanner.scan()

    files: Set[str] = set()
    file_hashes: Dict[str, int] = {}
    entities: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
    endpoints: Dict[Tuple[str, str], Dict[str, str]] = {}
    call_targets_used: Dict[str, Set[str]] = {}
    max_cc = 1

    for _ext, rel_paths in files_by_ext.items():
        for rel in rel_paths:
            norm = rel.replace("\\", "/")
            files.add(norm)
            abs_p = os.path.join(workspace_dir, rel)
            if not os.path.isfile(abs_p):
                continue
            try:
                if os.path.getsize(abs_p) > 512 * 1024:
                    continue
                with open(abs_p, "r", encoding="utf-8", errors="replace") as fp:
                    content = fp.read()
            except OSError:
                continue

            file_hashes[norm] = hash(content)
            lang = detect_language(norm)
            parser = get_parser_for_path(norm)
            if parser:
                try:
                    parsed = parser.parse(content, norm)
                except Exception:
                    parsed = {"entities": [], "calls": [], "imports": []}

                for ent in parsed.get("entities", []):
                    key = (norm, str(ent.get("type", "function")), str(ent.get("name", "")))
                    entities[key] = {
                        "path": norm,
                        "type": key[1],
                        "name": key[2],
                        "start_line": ent.get("start_line"),
                        "end_line": ent.get("end_line"),
                    }
                for call in parsed.get("calls", []):
                    cname = (call.get("callee_name") or call.get("callee") or "").split(".")[-1]
                    if cname:
                        call_targets_used.setdefault(cname, set()).add(norm)

            cc = compute_cyclomatic_complexity(content)
            if cc > max_cc:
                max_cc = cc

            disc = discover_endpoints_and_models(content, norm, lang)
            for ep in disc.get("endpoints", []):
                ekey = (str(ep.get("method", "GET")).upper(), str(ep.get("route", "/")))
                endpoints[ekey] = {"method": ekey[0], "route": ekey[1], "file_path": norm}

    return {
        "files": files,
        "file_hashes": file_hashes,
        "entities": entities,
        "endpoints": endpoints,
        "call_targets_used": call_targets_used,
        "max_complexity": max_cc,
    }


def _format_pr_markdown(report: Dict[str, Any]) -> str:
    d = report["deltas"]
    risk = report["risk_level"]
    badge = "🔴 HIGH IMPACT" if risk == "HIGH" else "🟡 MEDIUM IMPACT" if risk == "MEDIUM" else "🟢 LOW RISK"
    lines = [
        f"## CodeAtlas Architecture Diff: `{report['base_ref']}` -> `{report['head_ref']}`",
        "",
        f"**Architectural Impact:** {badge}",
        "",
        "| Metric | Base (`{}`) | Head (`{}`) | Delta |".format(report["base_ref"], report["head_ref"]),
        "|---|---:|---:|---:|",
        f"| Files | {report['base_counts']['files']} | {report['head_counts']['files']} | {d['files']:+d} |",
        f"| Entities (Classes/Functions) | {report['base_counts']['entities']} | {report['head_counts']['entities']} | {d['entities']:+d} |",
        f"| API Routes | {report['base_counts']['endpoints']} | {report['head_counts']['endpoints']} | {d['endpoints']:+d} |",
        f"| Max File Cyclomatic Complexity | {report['base_counts']['max_complexity']} | {report['head_counts']['max_complexity']} | {d['max_complexity']:+d} |",
    ]
    if report["added_api_routes"]:
        lines.extend(["", "### Added API Endpoints"])
        for ep in report["added_api_routes"][:15]:
            lines.append(f"- `{ep['method']} {ep['route']}` in `{ep['file_path']}`")
    if report["removed_api_routes"]:
        lines.extend(["", "### Removed API Endpoints"])
        for ep in report["removed_api_routes"][:15]:
            lines.append(f"- `{ep['method']} {ep['route']}` (was `{ep['file_path']}`)")
    if report["potential_breaking_removals"]:
        lines.extend(["", "### Potential Breaking Removals"])
        for br in report["potential_breaking_removals"][:15]:
            lines.append(
                f"- `{br['name']}` ({br['type']}, removed from `{br['removed_from']}`) still referenced in: {', '.join(f'`{f}`' for f in br['still_referenced_in'][:4])}"
            )
    if report["added_files"]:
        lines.extend(["", f"### Added Files ({len(report['added_files'])})"])
        for fp in report["added_files"][:10]:
            lines.append(f"- `+ {fp}`")
    if report["removed_files"]:
        lines.extend(["", f"### Removed Files ({len(report['removed_files'])})"])
        for fp in report["removed_files"][:10]:
            lines.append(f"- `- {fp}`")
    lines.extend(["", "_Generated by CodeAtlas Architecture Diff Engine_"])
    return "\n".join(lines)


def compare_branch_architecture(
    repo_url: str,
    base_ref: str,
    head_ref: str,
    github_token: Optional[str] = None,
    allow_local_repo: bool = False,
) -> Dict[str, Any]:
    """Clone base and head branches cleanly into temp workspaces and compute architecture deltas."""
    clean_base = base_ref.strip()
    clean_head = head_ref.strip()
    if not validate_git_ref(clean_base) or not validate_git_ref(clean_head):
        raise GitError("Invalid base or head Git branch/ref name.")

    with tempfile.TemporaryDirectory(prefix="ca_diff_base_") as base_dir, tempfile.TemporaryDirectory(
        prefix="ca_diff_head_"
    ) as head_dir:
        clone_repository(
            repo_url,
            base_dir,
            github_token=github_token,
            branch=clean_base,
            allow_local_repo=allow_local_repo,
        )
        clone_repository(
            repo_url,
            head_dir,
            github_token=github_token,
            branch=clean_head,
            allow_local_repo=allow_local_repo,
        )

        base_scan = _scan_branch_workspace(base_dir)
        head_scan = _scan_branch_workspace(head_dir)

    added_files = sorted(head_scan["files"] - base_scan["files"])
    removed_files = sorted(base_scan["files"] - head_scan["files"])
    modified_files = sorted(
        f
        for f in (base_scan["files"] & head_scan["files"])
        if base_scan["file_hashes"].get(f) != head_scan["file_hashes"].get(f)
    )

    added_ent_keys = set(head_scan["entities"].keys()) - set(base_scan["entities"].keys())
    removed_ent_keys = set(base_scan["entities"].keys()) - set(head_scan["entities"].keys())
    added_entities = [head_scan["entities"][k] for k in sorted(added_ent_keys)]
    removed_entities = [base_scan["entities"][k] for k in sorted(removed_ent_keys)]

    added_ep_keys = set(head_scan["endpoints"].keys()) - set(base_scan["endpoints"].keys())
    removed_ep_keys = set(base_scan["endpoints"].keys()) - set(head_scan["endpoints"].keys())
    added_api_routes = [head_scan["endpoints"][k] for k in sorted(added_ep_keys)]
    removed_api_routes = [base_scan["endpoints"][k] for k in sorted(removed_ep_keys)]

    # Check if removed entities are still referenced in surviving/new files in head_ref
    potential_breaking_removals: List[Dict[str, Any]] = []
    seen_br: Set[Tuple[str, str]] = set()
    for ent in removed_entities:
        short = ent["name"].split(".")[-1]
        if not short or (short, ent["path"]) in seen_br:
            continue
        still_refs = sorted(
            f for f in head_scan["call_targets_used"].get(short, set()) if f != ent["path"]
        )
        if still_refs:
            seen_br.add((short, ent["path"]))
            potential_breaking_removals.append({
                "name": ent["name"],
                "type": ent["type"],
                "removed_from": ent["path"],
                "still_referenced_in": still_refs,
            })

    if potential_breaking_removals or removed_api_routes:
        risk_level = "HIGH"
    elif added_api_routes or len(added_files) + len(removed_files) >= 3:
        risk_level = "MEDIUM"
    else:
        risk_level = "LOW"

    base_counts = {
        "files": len(base_scan["files"]),
        "entities": len(base_scan["entities"]),
        "endpoints": len(base_scan["endpoints"]),
        "max_complexity": base_scan["max_complexity"],
    }
    head_counts = {
        "files": len(head_scan["files"]),
        "entities": len(head_scan["entities"]),
        "endpoints": len(head_scan["endpoints"]),
        "max_complexity": head_scan["max_complexity"],
    }
    deltas = {
        "files": head_counts["files"] - base_counts["files"],
        "entities": head_counts["entities"] - base_counts["entities"],
        "endpoints": head_counts["endpoints"] - base_counts["endpoints"],
        "max_complexity": head_counts["max_complexity"] - base_counts["max_complexity"],
    }

    report: Dict[str, Any] = {
        "repo_url": repo_url,
        "base_ref": clean_base,
        "head_ref": clean_head,
        "risk_level": risk_level,
        "base_counts": base_counts,
        "head_counts": head_counts,
        "deltas": deltas,
        "added_files": added_files[:40],
        "removed_files": removed_files[:40],
        "modified_files": modified_files[:40],
        "added_entities": added_entities[:60],
        "removed_entities": removed_entities[:60],
        "added_api_routes": added_api_routes,
        "removed_api_routes": removed_api_routes,
        "potential_breaking_removals": potential_breaking_removals,
    }
    report["pr_markdown_comment"] = _format_pr_markdown(report)
    return report
