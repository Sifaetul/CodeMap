from apps.analyzer.parsers.go_parser import GoParser
from apps.analyzer.parsers.java_parser import JavaParser
from apps.analyzer.parsers import get_parser_for_path, detect_language


def test_go_parser_extracts_imports_structs_funcs_and_calls():
    code = '''package main

import (
    "fmt"
    "net/http"
)

type Server struct {
    Port int
}

func (s *Server) Start() {
    initRoutes()
    fmt.Println("started")
}

func initRoutes() {
    http.ListenAndServe(":8080", nil)
}
'''
    parser = GoParser()
    res = parser.parse(code, "cmd/server/main.go")
    names = {e["name"]: e["type"] for e in res["entities"]}
    assert names["Server"] == "class"
    assert names["Start"] == "function"
    assert names["initRoutes"] == "function"

    import_mods = {i["module"] for i in res["imports"]}
    assert "fmt" in import_mods
    assert "net/http" in import_mods

    start_calls = [c["callee"] for c in res["calls"] if c["caller"] == "Start"]
    assert "initRoutes" in start_calls


def test_java_parser_extracts_classes_methods_and_calls():
    code = '''package com.codeatlas;

import java.util.List;
import com.codeatlas.Repo;

public class OrderController extends BaseController {
    public void createOrder(String item) {
        validateItem(item);
        saveOrder(item);
    }

    private boolean validateItem(String item) {
        return item != null;
    }
}
'''
    parser = JavaParser()
    res = parser.parse(code, "src/com/codeatlas/OrderController.java")
    names = {e["name"]: e["type"] for e in res["entities"]}
    assert names["OrderController"] == "class"
    assert names["createOrder"] == "function"
    assert names["validateItem"] == "function"

    import_mods = {i["module"] for i in res["imports"]}
    assert "java.util.List" in import_mods
    assert "com.codeatlas.Repo" in import_mods

    create_calls = [c["callee"] for c in res["calls"] if c["caller"] == "createOrder"]
    assert "validateItem" in create_calls
    assert "saveOrder" in create_calls


def test_registry_detects_go_and_java():
    assert detect_language("main.go") == "go"
    assert detect_language("App.java") == "java"
    assert isinstance(get_parser_for_path("main.go"), GoParser)
    assert isinstance(get_parser_for_path("App.java"), JavaParser)


def test_tree_sitter_tsx_multiline_generics_jsx_and_comment_exclusion():
    tsx_code = """
import UserCard from './UserCard';

export const DashboardPanel = ({
  items,
  selectedId,
}: {
  items: Array<Record<string, string>>;
  selectedId: string | null;
}) => {
  // commentOnlyFakeCall() should be ignored by AST parser
  const literal = "stringOnlyFakeCall()";
  loadMetrics(selectedId);
  return (
    <section>
      <UserCard itemCount={items.length} />
    </section>
  );
};
"""
    parser = get_parser_for_path("DashboardPanel.tsx")
    res = parser.parse(tsx_code, "src/DashboardPanel.tsx")
    names = {e["name"] for e in res["entities"]}
    assert "DashboardPanel" in names
    callees = {c["callee"] for c in res["calls"] if c["caller"] == "DashboardPanel"}
    assert "loadMetrics" in callees
    assert "UserCard" in callees
    assert "commentOnlyFakeCall" not in callees
    assert "stringOnlyFakeCall" not in callees

