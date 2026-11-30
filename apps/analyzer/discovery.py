import ast
import re
from typing import Any, Dict, List, Optional

HTTP_METHOD_DECORATORS = {
    "get": "GET",
    "post": "POST",
    "put": "PUT",
    "patch": "PATCH",
    "delete": "DELETE",
    "options": "OPTIONS",
    "head": "HEAD",
    "websocket": "WS",
    "route": "GET",
}

ORM_BASE_NAMES = {"Base", "DeclarativeBase", "Model", "SQLModel", "Document"}

_EXPRESS_ROUTE_RE = re.compile(
    r"\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*['\"`]([^'\"`]+)['\"`]",
    re.MULTILINE,
)
_NEXT_ROUTE_EXPORT_RE = re.compile(
    r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b"
)
_JAVA_MAPPING_RE = re.compile(
    r"@(GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping|RequestMapping)\s*"
    r"(?:\(\s*(?:(?:value|path)\s*=\s*)?['\"]([^'\"]+)['\"])?",
    re.MULTILINE,
)
_JAVA_ENTITY_RE = re.compile(
    r"@Entity\b(?:\s*@Table\s*\(\s*name\s*=\s*['\"]([^'\"]+)['\"]\s*\))?"
    r"[\s\S]{0,160}?\bclass\s+([A-Za-z_][A-Za-z0-9_]*)",
    re.MULTILINE,
)


def _str_constant(node: Optional[ast.AST]) -> Optional[str]:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def _combine_route(prefix: str, path: str) -> str:
    if not prefix:
        return path or "/"
    if not path:
        return prefix
    return f"{prefix.rstrip('/')}/{path.lstrip('/')}"


def _extract_python(content: str) -> Dict[str, List[Dict[str, Any]]]:
    endpoints: List[Dict[str, Any]] = []
    db_entities: List[Dict[str, Any]] = []

    try:
        tree = ast.parse(content)
    except SyntaxError:
        return {"endpoints": endpoints, "db_entities": db_entities}

    router_prefixes: Dict[str, str] = {}
    for stmt in tree.body:
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Call):
            func = stmt.value.func
            func_name = func.id if isinstance(func, ast.Name) else (func.attr if isinstance(func, ast.Attribute) else "")
            if func_name in ("APIRouter", "Blueprint"):
                prefix = ""
                for kw in stmt.value.keywords:
                    if kw.arg == "prefix":
                        prefix = _str_constant(kw.value) or ""
                if not prefix and func_name == "Blueprint":
                    for kw in stmt.value.keywords:
                        if kw.arg == "url_prefix":
                            prefix = _str_constant(kw.value) or ""
                for target in stmt.targets:
                    if isinstance(target, ast.Name) and prefix:
                        router_prefixes[target.id] = prefix

    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            base_names = {
                b.id if isinstance(b, ast.Name) else (b.attr if isinstance(b, ast.Attribute) else "")
                for b in node.bases
            }
            tablename: Optional[str] = None
            for body_item in node.body:
                if isinstance(body_item, ast.Assign):
                    for target in body_item.targets:
                        if isinstance(target, ast.Name) and target.id == "__tablename__":
                            tablename = _str_constant(body_item.value)
            if tablename or (base_names & ORM_BASE_NAMES):
                db_entities.append({
                    "name": tablename or node.name,
                    "type": "Model",
                    "target_name": node.name,
                    "start_line": node.lineno,
                })

        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                if not isinstance(dec, ast.Call) or not isinstance(dec.func, ast.Attribute):
                    continue
                attr = dec.func.attr.lower()
                if attr not in HTTP_METHOD_DECORATORS:
                    continue
                receiver = dec.func.value.id if isinstance(dec.func.value, ast.Name) else ""
                route_arg = _str_constant(dec.args[0]) if dec.args else None
                if route_arg is None:
                    for kw in dec.keywords:
                        if kw.arg == "path":
                            route_arg = _str_constant(kw.value)
                            break
                if route_arg is None:
                    route_arg = "/"
                route = _combine_route(router_prefixes.get(receiver, ""), route_arg)

                methods: List[str] = []
                if attr == "route":
                    for kw in dec.keywords:
                        if kw.arg == "methods" and isinstance(kw.value, (ast.List, ast.Tuple)):
                            methods = [
                                m.upper()
                                for elt in kw.value.elts
                                if (m := _str_constant(elt))
                            ]
                if not methods:
                    methods = [HTTP_METHOD_DECORATORS[attr]]

                framework = "flask" if attr == "route" else "fastapi"
                for method in methods:
                    endpoints.append({
                        "method": method,
                        "route": route,
                        "framework": framework,
                        "confidence": 0.95,
                        "target_name": node.name,
                        "start_line": node.lineno,
                    })

    return {"endpoints": endpoints, "db_entities": db_entities}


