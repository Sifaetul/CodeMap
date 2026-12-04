import re
from typing import List, Dict, Any, Optional
from apps.analyzer.parsers.brace_utils import find_closing_brace_line, extract_calls_in_entities
from apps.analyzer.parsers.ts_engine import node_text, parse_ts_tree


class JavaParser:
    """AST parser for Java source files using Tree-sitter with regex/brace fallback."""

    IMPORT_PATTERN = re.compile(r'''^\s*import\s+(?:static\s+)?(?P<pkg>[\w.*]+)\s*;''', re.MULTILINE)
    CLASS_PATTERN = re.compile(
        r'''^\s*(?:public|private|protected|abstract|final|\s)*(?:class|interface|enum)\s+(?P<name>[A-Za-z_]\w*)(?:<[^>]+>)?(?:\s+extends\s+(?P<extends>[A-Za-z_]\w*))?[^{]*\{''',
        re.MULTILINE,
    )
    METHOD_PATTERN = re.compile(
        r'''^\s*(?:public|private|protected|static|final|synchronized|abstract|override|\s)+[\w<>\[\], ?]+\s+(?P<name>[A-Za-z_]\w*)\s*\([^)]*\)\s*(?:throws\s+[\w, ]+)?\{''',
        re.MULTILINE,
    )

    RESERVED_CALLS = {
        "if", "for", "while", "switch", "catch", "return", "new", "throw",
        "super", "this", "synchronized", "assert",
    }

    def parse(self, file_content: str, file_path: str) -> Dict[str, Any]:
        parsed = parse_ts_tree("java", file_content)
        if parsed is not None:
            root, src_bytes = parsed
            return self._parse_tree_sitter(root, src_bytes)
        return self._parse_regex(file_content, file_path)

    def _parse_tree_sitter(self, root: Any, src_bytes: bytes) -> Dict[str, Any]:
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        calls: List[Dict[str, Any]] = []

        def _extract_superclass(cls_node: Any) -> Optional[str]:
            sup = cls_node.child_by_field_name("superclass") or next(
                (c for c in cls_node.children if c.type == "superclass"), None
            )
            if not sup:
                return None
            for ch in sup.children:
                if ch.type in ("type_identifier", "scoped_type_identifier"):
                    return node_text(ch, src_bytes).split("<")[0].strip()
            return None

        def _walk(node: Any, class_stack: List[str], cur_method: Optional[str]) -> None:
            nt = node.type

            if nt == "import_declaration":
                raw = node_text(node, src_bytes)
                cleaned = raw.replace("import", "").replace("static", "").replace(";", "").strip()
                if cleaned:
                    imports.append({"name": cleaned, "module": cleaned, "line": node.start_point[0] + 1})
                return

            if nt in ("class_declaration", "interface_declaration", "enum_declaration"):
                name_nd = node.child_by_field_name("name")
                cls_name = node_text(name_nd, src_bytes) if name_nd else "AnonymousClass"
                parent_scope = ".".join(class_stack) if class_stack else None
                qual = f"{parent_scope}.{cls_name}" if parent_scope else cls_name
                entities.append({
                    "name": cls_name,
                    "type": "class",
                    "scope": parent_scope,
                    "qualified_name": qual,
                    "start_line": node.start_point[0] + 1,
                    "end_line": node.end_point[0] + 1,
                    "extends": _extract_superclass(node),
                })
                next_cls = class_stack + [cls_name]
                for ch in node.children:
                    _walk(ch, next_cls, None)
                return

            if nt == "method_declaration":
                name_nd = node.child_by_field_name("name")
                m_name = node_text(name_nd, src_bytes) if name_nd else "method"
                parent_scope = ".".join(class_stack) if class_stack else None
                qual = f"{parent_scope}.{m_name}" if parent_scope else m_name
                entities.append({
                    "name": m_name,
                    "type": "function",
                    "scope": parent_scope,
                    "qualified_name": qual,
                    "start_line": node.start_point[0] + 1,
                    "end_line": node.end_point[0] + 1,
                })
                for ch in node.children:
                    _walk(ch, class_stack, m_name)
                return

            if nt == "method_invocation" and cur_method:
                name_nd = node.child_by_field_name("name")
                callee = node_text(name_nd, src_bytes) if name_nd else ""
                if callee and callee not in self.RESERVED_CALLS:
                    parent_scope = ".".join(class_stack) if class_stack else None
                    qual = f"{parent_scope}.{cur_method}" if parent_scope else cur_method
                    calls.append({
                        "caller": cur_method,
                        "caller_scope": parent_scope,
                        "caller_qualified": qual,
                        "callee": callee,
                        "line": node.start_point[0] + 1,
                    })

            for ch in node.children:
                _walk(ch, class_stack, cur_method)

        _walk(root, [], None)
        entities.sort(key=lambda x: x["start_line"])
        return {"entities": entities, "imports": imports, "calls": calls}

    def _parse_regex(self, file_content: str, file_path: str) -> Dict[str, Any]:
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        lines = file_content.splitlines()

        for match in self.IMPORT_PATTERN.finditer(file_content):
            pkg = match.group("pkg")
            line_no = file_content[:match.start()].count("\n") + 1
            imports.append({"name": pkg, "module": pkg, "line": line_no})

        for match in self.CLASS_PATTERN.finditer(file_content):
            start_line = file_content[:match.start()].count("\n") + 1
            end_line = find_closing_brace_line(file_content, match.end() - 1, start_line)
            entities.append({
                "name": match.group("name"),
                "type": "class",
                "start_line": start_line,
                "end_line": end_line,
                "extends": match.group("extends"),
            })

        for match in self.METHOD_PATTERN.finditer(file_content):
            name = match.group("name")
            if name in self.RESERVED_CALLS:
                continue
            start_line = file_content[:match.start()].count("\n") + 1
            end_line = find_closing_brace_line(file_content, match.end() - 1, start_line)
            entities.append({
                "name": name,
                "type": "function",
                "start_line": start_line,
                "end_line": end_line,
            })

        entities.sort(key=lambda x: x["start_line"])
        calls = extract_calls_in_entities(lines, entities, self.RESERVED_CALLS)
        return {"entities": entities, "imports": imports, "calls": calls}
