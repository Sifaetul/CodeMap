"""Static security and auth exposure audit engine over analyzed repository files and endpoints."""
import re
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy.orm import Session

from packages.shared.models import (
    ApiEndpoint,
    CallRelationship,
    CodeEntity,
    Project,
    Repository,
    RepositorySnapshot,
)
from packages.shared.models.code_entity import File

SEVERITY_RANK = {"critical": 3, "high": 2, "medium": 1}

_SECRET_ASSIGN_RE = re.compile(
    r"""(?i)\b([A-Z0-9_]*(?:SECRET|API_KEY|ACCESS_TOKEN|PRIVATE_KEY|AUTH_TOKEN|DB_PASSWORD|JWT_SECRET)[A-Z0-9_]*)\s*[:=]\s*(['"])([^'"\r\n]{8,})\2"""
)
_PRIVATE_KEY_RE = re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")
_AWS_KEY_RE = re.compile(r"\bAKIA[0-9A-Z]{16}\b")
_SQL_FSTRING_RE = re.compile(
    r"""(?is)(?:^|[\s(=])f(['"])[^\r\n]*?\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\r\n]*?\{[^}]+\}[^\r\n]*?\1|(?:execute|executemany|raw|query)\s*\(\s*f(['"])[^\r\n]*?\{[^}]+\}[^\r\n]*?\2"""
)
_SQL_CONCAT_RE = re.compile(
    r"""(?i)(?:execute|executemany|query)\s*\(\s*(['"])[^\r\n]*?\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\r\n]*?\1\s*[+%]"""
)
_DANGEROUS_EXEC_RE = re.compile(
    r"\b(?:eval|exec)\s*\(|subprocess\.[a-zA-Z_]+\([^)]*shell\s*=\s*True|os\.system\s*\(|pickle\.loads\s*\(|dangerouslySetInnerHTML|\.innerHTML\s*="
)
_TLS_VERIFY_FALSE_RE = re.compile(r"\bverify\s*=\s*False\b")
_DEBUG_TRUE_RE = re.compile(r"^\s*DEBUG\s*=\s*True\b", re.MULTILINE)
_CORS_WILDCARD_RE = re.compile(r"""allow_origins\s*=\s*\[\s*['"]\*['"]\s*\]""")

_AUTH_MARKERS = (
    "get_current_user",
    "require_auth",
    "authenticate",
    "verify_token",
    "verify_jwt",
    "auth_required",
    "login_required",
    "jwt",
    "bearer",
    "oauth",
    "permission",
    "authorize",
)
_AUTH_EXEMPT_ROUTES = ("/login", "/register", "/signup", "/signin", "/refresh", "/token", "/health", "/ready")
_PLACEHOLDER_VALUES = {"changeme", "example", "placeholder", "your_secret_here", "test_secret", "replace_me"}


def _mask_secret(raw: str) -> str:
    if len(raw) <= 6:
        return "****"
    return f"{raw[:3]}****{raw[-2:]}"


def _upgrade_severity(current: Optional[str], incoming: str) -> str:
    if not current or SEVERITY_RANK.get(incoming, 0) > SEVERITY_RANK.get(current, 0):
        return incoming
    return current


def _find_enclosing_entity(entities: List[CodeEntity], line_no: int) -> Optional[CodeEntity]:
    matches = [
        e for e in entities
        if e.type != "module" and e.start_line and e.end_line and e.start_line <= line_no <= e.end_line
    ]
    if not matches:
        return None
    matches.sort(key=lambda e: (e.end_line - e.start_line, e.start_line))
    return matches[0]


