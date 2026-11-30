import pytest
from apps.analyzer.algorithms import (
    detect_cycles, compute_pagerank, compute_coupling_metrics,
    detect_dead_code, compute_blast_radius, compute_cyclomatic_complexity
)

def test_detect_cycles():
    # Simple cycle: A -> B -> C -> A
    edges = [("A", "B"), ("B", "C"), ("C", "A"), ("D", "A")]
    cycles = detect_cycles(edges)
    assert len(cycles) == 1
    assert set(cycles[0]) == {"A", "B", "C"}

def test_compute_pagerank():
    nodes = ["A", "B", "C", "D"]
    # All nodes point to D
    edges = [("A", "D"), ("B", "D"), ("C", "D")]
    ranks = compute_pagerank(nodes, edges)
    
    assert len(ranks) == 4
    # D must have the highest rank
    assert ranks["D"] == max(ranks.values())

def test_compute_coupling_metrics():
    nodes = ["Core", "Service1", "Service2"]
    # Service1 and Service2 both depend on Core
    edges = [("Service1", "Core"), ("Service2", "Core")]
    metrics = compute_coupling_metrics(nodes, edges)

    # Core: Ca = 2 (two callers), Ce = 0 (calls none). Instability = 0.0 (Maximally Stable)
    assert metrics["Core"]["ca"] == 2
    assert metrics["Core"]["ce"] == 0
    assert metrics["Core"]["instability"] == 0.0
    assert metrics["Core"]["stability_status"] == "STABLE"

    # Service1: Ca = 0, Ce = 1. Instability = 1.0 (Maximally Unstable)
    assert metrics["Service1"]["ca"] == 0
    assert metrics["Service1"]["ce"] == 1
    assert metrics["Service1"]["instability"] == 1.0
    assert metrics["Service1"]["stability_status"] == "UNSTABLE"

def test_detect_dead_code():
    nodes = ["entrypoint", "used_helper", "orphan_func"]
    edges = [("entrypoint", "used_helper")]
    
    dead = detect_dead_code(nodes, edges, entrypoints={"entrypoint"})
    assert "orphan_func" in dead
    assert "used_helper" not in dead
    assert "entrypoint" not in dead


def test_compute_blast_radius_handles_transitive_and_cycles():
    # A -> B -> C -> Target, plus cycle X <-> B and unrelated Z
    edges = [
        ("C", "Target"),
        ("B", "C"),
        ("A", "B"),
        ("X", "B"),
        ("B", "X"),
        ("Z", "Other"),
    ]
    res = compute_blast_radius("Target", edges, max_depth=5)
    assert res["direct_dependents"] == ["C"]
    assert res["depths"]["C"] == 1
    assert res["depths"]["B"] == 2
    assert res["depths"]["A"] == 3
    assert res["depths"]["X"] == 3
    assert "Z" not in res["depths"]
    assert "Target" not in res["depths"]
    assert res["total_impacted"] == 4
    assert res["risk_level"] == "MEDIUM"

    # Depth cap check
    res_shallow = compute_blast_radius("Target", edges, max_depth=1)
    assert res_shallow["total_impacted"] == 1
    assert res_shallow["direct_dependents"] == ["C"]
    assert res_shallow["transitive_dependents"] == []


def test_compute_cyclomatic_complexity():
    simple = "def f(x):\n    return x + 1"
    assert compute_cyclomatic_complexity(simple) == 1

    branchy = """def process(items):
    for x in items:
        if x > 0 and x < 10:
            while x > 0:
                if x == 2:
                    break
                x -= 1
        elif x == 0:
            pass
    return True"""
    assert compute_cyclomatic_complexity(branchy) >= 5