def _extract_js_ts(content: str, rel_path: str) -> Dict[str, List[Dict[str, Any]]]:
    endpoints: List[Dict[str, Any]] = []
    for match in _EXPRESS_ROUTE_RE.finditer(content):
        method, route = match.group(1).upper(), match.group(2)
        line = content.count("\n", 0, match.start()) + 1
        endpoints.append({
            "method": method,
            "route": route,
            "framework": "express",
            "confidence": 0.9,
            "target_name": None,
            "start_line": line,
        })

    norm = rel_path.replace("\\", "/")
    if "/api/" in f"/{norm}" and norm.endswith(("route.ts", "route.tsx", "route.js", "route.jsx")):
        api_idx = norm.find("api/")
        route_path = "/" + norm[api_idx:].rsplit("/", 1)[0]
        route_path = re.sub(r"\[([^\]]+)\]", r"{\1}", route_path)
        for match in _NEXT_ROUTE_EXPORT_RE.finditer(content):
            method = match.group(1).upper()
            line = content.count("\n", 0, match.start()) + 1
            endpoints.append({
                "method": method,
                "route": route_path,
                "framework": "nextjs",
                "confidence": 0.95,
                "target_name": method,
                "start_line": line,
            })

    return {"endpoints": endpoints, "db_entities": []}


def _extract_java(content: str) -> Dict[str, List[Dict[str, Any]]]:
    endpoints: List[Dict[str, Any]] = []
    db_entities: List[Dict[str, Any]] = []
    spring_map = {
        "GetMapping": "GET",
        "PostMapping": "POST",
        "PutMapping": "PUT",
        "DeleteMapping": "DELETE",
        "PatchMapping": "PATCH",
        "RequestMapping": "GET",
    }
    for match in _JAVA_MAPPING_RE.finditer(content):
        ann, route = match.group(1), match.group(2) or "/"
        line = content.count("\n", 0, match.start()) + 1
        endpoints.append({
            "method": spring_map.get(ann, "GET"),
            "route": route,
            "framework": "spring",
            "confidence": 0.9,
            "target_name": None,
            "start_line": line,
        })
    for match in _JAVA_ENTITY_RE.finditer(content):
        table_name, cls_name = match.group(1), match.group(2)
        line = content.count("\n", 0, match.start()) + 1
        db_entities.append({
            "name": table_name or cls_name,
            "type": "Model",
            "target_name": cls_name,
            "start_line": line,
        })
    return {"endpoints": endpoints, "db_entities": db_entities}


def discover_endpoints_and_models(
    content: str,
    rel_path: str,
    language: Optional[str],
) -> Dict[str, List[Dict[str, Any]]]:
    """Extract API route handlers and database/ORM model entities from source code."""
    if language == "python":
        return _extract_python(content)
    if language in ("javascript", "typescript"):
        return _extract_js_ts(content, rel_path)
    if language == "java":
        return _extract_java(content)
    return {"endpoints": [], "db_entities": []}