def run_security_audit(db: Session, project: Project) -> Dict[str, Any]:
    """Scan non-test snapshot files and endpoints for security exposures and misconfigurations."""
    snapshot = (
        db.query(RepositorySnapshot)
        .join(Repository)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )
    if not snapshot:
        return {
            "score": 100,
            "grade": "A",
            "counts": {"critical": 0, "high": 0, "medium": 0, "total": 0},
            "findings": [],
            "node_security": {},
        }

    files = db.query(File).filter(File.snapshot_id == snapshot.id).all()
    entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snapshot.id).all()
    endpoints = db.query(ApiEndpoint).filter(ApiEndpoint.snapshot_id == snapshot.id).all()
    calls = db.query(CallRelationship).filter(
        CallRelationship.snapshot_id == snapshot.id,
        CallRelationship.caller_id.isnot(None),
        CallRelationship.callee_id.isnot(None),
    ).all()

    file_by_id = {f.id: f for f in files}
    ent_by_id = {e.id: e for e in entities}
    ents_by_file: Dict[Any, List[CodeEntity]] = {}
    for e in entities:
        ents_by_file.setdefault(e.file_id, []).append(e)

    callees_of: Dict[Any, List[str]] = {}
    for c in calls:
        tgt = ent_by_id.get(c.callee_id)
        if tgt:
            callees_of.setdefault(c.caller_id, []).append(tgt.name.lower())

    findings: List[Dict[str, Any]] = []
    seen_keys = set()

    def _add_finding(
        rule_id: str,
        severity: str,
        category: str,
        title: str,
        description: str,
        recommendation: str,
        file_obj: Optional[File],
        entity_obj: Optional[CodeEntity],
        line_no: int,
        snippet: str,
    ):
        node_id = str(entity_obj.id) if entity_obj else (f"file-{file_obj.id}" if file_obj else "project-root")
        dedup = (rule_id, node_id, line_no)
        if dedup in seen_keys:
            return
        seen_keys.add(dedup)
        findings.append({
            "id": f"sec-{len(findings) + 1}",
            "rule_id": rule_id,
            "severity": severity,
            "category": category,
            "title": title,
            "description": description,
            "recommendation": recommendation,
            "node_id": node_id,
            "node_name": entity_obj.name if entity_obj else (file_obj.path.split("/")[-1] if file_obj else ""),
            "file_id": f"file-{file_obj.id}" if file_obj else None,
            "file_path": file_obj.path if file_obj else "",
            "line_number": line_no,
            "snippet": snippet[:160],
        })

    # 1. File content source rules (skipping tests and generated lock/bundle files)
    for f in files:
        if f.is_test or f.is_generated or not f.content:
            continue
        content = f.content
        file_ents = ents_by_file.get(f.id, [])
        lines = content.splitlines()

        def _line_snippet(ln: int) -> str:
            if 1 <= ln <= len(lines):
                return lines[ln - 1].strip()
            return ""

        for m in _PRIVATE_KEY_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "HARDCODED_PRIVATE_KEY",
                "critical",
                "Secrets",
                "Private key block embedded in source file",
                f"Found embedded private key header in `{f.path}` line {ln}.",
                "Move cryptographic private keys out of source code into a secrets manager or runtime env file.",
                f, ent, ln, "-----BEGIN **** PRIVATE KEY-----",
            )

        for m in _AWS_KEY_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            ent = _find_enclosing_entity(file_ents, ln)
            masked = _mask_secret(m.group(0))
            _add_finding(
                "HARDCODED_CLOUD_KEY",
                "critical",
                "Secrets",
                "Cloud access key detected in code",
                f"Potential AWS access key (`{masked}`) committed inside `{f.path}` line {ln}.",
                "Revoke the exposed credential immediately and load keys via IAM roles or environment variables.",
                f, ent, ln, masked,
            )

        for m in _SECRET_ASSIGN_RE.finditer(content):
            var_name, _, val = m.group(1), m.group(2), m.group(3)
            low_val = val.strip().lower()
            if low_val in _PLACEHOLDER_VALUES or low_val.startswith(("env:", "$", "${", "<")):
                continue
            ln = content[:m.start()].count("\n") + 1
            line_txt = _line_snippet(ln)
            if "getenv" in line_txt or "environ" in line_txt or "fallback" in line_txt.lower():
                continue
            ent = _find_enclosing_entity(file_ents, ln)
            masked = _mask_secret(val)
            _add_finding(
                "HARDCODED_SECRET",
                "critical",
                "Secrets",
                f"Hardcoded `{var_name}` credential",
                f"`{var_name}` appears assigned to a literal secret (`{masked}`) in `{f.path}` line {ln}.",
                "Read sensitive credentials from `os.getenv` / KMS instead of committing literals to git.",
                f, ent, ln, f"{var_name} = '{masked}'",
            )

        for m in _SQL_FSTRING_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "SQL_INJECTION_RISK",
                "critical",
                "Injection",
                "Dynamic SQL string interpolation",
                f"SQL statement uses interpolated variables at line {ln} of `{f.path}`.",
                "Use parameterized bound queries (`:param` / `%s` bindings) or ORM query builders.",
                f, ent, ln, _line_snippet(ln),
            )

        for m in _SQL_CONCAT_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "SQL_INJECTION_RISK",
                "critical",
                "Injection",
                "Concatenated SQL query string",
                f"SQL query appears concatenated in execution call at line {ln} of `{f.path}`.",
                "Replace string concatenation with prepared/parameterized SQL statements.",
                f, ent, ln, _line_snippet(ln),
            )

        for m in _DANGEROUS_EXEC_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            snippet = _line_snippet(ln)
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "UNSAFE_EXECUTION",
                "high",
                "Code Execution / XSS",
                "Unsafe code evaluation or shell execution sink",
                f"Detected dynamic execution/XSS sink (`{m.group(0).strip()}`) in `{f.path}` line {ln}.",
                "Avoid `eval`/`exec`/`shell=True`/raw HTML injection; use safe parsers or explicit argument lists.",
                f, ent, ln, snippet,
            )

        for m in _TLS_VERIFY_FALSE_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "TLS_VERIFY_DISABLED",
                "high",
                "Transport Security",
                "TLS certificate verification disabled (`verify=False`)",
                f"Outbound HTTP request disables certificate validation in `{f.path}` line {ln}.",
                "Keep TLS verification enabled and configure a trusted CA bundle when needed.",
                f, ent, ln, _line_snippet(ln),
            )

        for m in _DEBUG_TRUE_RE.finditer(content):
            ln = content[:m.start()].count("\n") + 1
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "DEBUG_ENABLED",
                "medium",
                "Misconfiguration",
                "Hardcoded `DEBUG = True` flag",
                f"`DEBUG = True` enabled directly in `{f.path}` line {ln}.",
                "Drive `DEBUG` from environment configuration (`ENV != production`) and default to `False`.",
                f, ent, ln, _line_snippet(ln),
            )

        if _CORS_WILDCARD_RE.search(content) and "allow_credentials=True" in content:
            m = _CORS_WILDCARD_RE.search(content)
            ln = content[:m.start()].count("\n") + 1 if m else 1
            ent = _find_enclosing_entity(file_ents, ln)
            _add_finding(
                "PERMISSIVE_CORS",
                "medium",
                "Access Control",
                "Wildcard CORS combined with `allow_credentials=True`",
                f"Permissive wildcard CORS policy paired with credentials in `{f.path}` line {ln}.",
                "Restrict `allow_origins` to explicit trusted domains when credentials are allowed.",
                f, ent, ln, _line_snippet(ln),
            )

    # 2. Unprotected mutation endpoint check
    for ep in endpoints:
        method = (ep.method or "").upper()
        route = (ep.route or "").strip()
        if method not in ("POST", "PUT", "PATCH", "DELETE"):
            continue
        low_route = route.lower()
        if any(ex in low_route for ex in _AUTH_EXEMPT_ROUTES):
            continue
        ent = ent_by_id.get(ep.entity_id)
        f_obj = file_by_id.get(ent.file_id) if ent else None
        handler_text = ""
        if f_obj and f_obj.content and ent and ent.start_line:
            lines = f_obj.content.splitlines()
            start_idx = max(0, ent.start_line - 3)
            end_idx = min(len(lines), (ent.end_line or ent.start_line + 12))
            handler_text = "\n".join(lines[start_idx:end_idx]).lower()

        callee_names = " ".join(callees_of.get(ep.entity_id, [])) if ent else ""
        combined_sig = f"{handler_text} {callee_names}"
        has_auth = any(marker in combined_sig for marker in _AUTH_MARKERS)
        if not has_auth:
            ln = ent.start_line if ent and ent.start_line else 1
            _add_finding(
                "UNPROTECTED_MUTATION_ROUTE",
                "high",
                "Auth Exposure",
                f"Unprotected mutation route `{method} {route}`",
                f"`{method} {route}` modifies or processes state without a visible auth dependency (`Depends(...)` / token verification).",
                "Attach explicit authentication & authorization middleware (`Depends(require_auth)` / role check).",
                f_obj, ent, ln, f"{method} {route}",
            )

    findings.sort(key=lambda item: (-SEVERITY_RANK.get(item["severity"], 0), item["file_path"], item["line_number"]))

    # Roll up worst severity per entity, file, and parent folder for map rendering
    node_security: Dict[str, Dict[str, Any]] = {}

    def _mark_node(nid: str, sev: str):
        if not nid:
            return
        cur = node_security.get(nid)
        if cur:
            cur["severity"] = _upgrade_severity(cur["severity"], sev)
            cur["count"] += 1
        else:
            node_security[nid] = {"severity": sev, "count": 1}

    for fnd in findings:
        sev = fnd["severity"]
        _mark_node(fnd["node_id"], sev)
        if fnd["file_id"] and fnd["file_id"] != fnd["node_id"]:
            _mark_node(fnd["file_id"], sev)
        fp = fnd["file_path"]
        if "/" in fp:
            parts = fp.split("/")[:-1]
            cur_folder = ""
            for p in parts:
                cur_folder = f"{cur_folder}/{p}" if cur_folder else p
                _mark_node(f"folder-{cur_folder}", sev)

    crit = sum(1 for f in findings if f["severity"] == "critical")
    high = sum(1 for f in findings if f["severity"] == "high")
    med = sum(1 for f in findings if f["severity"] == "medium")
    penalty = crit * 22 + high * 12 + med * 5
    score = max(15, min(100, 100 - penalty)) if findings else 100
    grade = "A" if score >= 90 else "B" if score >= 75 else "C" if score >= 55 else "D" if score >= 35 else "F"

    return {
        "score": score,
        "grade": grade,
        "counts": {"critical": crit, "high": high, "medium": med, "total": len(findings)},
        "findings": findings,
        "node_security": node_security,
    }
