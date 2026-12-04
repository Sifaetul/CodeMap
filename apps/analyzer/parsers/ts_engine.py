"""Lazy Tree-sitter parser loader with safe fallback when binary grammars are absent."""
from typing import Any, Dict, Optional, Tuple

_PARSERS: Dict[str, Any] = {}

try:
    import tree_sitter as _ts
    import tree_sitter_go as _ts_go
    import tree_sitter_java as _ts_java
    import tree_sitter_javascript as _ts_js
    import tree_sitter_typescript as _ts_ts

    _LANG_FACTORIES = {
        "js": _ts_js.language,
        "ts": _ts_ts.language_typescript,
        "tsx": _ts_ts.language_tsx,
        "go": _ts_go.language,
        "java": _ts_java.language,
    }
    TREE_SITTER_AVAILABLE = True
except Exception:
    _ts = None
    _LANG_FACTORIES = {}
    TREE_SITTER_AVAILABLE = False


def get_ts_parser(kind: str):
    """Return a cached tree_sitter.Parser for 'js' | 'ts' | 'tsx' | 'go' | 'java', or None."""
    if not TREE_SITTER_AVAILABLE or kind not in _LANG_FACTORIES:
        return None
    parser = _PARSERS.get(kind)
    if parser is None:
        lang = _ts.Language(_LANG_FACTORIES[kind]())
        parser = _ts.Parser(lang)
        _PARSERS[kind] = parser
    return parser


def parse_ts_tree(kind: str, content: str) -> Optional[Tuple[Any, bytes]]:
    """Parse source text with Tree-sitter, returning (root_node, utf8_bytes) or None."""
    parser = get_ts_parser(kind)
    if not parser:
        return None
    src_bytes = content.encode("utf-8", errors="replace")
    tree = parser.parse(src_bytes)
    return tree.root_node, src_bytes


def node_text(node: Any, src_bytes: bytes) -> str:
    return src_bytes[node.start_byte : node.end_byte].decode("utf-8", errors="replace")
