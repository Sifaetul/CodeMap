import os
from typing import Optional, Any
from apps.analyzer.parsers.python_parser import PythonParser
from apps.analyzer.parsers.javascript_parser import JavaScriptParser
from apps.analyzer.parsers.go_parser import GoParser
from apps.analyzer.parsers.java_parser import JavaParser

_python_parser = PythonParser()
_javascript_parser = JavaScriptParser()
_go_parser = GoParser()
_java_parser = JavaParser()

PYTHON_EXTENSIONS = {".py"}
JAVASCRIPT_EXTENSIONS = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}
GO_EXTENSIONS = {".go"}
JAVA_EXTENSIONS = {".java"}


def get_parser_for_path(path: str) -> Optional[Any]:
    ext = os.path.splitext(path)[1].lower()
    if ext in PYTHON_EXTENSIONS:
        return _python_parser
    if ext in JAVASCRIPT_EXTENSIONS:
        return _javascript_parser
    if ext in GO_EXTENSIONS:
        return _go_parser
    if ext in JAVA_EXTENSIONS:
        return _java_parser
    return None


def detect_language(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    if ext in PYTHON_EXTENSIONS:
        return "python"
    if ext in {".ts", ".tsx"}:
        return "typescript"
    if ext in {".js", ".jsx", ".mjs", ".cjs"}:
        return "javascript"
    if ext in GO_EXTENSIONS:
        return "go"
    if ext in JAVA_EXTENSIONS:
        return "java"
    return "unknown"
