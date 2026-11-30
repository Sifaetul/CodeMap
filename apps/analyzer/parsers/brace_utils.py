import re
from typing import List, Dict, Any, Set

CALL_PATTERN = re.compile(r'''(?:(?P<obj>[\w$]+)\.)?(?P<call>[\w$]+)\s*\(''', re.MULTILINE)


def find_closing_brace_line(content: str, open_brace_idx: int, start_line: int) -> int:
    """Find the 1-based line number of the matching closing brace, respecting strings."""
    depth = 0
    in_string = None
    i = open_brace_idx
    n = len(content)

    while i < n:
        char = content[i]
        if in_string:
            if char == "\\":
                i += 2
                continue
            if char == in_string:
                in_string = None
        else:
            if char in ("'", '"', "`"):
                in_string = char
            elif char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
                if depth == 0:
                    return content[:i].count("\n") + 1
        i += 1

    return start_line + content[open_brace_idx:].count("\n")


def extract_calls_in_entities(
    lines: List[str],
    entities: List[Dict[str, Any]],
    reserved_calls: Set[str],
) -> List[Dict[str, Any]]:
    """Extract outgoing function/method calls scoped to each parsed entity's line span."""
    calls: List[Dict[str, Any]] = []
    for ent in entities:
        ent_start = ent["start_line"]
        ent_end = ent["end_line"]
        ent_text = "\n".join(lines[ent_start - 1 : ent_end])

        for call_match in CALL_PATTERN.finditer(ent_text):
            callee = call_match.group("call")
            if callee not in reserved_calls and callee != ent["name"]:
                rel_line = ent_text[:call_match.start()].count("\n")
                calls.append({
                    "caller": ent["name"],
                    "callee": callee,
                    "line": ent_start + rel_line,
                })
    return calls
