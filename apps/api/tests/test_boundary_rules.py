"""Tests for Architecture Boundary Rules ("Architecture Linter") and Alembic rules lifecycle."""


def _register_and_auth(client, email: str):
    reg = client.post(
        "/api/auth/register",
        json={"email": email, "password": "StrongPassword123!"},
    )
    assert reg.status_code in (200, 201), reg.text
    res = client.post(
        "/api/auth/login",
        data={"username": email, "password": "StrongPassword123!"},
    )
    assert res.status_code == 200, res.text
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_demo_rules_and_stateless_preview(client):
    res = client.get("/api/public/share/demo/rules")
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["using_default_presets"] is True
    assert data["summary"]["total_rules"] >= 2
    assert len(data["presets"]) >= 3

    # Preview a custom rule matching demo edge: api/orders.py -> services/order_service.py
    prev = client.post(
        "/api/public/share/demo/rules/preview",
        json={
            "name": "Routes must not call order_service",
            "rule_type": "forbidden_edge",
            "source_pattern": "*api/orders*",
            "target_pattern": "*order_service*",
            "severity": "error",
        },
    )
    assert prev.status_code == 200, prev.text
    pdata = prev.json()
    assert pdata["summary"]["error_count"] >= 1
    assert len(pdata["violated_node_pairs"]) >= 1
    assert any("orders.py" in v["source_path"] and "order_service.py" in v["target_path"] for v in pdata["violations"])


def test_boundary_rules_crud_evaluation_and_tenant_isolation(client, db):
    from uuid import UUID
    from packages.shared.models import (
        AnalysisJob,
        CodeEntity,
        Dependency,
        Project,
        Repository,
        RepositorySnapshot,
    )
    from packages.shared.models.code_entity import File

    headers_owner = _register_and_auth(client, "linter_owner@example.com")
    headers_other = _register_and_auth(client, "linter_other@example.com")

    proj_res = client.post(
        "/api/projects/",
        json={"name": "Layered App", "description": "Boundary lint test"},
        headers=headers_owner,
    )
    assert proj_res.status_code in (200, 201), proj_res.text
    pid = proj_res.json()["id"]
    pid_uuid = UUID(pid)

    repo = Repository(project_id=pid_uuid, url="upload://layered.zip", source_type="zip")
    db.add(repo)
    db.flush()
    snap = RepositorySnapshot(repository_id=repo.id, commit_hash="lint1")
    db.add(snap)
    db.flush()
    db.add(AnalysisJob(snapshot_id=snap.id, status="COMPLETED", progress=100))

    f_route = File(snapshot_id=snap.id, path="app/routes/checkout.py", language="python")
    f_model = File(snapshot_id=snap.id, path="app/models/invoice.py", language="python")
    db.add_all([f_route, f_model])
    db.flush()

    m_route = CodeEntity(snapshot_id=snap.id, file_id=f_route.id, type="module", name="app.routes.checkout", start_line=1, end_line=20)
    m_model = CodeEntity(snapshot_id=snap.id, file_id=f_model.id, type="module", name="app.models.invoice", start_line=1, end_line=20)
    db.add_all([m_route, m_model])
    db.flush()

    dep = Dependency(snapshot_id=snap.id, source_id=m_route.id, target_id=m_model.id, type="IMPORTS", line_number=2)
    db.add(dep)
    db.commit()

    # Initial GET evaluates default presets and detects routes -> models violation
    init_res = client.get(f"/api/analysis/projects/{pid}/rules", headers=headers_owner)
    assert init_res.status_code == 200, init_res.text
    init_data = init_res.json()
    assert init_data["summary"]["error_count"] >= 1
    assert f"file-{f_route.id}" in init_data["node_violations"]
    assert "folder-app/routes" in init_data["node_violations"]
    assert f"edge-dep-{dep.id}" in init_data["violated_edge_ids"]

    # Create explicit custom rule
    create_res = client.post(
        f"/api/analysis/projects/{pid}/rules",
        json={
            "name": "Disallow checkout importing invoice model",
            "rule_type": "forbidden_edge",
            "source_pattern": "*routes/checkout*",
            "target_pattern": "*models/invoice*",
            "severity": "error",
        },
        headers=headers_owner,
    )
    assert create_res.status_code == 200, create_res.text
    cdata = create_res.json()
    assert cdata["using_default_presets"] is False
    assert len(cdata["rules"]) == 1
    rule_id = cdata["rules"][0]["id"]
    assert cdata["summary"]["error_count"] == 1

    # Disable rule -> passes 100%
    patch_res = client.patch(
        f"/api/analysis/projects/{pid}/rules/{rule_id}",
        json={"enabled": False},
        headers=headers_owner,
    )
    assert patch_res.status_code == 200, patch_res.text
    assert patch_res.json()["summary"]["violation_count"] == 0

    # Other user cannot access or modify rules
    assert client.get(f"/api/analysis/projects/{pid}/rules", headers=headers_other).status_code == 404
    assert client.delete(f"/api/analysis/projects/{pid}/rules/{rule_id}", headers=headers_other).status_code == 404

    # Delete rule cleanly
    del_res = client.delete(f"/api/analysis/projects/{pid}/rules/{rule_id}", headers=headers_owner)
    assert del_res.status_code == 200

    # Re-add a rule and confirm project deletion purges it with zero orphans
    from packages.shared.models import ArchitectureRule
    assert client.post(
        f"/api/analysis/projects/{pid}/rules",
        json={"name": "No Cycles", "rule_type": "no_cycles", "severity": "warning"},
        headers=headers_owner,
    ).status_code == 200
    assert client.delete(f"/api/projects/{pid}", headers=headers_owner).status_code in (200, 204)
    assert db.query(ArchitectureRule).filter(ArchitectureRule.project_id == pid_uuid).count() == 0
    assert db.query(Project).filter(Project.id == pid_uuid).first() is None
