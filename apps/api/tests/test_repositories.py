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


def test_snapshot_diff_compares_files_entities_and_findings(client, db):
    from packages.shared.models import AnalysisFinding, CodeEntity
    from packages.shared.models.code_entity import File as RepoFile

    token = get_auth_token(client)
    headers = {"Authorization": f"Bearer {token}"}
    project_id = client.post("/api/projects", headers=headers, json={"name": "DiffProj"}).json()["id"]

    repo = Repository(project_id=uuid.UUID(project_id), url="https://github.com/octocat/diff", source_type="github")
    db.add(repo)
    db.flush()

    snap1 = RepositorySnapshot(repository_id=repo.id)
    snap2 = RepositorySnapshot(repository_id=repo.id)
    db.add_all([snap1, snap2])
    db.flush()

    f1 = RepoFile(snapshot_id=snap1.id, path="old.py", language="python")
    f2a = RepoFile(snapshot_id=snap2.id, path="old.py", language="python")
    f2b = RepoFile(snapshot_id=snap2.id, path="new_feature.py", language="python")
    db.add_all([f1, f2a, f2b])
    db.flush()

    db.add_all([
        CodeEntity(snapshot_id=snap1.id, file_id=f1.id, name="legacy_fn", type="function", start_line=1, end_line=2),
        CodeEntity(snapshot_id=snap2.id, file_id=f2b.id, name="new_fn", type="function", start_line=1, end_line=3),
        AnalysisFinding(snapshot_id=snap1.id, type="DEAD_CODE", severity="INFO", description="Unused legacy_fn"),
        AnalysisFinding(snapshot_id=snap2.id, type="HIGH_COMPLEXITY", severity="WARNING", description="Complex new_fn"),
    ])
    db.commit()

    res = client.get(
        f"/api/projects/{project_id}/snapshots/diff?base_id={snap1.id}&head_id={snap2.id}",
        headers=headers,
    )
    assert res.status_code == 200
    diff = res.json()
    assert diff["comparable"] is True
    assert diff["deltas"]["files"] == 1
    assert diff["added_files"] == ["new_feature.py"]
    assert diff["removed_files"] == []
    assert any(e["name"] == "new_fn" for e in diff["added_entities"])
    assert any(e["name"] == "legacy_fn" for e in diff["removed_entities"])
    assert len(diff["introduced_findings"]) == 1
    assert len(diff["resolved_findings"]) == 1

    # Other user cannot compare snapshots of this project
    client.post("/api/auth/register", json={"email": "otherdiff@example.com", "password": "password123"})
    other_token = client.post("/api/auth/login", data={"username": "otherdiff@example.com", "password": "password123"}).json()["access_token"]
    res_other = client.get(
        f"/api/projects/{project_id}/snapshots/diff?base_id={snap1.id}&head_id={snap2.id}",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert res_other.status_code == 404
