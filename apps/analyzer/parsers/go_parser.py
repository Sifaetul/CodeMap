import re
from typing import List, Dict, Any
from apps.analyzer.parsers.brace_utils import find_closing_brace_line, extract_calls_in_entities


class GoParser:
    """AST-like parser for Go source files extracting imports, structs/interfaces, functions, and calls."""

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
