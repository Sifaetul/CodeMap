import re
from typing import List, Dict, Any
from apps.analyzer.parsers.brace_utils import find_closing_brace_line, extract_calls_in_entities


class JavaParser:
    """Parser for Java source files extracting imports, classes/interfaces, methods, and calls."""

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
