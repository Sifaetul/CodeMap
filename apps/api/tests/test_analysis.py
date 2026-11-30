import pytest
import uuid
from packages.shared.models import (
    User, Project, Repository, RepositorySnapshot, AnalysisFinding, AnalysisJob
)

def test_get_project_findings(client, db):
    # Register & Login
    client.post("/api/auth/register", json={"email": "findings@example.com", "password": "password123"})
    res = client.post("/api/auth/login", data={"username": "findings@example.com", "password": "password123"})
    token = res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Create project
    proj_res = client.post("/api/projects", headers=headers, json={"name": "FindingsProj"})
    project_id = proj_res.json()["id"]

    repo = Repository(project_id=uuid.UUID(project_id), url="https://github.com/test/findings", source_type="github")
    db.add(repo)
    db.commit()

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()

    finding1 = AnalysisFinding(
        snapshot_id=snapshot.id,
        type="DEAD_CODE",
        severity="INFO",
        description="Dead code detected in old_util.py",
        confidence=0.9
    )
    finding2 = AnalysisFinding(
        snapshot_id=snapshot.id,
        type="CIRCULAR_DEPENDENCY",
        severity="WARNING",
        description="Circular loop between A and B",
        confidence=1.0
    )
    db.add_all([finding1, finding2])
    db.commit()

    res = client.get(f"/api/analysis/projects/{project_id}/findings", headers=headers)
    assert res.status_code == 200
    findings = res.json()
    assert len(findings) == 2
    types = {f["type"] for f in findings}
    assert "DEAD_CODE" in types
    assert "CIRCULAR_DEPENDENCY" in types

def test_job_status_ownership_isolation(client, db):
    client.post("/api/auth/register", json={"email": "owner_job@example.com", "password": "password123"})
    owner_token = client.post("/api/auth/login", data={"username": "owner_job@example.com", "password": "password123"}).json()["access_token"]
    owner_headers = {"Authorization": f"Bearer {owner_token}"}

    client.post("/api/auth/register", json={"email": "other_job@example.com", "password": "password123"})
    other_token = client.post("/api/auth/login", data={"username": "other_job@example.com", "password": "password123"}).json()["access_token"]
    other_headers = {"Authorization": f"Bearer {other_token}"}

    proj_id = client.post("/api/projects", headers=owner_headers, json={"name": "SecretProj"}).json()["id"]
    repo = Repository(project_id=uuid.UUID(proj_id), url="https://github.com/test/secret", source_type="github")
    db.add(repo)
    db.commit()

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()

    job = AnalysisJob(snapshot_id=snapshot.id, status="COMPLETED", progress="100%")
    db.add(job)
    db.commit()

    # Owner can view job status
    res_owner = client.get(f"/api/analysis/{job.id}", headers=owner_headers)
    assert res_owner.status_code == 200

    # Other user cannot view owner's job status
    res_other = client.get(f"/api/analysis/{job.id}", headers=other_headers)
    assert res_other.status_code == 404


def test_project_summary_includes_test_and_generated_counts(client, db):
    from packages.shared.models.code_entity import File

    client.post("/api/auth/register", json={"email": "sum@example.com", "password": "password123"})
    token = client.post("/api/auth/login", data={"username": "sum@example.com", "password": "password123"}).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    proj_id = client.post("/api/projects", headers=headers, json={"name": "SummaryProj"}).json()["id"]
    repo = Repository(project_id=uuid.UUID(proj_id), url="https://github.com/test/sum", source_type="github")
    db.add(repo)
    db.commit()

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()

    job = AnalysisJob(snapshot_id=snapshot.id, status="COMPLETED", progress="100%")
    db.add(job)
    db.add_all([
        File(snapshot_id=snapshot.id, path="app.py", language="python", is_test=False, is_generated=False),
        File(snapshot_id=snapshot.id, path="tests/test_app.py", language="python", is_test=True, is_generated=False),
        File(snapshot_id=snapshot.id, path="dist/out.min.js", language="javascript", is_test=False, is_generated=True),
    ])
    db.commit()

    res = client.get(f"/api/analysis/projects/{proj_id}/summary", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["files"] == 3
    assert body["test_files"] == 1
    assert body["generated_files"] == 1


def test_project_inventory_returns_endpoints_and_models_with_isolation(client, db):
    from packages.shared.models import ApiEndpoint, CodeEntity, DatabaseEntity
    from packages.shared.models.code_entity import File

    client.post("/api/auth/register", json={"email": "inv@example.com", "password": "password123"})
    token = client.post("/api/auth/login", data={"username": "inv@example.com", "password": "password123"}).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    client.post("/api/auth/register", json={"email": "inv_other@example.com", "password": "password123"})
    other_token = client.post("/api/auth/login", data={"username": "inv_other@example.com", "password": "password123"}).json()["access_token"]
    other_headers = {"Authorization": f"Bearer {other_token}"}

    proj_id = client.post("/api/projects", headers=headers, json={"name": "InvProj"}).json()["id"]
    repo = Repository(project_id=uuid.UUID(proj_id), url="https://github.com/test/inv", source_type="github")
    db.add(repo)
    db.commit()

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()

    job = AnalysisJob(snapshot_id=snapshot.id, status="COMPLETED", progress="100%")
    f_api = File(snapshot_id=snapshot.id, path="routes/items.py", language="python")
    db.add_all([job, f_api])
    db.flush()

    ce_fn = CodeEntity(snapshot_id=snapshot.id, file_id=f_api.id, name="list_items", type="function", start_line=10, end_line=15)
    ce_cls = CodeEntity(snapshot_id=snapshot.id, file_id=f_api.id, name="Item", type="class", start_line=3, end_line=8)
    db.add_all([ce_fn, ce_cls])
    db.flush()

    db.add_all([
        ApiEndpoint(snapshot_id=snapshot.id, entity_id=ce_fn.id, method="GET", route="/api/items", framework="fastapi", confidence=0.95),
        DatabaseEntity(snapshot_id=snapshot.id, entity_id=ce_cls.id, name="items", type="Model"),
    ])
    db.commit()

    res = client.get(f"/api/analysis/projects/{proj_id}/inventory", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert len(data["api_endpoints"]) == 1
    assert data["api_endpoints"][0]["method"] == "GET"
    assert data["api_endpoints"][0]["route"] == "/api/items"
    assert data["api_endpoints"][0]["handler_name"] == "list_items"
    assert len(data["database_entities"]) == 1
    assert data["database_entities"][0]["name"] == "items"
    assert data["database_entities"][0]["class_name"] == "Item"

    # Other user receives 404
    res_other = client.get(f"/api/analysis/projects/{proj_id}/inventory", headers=other_headers)
    assert res_other.status_code == 404
