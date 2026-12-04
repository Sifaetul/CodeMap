"""Tests for End-to-End Request Flow Tracer endpoints and cycle safety."""
import uuid
from packages.shared.models import (
    CallRelationship,
    CodeEntity,
    File,
    Project,
    Repository,
    RepositorySnapshot,
)


def _auth_header(client, email: str, password: str = "StrongPass123!"):
    client.post("/api/auth/register", json={"email": email, "password": password})
    res = client.post("/api/auth/login", data={"username": email, "password": password})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_demo_request_flow_tracer_end_to_end(client):
    flows_res = client.get("/api/public/share/demo/flows")
    assert flows_res.status_code == 200
    flows_body = flows_res.json()
    endpoints = flows_body["flows"]
    post_orders = next((f for f in endpoints if f["method"] == "POST" and f["route"] == "/api/orders"), None)
    assert post_orders is not None

    trace_res = client.get(f"/api/public/share/demo/flows/trace?entity_id={post_orders['entity_id']}&max_depth=6")
    assert trace_res.status_code == 200
    trace = trace_res.json()
    assert trace["root"]["method"] == "POST"
    assert trace["root"]["route"] == "/api/orders"
    step_names = [s["name"] for s in trace["steps"]]
    assert "post_create_order" in step_names
    assert "require_auth" in step_names
    assert "verify_token" in step_names
    assert "create_order" in step_names
    assert "charge_payment" in step_names
    db_names = {d["name"] for d in trace["database_touches"]}
    assert {"Order", "AuditEntry", "PaymentTransaction"}.issubset(db_names)
    assert len(trace["edges"]) >= 5


def test_flow_tracer_handles_cycles_and_tenant_isolation(client, db):
    owner_hdrs = _auth_header(client, "flow_owner@example.com")
    other_hdrs = _auth_header(client, "flow_other@example.com")

    proj_id = client.post("/api/projects", json={"name": "Cycle Flow App"}, headers=owner_hdrs).json()["id"]
    repo = Repository(project_id=uuid.UUID(proj_id), url="zip://cycle.zip", source_type="zip")
    db.add(repo)
    db.flush()
    snap = RepositorySnapshot(repository_id=repo.id, commit_hash="v1")
    db.add(snap)
    db.flush()
    f = File(snapshot_id=snap.id, path="worker.py", language="python", content="def a():\n    b()\ndef b():\n    a()\n")
    db.add(f)
    db.flush()
    e_a = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="a", type="function", start_line=1, end_line=2)
    e_b = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="b", type="function", start_line=3, end_line=4)
    db.add_all([e_a, e_b])
    db.flush()
    db.add_all([
        CallRelationship(snapshot_id=snap.id, caller_id=e_a.id, callee_id=e_b.id, resolution_status="RESOLVED", line_number=2),
        CallRelationship(snapshot_id=snap.id, caller_id=e_b.id, callee_id=e_a.id, resolution_status="RESOLVED", line_number=4),
    ])
    db.commit()

    # Non-owner cannot list or trace project flows
    assert client.get(f"/api/projects/{proj_id}/flows", headers=other_hdrs).status_code == 404
    assert client.get(f"/api/projects/{proj_id}/flows/trace?entity_id={e_a.id}", headers=other_hdrs).status_code == 404

    # Owner trace terminates cleanly on cycle
    trace_res = client.get(f"/api/projects/{proj_id}/flows/trace?entity_id={e_a.id}", headers=owner_hdrs)
    assert trace_res.status_code == 200
    steps = trace_res.json()["steps"]
    assert [s["name"] for s in steps] == ["a", "b"]
