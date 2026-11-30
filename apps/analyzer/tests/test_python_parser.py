import pytest
from apps.analyzer.parsers.python_parser import PythonParser

def test_python_parser_advanced():
    code = """
import os
from sys import argv
import json as j

class Engine:
    def start(self):
        self.init()

def main():
    e = Engine()
    e.start()
    print("Done")
"""
    parser = PythonParser()
    result = parser.parse(code, "test.py")
    
    # Check Imports
    imports = result["imports"]
    assert len(imports) == 3
    import_names = [i["name"] for i in imports]
    assert "os" in import_names
    assert "sys.argv" in import_names
    assert "json" in import_names
    
    # Check Entities
    entities = result["entities"]
    assert len(entities) == 3 # Engine, start, main
    
    # Check Calls
    calls = result["calls"]
    # We expect 'start' to call 'init'
    # We expect 'main' to call 'Engine', 'start', 'print'
    assert len(calls) == 4
    
    main_calls = [c["callee"] for c in calls if c["caller"] == "main"]
    assert "Engine" in main_calls
    assert "start" in main_calls
    assert "print" in main_calls
    
    start_calls = [c["callee"] for c in calls if c["caller"] == "start"]
    assert "init" in start_calls


def test_python_parser_scopes_duplicate_method_names():
    code = """
class FirstService:
    def execute(self):
        return self.helper()

    def helper(self):
        return 1

class SecondService:
    async def execute(self):
        return 2
"""
    result = PythonParser().parse(code, "services.py")
    qual_names = {e.get("qualified_name"): e for e in result["entities"]}
    assert "FirstService.execute" in qual_names
    assert "FirstService.helper" in qual_names
    assert "SecondService.execute" in qual_names
    assert qual_names["SecondService.execute"]["is_async"] is True

    first_calls = [c for c in result["calls"] if c.get("caller_qualified") == "FirstService.execute"]
    assert len(first_calls) == 1
    assert first_calls[0]["callee"] == "helper"
    assert first_calls[0]["is_self_call"] is True

