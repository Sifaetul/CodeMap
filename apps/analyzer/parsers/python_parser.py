import ast
from typing import Any, Dict, List, Optional


def _extract_calls_in_body(func_node: ast.AST) -> List[Dict[str, Any]]:
    """Collect calls inside func_node without crossing into nested def/class bodies."""
    found: List[Dict[str, Any]] = []
    queue = list(ast.iter_child_nodes(func_node))
    while queue:
        child = queue.pop(0)
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        if isinstance(child, ast.Call):
            callee_name = None
            is_self_call = False
            if isinstance(child.func, ast.Name):
                callee_name = child.func.id
            elif isinstance(child.func, ast.Attribute):
                callee_name = child.func.attr
                is_self_call = (
                    isinstance(child.func.value, ast.Name)
                    and child.func.value.id in ("self", "cls")
                )
            if callee_name:
                found.append({
                    "callee": callee_name,
                    "is_self_call": is_self_call,
                    "line": child.lineno,
                })
        queue.extend(ast.iter_child_nodes(child))
    return found


class PythonParser:
    def parse(self, file_content: str, file_path: str) -> Dict[str, Any]:
        """Parses Python source code and extracts classes, functions, imports, and calls."""
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        calls: List[Dict[str, Any]] = []

        def _visit(node: ast.AST, class_stack: List[str]) -> None:
            for child in ast.iter_child_nodes(node):
                if isinstance(child, ast.ClassDef):
                    parent_scope: Optional[str] = ".".join(class_stack) if class_stack else None
                    qual_name = f"{parent_scope}.{child.name}" if parent_scope else child.name
                    entities.append({
                        "name": child.name,
                        "type": "class",
                        "scope": parent_scope,
                        "qualified_name": qual_name,
                        "docstring": ast.get_docstring(child),
                        "start_line": child.lineno,
                        "end_line": getattr(child, "end_lineno", child.lineno),
                    })
                    _visit(child, class_stack + [child.name])
                elif isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    scope: Optional[str] = ".".join(class_stack) if class_stack else None
                    qual_name = f"{scope}.{child.name}" if scope else child.name
                    entities.append({
                        "name": child.name,
                        "type": "function",
                        "is_async": isinstance(child, ast.AsyncFunctionDef),
                        "scope": scope,
                        "qualified_name": qual_name,
                        "docstring": ast.get_docstring(child),
                        "start_line": child.lineno,
                        "end_line": getattr(child, "end_lineno", child.lineno),
                    })
                    for call_info in _extract_calls_in_body(child):
                        calls.append({
                            "caller": child.name,
                            "caller_scope": scope,
                            "caller_qualified": qual_name,
                            **call_info,
                        })
                    _visit(child, class_stack)
                else:
                    _visit(child, class_stack)

        try:
            tree = ast.parse(file_content, filename=file_path)

            for node in ast.iter_child_nodes(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        imports.append({"name": alias.name, "line": node.lineno})
                elif isinstance(node, ast.ImportFrom):
                    module = node.module or ""
                    for alias in node.names:
                        full_name = f"{module}.{alias.name}" if module else alias.name
                        imports.append({"name": full_name, "line": node.lineno})

            _visit(tree, [])

        except SyntaxError:
            pass
        except Exception as e:
            print(f"Error parsing {file_path}: {e}")

        return {
            "entities": entities,
            "imports": imports,
            "calls": calls,
        }
