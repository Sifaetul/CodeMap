"""Static AST and structural source-code analyzer for grounded AI responses."""

import ast
import re
from typing import Any, Dict, List, Optional
from packages.shared.graph_algorithms import compute_cyclomatic_complexity


_JS_IMPORT_RE = re.compile(
    r"^\s*import\s+(.+?)\s+from\s+['\"]([^'\"]+)['\"]",
    re.MULTILINE,
)
_JS_DECL_RE = re.compile(
    r"^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(function|class|interface|type|const)\s+([A-Za-z0-9_]+)",
    re.MULTILINE,
)
_JS_HOOK_RE = re.compile(r"\b(useState|useEffect|useMemo|useCallback|useRef|fetch)\s*\(")
_CALL_RE = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]{1,40})\s*\(")
_CONTROL_KW_RE = re.compile(r"\b(if|else\s+if|elif|for|while|switch|try|catch|except|throw|raise|await)\b")
_RETURN_RE = re.compile(r"^\s*return\s+(.{1,90})", re.MULTILINE)
_PY_KEYWORDS = {"if", "elif", "while", "for", "print", "len", "str", "int", "float", "bool", "dict", "list", "set", "tuple", "range", "enumerate", "isinstance", "hasattr", "getattr", "super"}
_JS_KEYWORDS = {"if", "for", "while", "switch", "catch", "return", "typeof", "await", "console", "Promise", "Array", "Object", "Math", "JSON", "Number", "String", "Boolean", "Set", "Map", "Error"}


def _safe_unparse(node: Optional[ast.AST]) -> str:
    if node is None:
        return ""
    try:
        return ast.unparse(node)
    except Exception:
        return ""


def _extract_python_ast(source: str, target_name: str = "") -> Dict[str, Any]:
    """Extract structural facts from Python source using stdlib ast."""
    result: Dict[str, Any] = {
        "signature": "",
        "docstring": "",
        "params": [],
        "imports": [],
        "symbols": [],
        "control_flow": [],
        "calls_in_code": [],
        "returns": [],
    }
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return result

    imports: List[str] = []
    symbols: List[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or "."
            names = ", ".join(a.name for a in node.names[:4])
            imports.append(f"{mod} ({names})")

    top_nodes = tree.body if isinstance(tree, ast.Module) else []
    target_node: Optional[ast.AST] = None
    for stmt in top_nodes:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            kind = "async def" if isinstance(stmt, ast.AsyncFunctionDef) else "def"
            symbols.append(f"{kind} {stmt.name} (L{stmt.lineno}-{getattr(stmt, 'end_lineno', stmt.lineno)})")
            if not target_node or stmt.name == target_name:
                target_node = stmt
        elif isinstance(stmt, ast.ClassDef):
            symbols.append(f"class {stmt.name} (L{stmt.lineno}-{getattr(stmt, 'end_lineno', stmt.lineno)})")
            if not target_node or stmt.name == target_name:
                target_node = stmt

    if isinstance(tree, ast.Module):
        mod_doc = ast.get_docstring(tree)
        if mod_doc and not target_node:
            result["docstring"] = mod_doc.strip().splitlines()[0][:240]

    inspect_node = target_node or tree
    if isinstance(inspect_node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        prefix = "async def " if isinstance(inspect_node, ast.AsyncFunctionDef) else "def "
        args_desc: List[str] = []
        for a in inspect_node.args.args:
            ann = _safe_unparse(a.annotation)
            args_desc.append(f"{a.arg}: {ann}" if ann else a.arg)
            if a.arg not in ("self", "cls"):
                result["params"].append(args_desc[-1])
        ret = _safe_unparse(inspect_node.returns)
        sig = f"{prefix}{inspect_node.name}({', '.join(args_desc)})"
        if ret:
            sig += f" -> {ret}"
        result["signature"] = sig
        doc = ast.get_docstring(inspect_node)
        if doc:
            result["docstring"] = " ".join(doc.strip().splitlines()[:3])[:260]
    elif isinstance(inspect_node, ast.ClassDef):
        bases = ", ".join(_safe_unparse(b) for b in inspect_node.bases)
        result["signature"] = f"class {inspect_node.name}({bases})" if bases else f"class {inspect_node.name}"
        doc = ast.get_docstring(inspect_node)
        if doc:
            result["docstring"] = " ".join(doc.strip().splitlines()[:3])[:260]
        methods = [
            f"{m.name}()" for m in inspect_node.body
            if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))
        ]
        if methods:
            symbols = methods + symbols

    flow_tags: List[str] = []
    calls: List[str] = []
    returns: List[str] = []
    has_loop = has_branch = has_try = has_raise = has_await = False

    for n in ast.walk(inspect_node):
        if isinstance(n, (ast.For, ast.AsyncFor, ast.While)):
            has_loop = True
        elif isinstance(n, ast.If):
            has_branch = True
        elif isinstance(n, ast.Try):
            has_try = True
        elif isinstance(n, ast.Raise):
            has_raise = True
            exc = _safe_unparse(n.exc)
            if exc:
                flow_tags.append(f"raises `{exc[:60]}`")
        elif isinstance(n, ast.Await):
            has_await = True
        elif isinstance(n, ast.Return) and n.value is not None:
            ret_str = _safe_unparse(n.value).strip()
            if ret_str and len(returns) < 4:
                returns.append(ret_str[:90])
        elif isinstance(n, ast.Call):
            fn_name = _safe_unparse(n.func)
            if fn_name:
                short = fn_name.split("(")[0].strip()
                leaf = short.split(".")[-1]
                if leaf not in _PY_KEYWORDS and short not in calls:
                    calls.append(short[:60])

    if has_await:
        flow_tags.insert(0, "async/await execution")
    if has_branch:
        flow_tags.append("conditional branching (`if/elif`)")
    if has_loop:
        flow_tags.append("iteration loop (`for/while`)")
    if has_try:
        flow_tags.append("exception handling (`try/except`)")
    if has_raise and not any(t.startswith("raises") for t in flow_tags):
        flow_tags.append("explicit exception raising")

    result["imports"] = list(dict.fromkeys(imports))[:12]
    result["symbols"] = list(dict.fromkeys(symbols))[:15]
    result["control_flow"] = list(dict.fromkeys(flow_tags))[:6]
    result["calls_in_code"] = calls[:15]
    result["returns"] = list(dict.fromkeys(returns))[:4]
    return result


def _extract_generic_code(source: str, target_name: str = "") -> Dict[str, Any]:
    """Structural summary extractor for TypeScript, JavaScript, Go, Java, CSS, etc."""
    lines = source.splitlines()
    first_sig = ""
    for line in lines[:12]:
        stripped = line.strip()
        if stripped and not stripped.startswith(("//", "/*", "*", "#")):
            first_sig = stripped[:140]
            break

    imports = [f"{m[1]} ({m[0].strip()[:40]})" for m in _JS_IMPORT_RE.findall(source)]
    symbols = [f"{kind} {name}" for kind, name in _JS_DECL_RE.findall(source)]
    hooks = list(dict.fromkeys(_JS_HOOK_RE.findall(source)))

    kws = list(dict.fromkeys(_CONTROL_KW_RE.findall(source)))
    flow_tags: List[str] = []
    if hooks:
        flow_tags.append(f"React/async primitives ({', '.join(hooks[:6])})")
    if any(k in kws for k in ("if", "else if", "switch")):
        flow_tags.append("conditional UI/state branching")
    if any(k in kws for k in ("for", "while")):
        flow_tags.append("loop/collection iteration")
    if any(k in kws for k in ("try", "catch", "throw")):
        flow_tags.append("error handling (`try/catch`)")
    if "await" in kws:
        flow_tags.append("asynchronous (`await`) calls")

    raw_calls = _CALL_RE.findall(source)
    calls = [c for c in dict.fromkeys(raw_calls) if c not in _JS_KEYWORDS and c != target_name][:15]
    returns = [r.strip().rstrip(";{")[:90] for r in _RETURN_RE.findall(source)[:4]]

    return {
        "signature": first_sig,
        "docstring": "",
        "params": [],
        "imports": list(dict.fromkeys(imports))[:12],
        "symbols": list(dict.fromkeys(symbols))[:15],
        "control_flow": flow_tags[:6],
        "calls_in_code": calls,
        "returns": returns,
    }


def analyze_source_details(
    source: Optional[str],
    language: Optional[str] = None,
    name: str = "",
) -> Dict[str, Any]:
    """Analyze source snippet/file into structured explanation facts."""
    text = (source or "").strip()
    if not text:
        return {
            "signature": "",
            "docstring": "",
            "params": [],
            "imports": [],
            "symbols": [],
            "control_flow": [],
            "calls_in_code": [],
            "returns": [],
            "line_count": 0,
            "complexity": 1,
        }

    lang = (language or "").lower()
    is_python = "py" in lang or bool(re.search(r"^\s*(?:async\s+)?def\s+\w+\(", text, re.MULTILINE))
    parsed = _extract_python_ast(text, name) if is_python else _extract_generic_code(text, name)
    parsed["line_count"] = len(text.splitlines())
    parsed["complexity"] = compute_cyclomatic_complexity(text)
    return parsed


def format_numbered_excerpt(
    source: str,
    start_line: int = 1,
    max_lines: int = 90,
    target_line: Optional[int] = None,
) -> str:
    """Format code lines with L{num} prefixes; focus window around target_line when requested."""
    if not source:
        return ""
    lines = source.splitlines()
    total = len(lines)
    base_start = max(1, start_line or 1)
    idx_start = 0

    if target_line is not None and base_start <= target_line < base_start + total:
        rel = target_line - base_start
        half = max_lines // 2
        idx_start = max(0, rel - half)
        idx_end = min(total, idx_start + max_lines)
        if idx_end - idx_start < max_lines:
            idx_start = max(0, idx_end - max_lines)
    else:
        idx_end = min(total, max_lines)

    slice_lines = lines[idx_start:idx_end]
    rendered = [f"{base_start + idx_start + i:>4} | {ln}" for i, ln in enumerate(slice_lines)]
    if idx_start > 0:
        rendered.insert(0, f"     | ... ({idx_start} lines above omitted)")
    if idx_end < total:
        rendered.append(f"     | ... ({total - idx_end} more lines)")
    return "\n".join(rendered)
