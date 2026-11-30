import uuid
import pytest
from packages.shared.models import Repository, RepositorySnapshot, AnalysisJob

def get_auth_token(client):
    client.post("/api/auth/register", json={"email": "test@example.com", "password": "password123"})
    res = client.post("/api/auth/login", data={"username": "test@example.com", "password": "password123"})
    return res.json()["access_token"]

def test_github_import_invalid_url(client):
    token = get_auth_token(client)
    project_res = client.post("/api/projects", headers={"Authorization": f"Bearer {token}"}, json={"name": "P1"})
    project_id = project_res.json()["id"]

    res = client.post(
        f"/api/projects/{project_id}/repositories/github",
        headers={"Authorization": f"Bearer {token}"},
        json={"url": "https://malicious.com/repo"}
    )
    assert res.status_code == 400
    assert "Invalid GitHub URL" in res.json()["detail"]


def test_list_snapshots_and_reanalyze_missing(client, db):
    token = get_auth_token(client)
    headers = {"Authorization": f"Bearer {token}"}
    project_id = client.post("/api/projects", headers=headers, json={"name": "SnapProj"}).json()["id"]

    # Re-analyze returns 404 when no GitHub repo exists
    res_missing = client.post(f"/api/projects/{project_id}/repositories/reanalyze", headers=headers)
    assert res_missing.status_code == 404

    repo = Repository(project_id=uuid.UUID(project_id), url="https://github.com/octocat/Hello-World", source_type="github")
    db.add(repo)
    db.commit()
    snap = RepositorySnapshot(repository_id=repo.id)
    db.add(snap)
    db.commit()
    job = AnalysisJob(snapshot_id=snap.id, status="COMPLETED", current_stage="COMPLETED", progress="100%")
    db.add(job)
    db.commit()

    res_snaps = client.get(f"/api/projects/{project_id}/snapshots", headers=headers)
    assert res_snaps.status_code == 200
    snaps = res_snaps.json()
    assert len(snaps) == 1
    assert snaps[0]["snapshot_id"] == str(snap.id)
    assert snaps[0]["status"] == "COMPLETED"
