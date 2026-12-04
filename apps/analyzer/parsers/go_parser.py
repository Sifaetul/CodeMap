import re
from typing import List, Dict, Any, Optional
from apps.analyzer.parsers.brace_utils import find_closing_brace_line, extract_calls_in_entities
from apps.analyzer.parsers.ts_engine import node_text, parse_ts_tree


class GoParser:
    """AST parser for Go source files using Tree-sitter with regex/brace fallback."""

    SINGLE_IMPORT_PATTERN = re.compile(r'''^\s*import\s+(?:[\w_.]+\s+)?["']([^"']+)["']''', re.MULTILINE)
    BLOCK_IMPORT_PATTERN = re.compile(r'''import\s*\((?P<body>[^)]*)\)''', re.DOTALL)
    QUOTED_PKG_PATTERN = re.compile(r'''["']([^"']+)["']''')
    TYPE_DEF_PATTERN = re.compile(r'''^\s*type\s+(?P<name>[A-Za-z_]\w*)\s+(?:struct|interface)\s*\{''', re.MULTILINE)
    FUNC_PATTERN = re.compile(
        r'''^\s*func\s+(?:\([^)]+\)\s*)?(?P<name>[A-Za-z_]\w*)\s*\([^)]*\)[^{]*\{''',
        re.MULTILINE,
    )

    RESERVED_CALLS = {
        "if", "for", "switch", "select", "return", "func", "go", "defer",
        "make", "new", "len", "cap", "append", "copy", "delete", "panic", "recover",
    }

    def parse(self, file_content: str, file_path: str) -> Dict[str, Any]:
        parsed = parse_ts_tree("go", file_content)
        if parsed is not None:
            root, src_bytes = parsed
            return self._parse_tree_sitter(root, src_bytes)
        return self._parse_regex(file_content, file_path)

    def _parse_tree_sitter(self, root: Any, src_bytes: bytes) -> Dict[str, Any]:
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        calls: List[Dict[str, Any]] = []

        def _extract_receiver_type(method_node: Any) -> Optional[str]:
            rec_nd = method_node.child_by_field_name("receiver")
            if not rec_nd:
                return None
            stack = list(rec_nd.children)
            while stack:
                cur = stack.pop(0)
                if cur.type == "type_identifier":
                    return node_text(cur, src_bytes)
                stack.extend(cur.children)
            return None

        def _walk(node: Any, cur_fn: Optional[str], cur_scope: Optional[str]) -> None:
            nt = node.type

            if nt == "import_spec":
                path_nd = node.child_by_field_name("path") or next(
                    (c for c in node.children if c.type in ("interpreted_string_literal", "raw_string_literal")),
                    None,
                )
                if path_nd:
                    pkg = node_text(path_nd, src_bytes).strip('"`')
                    imports.append({"name": pkg.replace("/", "."), "module": pkg, "line": node.start_point[0] + 1})
                return

            if nt == "type_spec":
                name_nd = node.child_by_field_name("name")
                type_nd = node.child_by_field_name("type")
                if name_nd and type_nd and type_nd.type in ("struct_type", "interface_type"):
                    entities.append({
                        "name": node_text(name_nd, src_bytes),
                        "type": "class",
                        "start_line": node.start_point[0] + 1,
                        "end_line": node.end_point[0] + 1,
                    })
                return

            if nt == "function_declaration":
                name_nd = node.child_by_field_name("name")
                fn_name = node_text(name_nd, src_bytes) if name_nd else "func"
                entities.append({
                    "name": fn_name,
                    "type": "function",
                    "start_line": node.start_point[0] + 1,
                    "end_line": node.end_point[0] + 1,
                })
                for ch in node.children:
                    _walk(ch, fn_name, None)
                return

            if nt == "method_declaration":
                name_nd = node.child_by_field_name("name")
                m_name = node_text(name_nd, src_bytes) if name_nd else "method"
                rec_type = _extract_receiver_type(node)
                qual = f"{rec_type}.{m_name}" if rec_type else m_name
                entities.append({
                    "name": m_name,
                    "type": "function",
                    "scope": rec_type,
                    "qualified_name": qual,
                    "start_line": node.start_point[0] + 1,
                    "end_line": node.end_point[0] + 1,
                })
                for ch in node.children:
                    _walk(ch, m_name, rec_type)
                return

            if nt == "call_expression" and cur_fn:
                fn_nd = node.child_by_field_name("function")
                callee = ""
                if fn_nd:
                    if fn_nd.type == "identifier":
                        callee = node_text(fn_nd, src_bytes)
                    elif fn_nd.type == "selector_expression":
                        field_nd = fn_nd.child_by_field_name("field")
                        if field_nd:
                            callee = node_text(field_nd, src_bytes)
                if callee and callee not in self.RESERVED_CALLS:
                    qual = f"{cur_scope}.{cur_fn}" if cur_scope else cur_fn
                    calls.append({
                        "caller": cur_fn,
                        "caller_scope": cur_scope,
                        "caller_qualified": qual,
                        "callee": callee,
                        "line": node.start_point[0] + 1,
                    })

            for ch in node.children:
                _walk(ch, cur_fn, cur_scope)

        _walk(root, None, None)
        entities.sort(key=lambda x: x["start_line"])
        return {"entities": entities, "imports": imports, "calls": calls}

    def _parse_regex(self, file_content: str, file_path: str) -> Dict[str, Any]:
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        lines = file_content.splitlines()

        for match in self.SINGLE_IMPORT_PATTERN.finditer(file_content):
            pkg = match.group(1)
            line_no = file_content[:match.start()].count("\n") + 1
            imports.append({"name": pkg.replace("/", "."), "module": pkg, "line": line_no})

        for block_match in self.BLOCK_IMPORT_PATTERN.finditer(file_content):
            body = block_match.group("body")
            block_start_line = file_content[:block_match.start()].count("\n") + 1
            for pkg_match in self.QUOTED_PKG_PATTERN.finditer(body):
                pkg = pkg_match.group(1)
                rel_line = body[:pkg_match.start()].count("\n")
                imports.append({"name": pkg.replace("/", "."), "module": pkg, "line": block_start_line + rel_line})

        for match in self.TYPE_DEF_PATTERN.finditer(file_content):
            start_line = file_content[:match.start()].count("\n") + 1
            end_line = find_closing_brace_line(file_content, match.end() - 1, start_line)
            entities.append({
                "name": match.group("name"),
                "type": "class",
                "start_line": start_line,
                "end_line": end_line,
            })

        for match in self.FUNC_PATTERN.finditer(file_content):
            start_line = file_content[:match.start()].count("\n") + 1
            end_line = find_closing_brace_line(file_content, match.end() - 1, start_line)
            entities.append({
                "name": match.group("name"),
                "type": "function",
                "start_line": start_line,
                "end_line": end_line,
            })

        entities.sort(key=lambda x: x["start_line"])
        calls = extract_calls_in_entities(lines, entities, self.RESERVED_CALLS)
        return {"entities": entities, "imports": imports, "calls": calls}
