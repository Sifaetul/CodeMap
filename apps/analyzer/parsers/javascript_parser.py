import os
import re
from typing import List, Dict, Any, Optional, Tuple
from apps.analyzer.parsers.brace_utils import find_closing_brace_line, extract_calls_in_entities
from apps.analyzer.parsers.ts_engine import node_text, parse_ts_tree


class JavaScriptParser:
    """
    Polyglot parser for JavaScript, TypeScript, JSX, and TSX.
    Uses real Tree-sitter ASTs when available (including React JSX tags, multi-line TS
    signatures, generics, and comment/string exclusion), with regex/brace fallback.
    """

    IMPORT_ESM_PATTERN = re.compile(
        r'''import\s+(?:(?P<default>[\w$]+)\s*,?\s*)?(?:\{\s*(?P<named>[^}]+)\s*\}|\*\s+as\s+(?P<namespace>[\w$]+))?\s*(?:from\s*)?['"](?P<source>[^'"]+)['"]''',
        re.MULTILINE
    )
    IMPORT_REQUIRE_PATTERN = re.compile(
        r'''(?:const|let|var)\s+(?:\{(?P<named>[^}]+)\}|(?P<ident>[\w$]+))\s*=\s*require\s*\(\s*['"](?P<source>[^'"]+)['"]\s*\)''',
        re.MULTILINE
    )
    CLASS_PATTERN = re.compile(
        r'''(?:export\s+(?:default\s+)?)?class\s+(?P<name>[\w$]+)(?:\s+extends\s+(?P<extends>[\w$]+))?(?:\s+implements\s+[^{]+)?\s*\{''',
        re.MULTILINE
    )
    FUNC_DECL_PATTERN = re.compile(
        r'''(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*(?P<name>[\w$]+)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{''',
        re.MULTILINE
    )
    FUNC_VAR_PATTERN = re.compile(
        r'''(?:export\s+)?(?:const|let|var)\s+(?P<name>[\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::\s*[^=]+)?=>\s*\{?''',
        re.MULTILINE
    )

    RESERVED_CALLS = {
        "if", "for", "while", "switch", "catch", "return", "typeof", "require",
        "import", "function", "constructor", "super",
    }

    @staticmethod
    def _grammar_for_path(file_path: str) -> str:
        ext = os.path.splitext((file_path or "").lower())[1]
        if ext in (".tsx", ".jsx"):
            return "tsx"
        if ext in (".ts", ".mts", ".cts"):
            return "ts"
        return "js"

    def parse(self, file_content: str, file_path: str) -> Dict[str, Any]:
        kind = self._grammar_for_path(file_path)
        parsed = parse_ts_tree(kind, file_content)
        if parsed is not None:
            root, src_bytes = parsed
            return self._parse_tree_sitter(root, src_bytes)
        return self._parse_regex(file_content, file_path)

    def _parse_tree_sitter(self, root: Any, src_bytes: bytes) -> Dict[str, Any]:
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        calls: List[Dict[str, Any]] = []

        def _extract_string_value(node: Any) -> str:
            for ch in node.children:
                if ch.type == "string_fragment":
                    return node_text(ch, src_bytes)
            return node_text(node, src_bytes).strip("'\"")

        def _extract_import(node: Any) -> None:
            line_no = node.start_point[0] + 1
            src_node = node.child_by_field_name("source")
            if not src_node:
                src_node = next((c for c in node.children if c.type == "string"), None)
            if not src_node:
                return
            source = _extract_string_value(src_node)
            clause = next((c for c in node.children if c.type == "import_clause"), None)
            if not clause:
                imports.append({"name": source, "module": source, "line": line_no})
                return

            added = False
            for ch in clause.children:
                if ch.type == "identifier":
                    imports.append({"name": f"{source}.{node_text(ch, src_bytes)}", "module": source, "line": line_no})
                    added = True
                elif ch.type == "namespace_import":
                    ident = next((sub for sub in ch.children if sub.type == "identifier"), None)
                    if ident:
                        imports.append({"name": f"{source}.{node_text(ident, src_bytes)}", "module": source, "line": line_no})
                        added = True
                elif ch.type == "named_imports":
                    for spec in ch.children:
                        if spec.type == "import_specifier":
                            alias = spec.child_by_field_name("alias")
                            name_nd = spec.child_by_field_name("name") or next(
                                (s for s in spec.children if s.type == "identifier"), None
                            )
                            picked = alias or name_nd
                            if picked:
                                imports.append({"name": f"{source}.{node_text(picked, src_bytes)}", "module": source, "line": line_no})
                                added = True
            if not added:
                imports.append({"name": source, "module": source, "line": line_no})

        def _extract_extends(cls_node: Any) -> Optional[str]:
            for ch in cls_node.children:
                if ch.type == "class_heritage":
                    for sub in ch.children:
                        if sub.type == "extends_clause":
                            val = sub.child_by_field_name("value")
                            if val:
                                return node_text(val, src_bytes).split("<")[0].strip()
                            for leaf in sub.children:
                                if leaf.type in ("identifier", "type_identifier"):
                                    return node_text(leaf, src_bytes)
                        elif sub.type in ("identifier", "type_identifier"):
                            return node_text(sub, src_bytes)
            return None

        def _record_call(callee: str, line_no: int, scope_stack: List[Tuple[str, str]]) -> None:
            if not callee or callee in self.RESERVED_CALLS:
                return
            if not scope_stack:
                return
            caller_name, caller_qual = scope_stack[-1]
            caller_scope = caller_qual.rsplit(".", 1)[0] if "." in caller_qual else None
            calls.append({
                "caller": caller_name,
                "caller_scope": caller_scope,
                "caller_qualified": caller_qual,
                "callee": callee,
                "line": line_no,
            })

        def _extract_require(call_node: Any) -> None:
            fn_nd = call_node.child_by_field_name("function")
            args_nd = call_node.child_by_field_name("arguments")
            if not fn_nd or not args_nd or node_text(fn_nd, src_bytes) != "require":
                return
            str_arg = next((c for c in args_nd.children if c.type == "string"), None)
            if not str_arg:
                return
            source = _extract_string_value(str_arg)
            line_no = call_node.start_point[0] + 1
            imports.append({"name": source, "module": source, "line": line_no})

        def _walk(node: Any, class_stack: List[str], scope_stack: List[Tuple[str, str]]) -> None:
            ntype = node.type

            if ntype == "import_statement":
                _extract_import(node)
                return

            if ntype in ("class_declaration", "abstract_class_declaration"):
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
                    "extends": _extract_extends(node),
                })
                next_cls = class_stack + [cls_name]
                next_scope = scope_stack + [(cls_name, qual)]
                for ch in node.children:
                    _walk(ch, next_cls, next_scope)
                return

            if ntype in ("function_declaration", "generator_function_declaration"):
                name_nd = node.child_by_field_name("name")
                fn_name = node_text(name_nd, src_bytes) if name_nd else "anonymous"
                parent_scope = ".".join(class_stack) if class_stack else None
                qual = f"{parent_scope}.{fn_name}" if parent_scope else fn_name
                is_async = any(c.type == "async" for c in node.children)
                entities.append({
                    "name": fn_name,
                    "type": "function",
                    "scope": parent_scope,
                    "qualified_name": qual,
                    "is_async": is_async,
                    "start_line": node.start_point[0] + 1,
                    "end_line": node.end_point[0] + 1,
                })
                next_scope = scope_stack + [(fn_name, qual)]
                for ch in node.children:
                    _walk(ch, class_stack, next_scope)
                return

            if ntype == "method_definition":
                name_nd = node.child_by_field_name("name")
                m_name = node_text(name_nd, src_bytes) if name_nd else "method"
                if m_name == "constructor":
                    # Constructor initialization calls belong to the class itself
                    for ch in node.children:
                        _walk(ch, class_stack, scope_stack)
                    return
                parent_scope = ".".join(class_stack) if class_stack else None
                qual = f"{parent_scope}.{m_name}" if parent_scope else m_name
                is_async = any(c.type == "async" for c in node.children)
                entities.append({
                    "name": m_name,
                    "type": "function",
                    "scope": parent_scope,
                    "qualified_name": qual,
                    "is_async": is_async,
                    "start_line": node.start_point[0] + 1,
                    "end_line": node.end_point[0] + 1,
                })
                next_scope = scope_stack + [(m_name, qual)]
                for ch in node.children:
                    _walk(ch, class_stack, next_scope)
                return

            if ntype == "variable_declarator":
                name_nd = node.child_by_field_name("name")
                val_nd = node.child_by_field_name("value")
                # Unwrap TypeScript/React wrappers like React.memo(() => ...)
                inner_fn = val_nd
                if inner_fn and inner_fn.type == "call_expression":
                    args = inner_fn.child_by_field_name("arguments")
                    if args:
                        cand = next((c for c in args.children if c.type in ("arrow_function", "function_expression", "function")), None)
                        if cand:
                            inner_fn = cand
                if name_nd and inner_fn and inner_fn.type in ("arrow_function", "function_expression", "function"):
                    fn_name = node_text(name_nd, src_bytes)
                    parent_scope = ".".join(class_stack) if class_stack else None
                    qual = f"{parent_scope}.{fn_name}" if parent_scope else fn_name
                    is_async = any(c.type == "async" for c in inner_fn.children)
                    entities.append({
                        "name": fn_name,
                        "type": "function",
                        "scope": parent_scope,
                        "qualified_name": qual,
                        "is_async": is_async,
                        "start_line": node.start_point[0] + 1,
                        "end_line": node.end_point[0] + 1,
                    })
                    next_scope = scope_stack + [(fn_name, qual)]
                    for ch in node.children:
                        _walk(ch, class_stack, next_scope)
                    return

            if ntype == "call_expression":
                _extract_require(node)
                fn_nd = node.child_by_field_name("function")
                if fn_nd:
                    if fn_nd.type == "identifier":
                        _record_call(node_text(fn_nd, src_bytes), node.start_point[0] + 1, scope_stack)
                    elif fn_nd.type == "member_expression":
                        prop_nd = fn_nd.child_by_field_name("property")
                        if prop_nd:
                            _record_call(node_text(prop_nd, src_bytes), node.start_point[0] + 1, scope_stack)

            elif ntype in ("jsx_opening_element", "jsx_self_closing_element"):
                tag_nd = node.child_by_field_name("name")
                if tag_nd:
                    tag_text = node_text(tag_nd, src_bytes).split(".")[-1]
                    if tag_text and tag_text[0].isupper():
                        _record_call(tag_text, node.start_point[0] + 1, scope_stack)

            for ch in node.children:
                _walk(ch, class_stack, scope_stack)

        _walk(root, [], [])
        entities.sort(key=lambda x: x["start_line"])
        return {"entities": entities, "imports": imports, "calls": calls}

    def _parse_regex(self, file_content: str, file_path: str) -> Dict[str, Any]:
        entities: List[Dict[str, Any]] = []
        imports: List[Dict[str, Any]] = []
        lines = file_content.splitlines()

        for match in self.IMPORT_ESM_PATTERN.finditer(file_content):
            source = match.group("source")
            line_no = file_content[:match.start()].count("\n") + 1
            named = match.group("named")
            if named:
                for item in named.split(","):
                    clean = item.strip().split(" as ")[-1].strip()
                    if clean:
                        imports.append({"name": f"{source}.{clean}", "module": source, "line": line_no})
            default = match.group("default")
            if default:
                imports.append({"name": f"{source}.{default}", "module": source, "line": line_no})
            namespace = match.group("namespace")
            if namespace:
                imports.append({"name": f"{source}.{namespace}", "module": source, "line": line_no})
            if not named and not default and not namespace:
                imports.append({"name": source, "module": source, "line": line_no})

        for match in self.IMPORT_REQUIRE_PATTERN.finditer(file_content):
            source = match.group("source")
            line_no = file_content[:match.start()].count("\n") + 1
            ident = match.group("ident")
            if ident:
                imports.append({"name": f"{source}.{ident}", "module": source, "line": line_no})
            named = match.group("named")
            if named:
                for item in named.split(","):
                    clean = item.strip().split(" as ")[-1].strip()
                    if clean:
                        imports.append({"name": f"{source}.{clean}", "module": source, "line": line_no})

        for match in self.CLASS_PATTERN.finditer(file_content):
            class_name = match.group("name")
            start_line = file_content[:match.start()].count("\n") + 1
            end_line = find_closing_brace_line(file_content, match.end() - 1, start_line)
            entities.append({
                "name": class_name,
                "type": "class",
                "start_line": start_line,
                "end_line": end_line,
                "extends": match.group("extends"),
            })

        for match in self.FUNC_DECL_PATTERN.finditer(file_content):
            func_name = match.group("name") or "anonymous"
            start_line = file_content[:match.start()].count("\n") + 1
            end_line = find_closing_brace_line(file_content, match.end() - 1, start_line)
            entities.append({
                "name": func_name,
                "type": "function",
                "start_line": start_line,
                "end_line": end_line,
            })

        for match in self.FUNC_VAR_PATTERN.finditer(file_content):
            func_name = match.group("name")
            start_line = file_content[:match.start()].count("\n") + 1
            if "{" in file_content[match.start():match.end() + 2]:
                brace_pos = file_content.find("{", match.start())
                end_line = find_closing_brace_line(file_content, brace_pos, start_line)
            else:
                end_line = start_line
            entities.append({
                "name": func_name,
                "type": "function",
                "start_line": start_line,
                "end_line": end_line,
            })

        entities.sort(key=lambda x: x["start_line"])
        calls = extract_calls_in_entities(lines, entities, self.RESERVED_CALLS)
        return {"entities": entities, "imports": imports, "calls": calls}
