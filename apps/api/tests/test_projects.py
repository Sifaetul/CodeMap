import pytest

def get_auth_token(client):
    client.post("/api/auth/register", json={"email": "test@example.com", "password": "password123"})
    res = client.post("/api/auth/login", data={"username": "test@example.com", "password": "password123"})
    return res.json()["access_token"]

def get_auth_token_user2(client):
    client.post("/api/auth/register", json={"email": "user2@example.com", "password": "password123"})
    res = client.post("/api/auth/login", data={"username": "user2@example.com", "password": "password123"})
    return res.json()["access_token"]

def test_create_project(client):
    token = get_auth_token(client)
    response = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "My Project", "description": "Test Project"}
    )
    assert response.status_code == 201
    assert response.json()["name"] == "My Project"

def test_isolation(client):
    token1 = get_auth_token(client)
    token2 = get_auth_token_user2(client)
    
    # User 1 creates project
    res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token1}"},
        json={"name": "User 1 Project"}
    )
    project_id = res.json()["id"]

    # User 2 tries to get User 1's project
    res_get = client.get(
        f"/api/projects/{project_id}",
        headers={"Authorization": f"Bearer {token2}"}
    )
    assert res_get.status_code == 404

def test_update_project(client):
    token1 = get_auth_token(client)
    token2 = get_auth_token_user2(client)

    res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token1}"},
        json={"name": "Original Name", "description": "Initial desc"}
    )
    project_id = res.json()["id"]

    # Owner updates project name and description
    res_patch = client.patch(
        f"/api/projects/{project_id}",
        headers={"Authorization": f"Bearer {token1}"},
        json={"name": "Renamed Project", "description": "Updated desc"}
    )
    assert res_patch.status_code == 200
    assert res_patch.json()["name"] == "Renamed Project"
    assert res_patch.json()["description"] == "Updated desc"

    # Empty name rejected
    res_empty = client.patch(
        f"/api/projects/{project_id}",
        headers={"Authorization": f"Bearer {token1}"},
        json={"name": "   "}
    )
    assert res_empty.status_code == 400

    # Other user cannot update
    res_other = client.patch(
        f"/api/projects/{project_id}",
        headers={"Authorization": f"Bearer {token2}"},
        json={"name": "Hacked"}
    )
    assert res_other.status_code == 404


def test_delete_project_leaves_zero_orphans(client, db):
    import uuid
    from packages.shared.models import (
        AnalysisFinding,
        AnalysisJob,
        AuditLog,
        CallRelationship,
        ChatMessage,
        ChatSession,
        CodeEntity,
        Dependency,
        File,
        FunctionEntity,
        Module,
        Project,
        Repository,
        RepositorySnapshot,
    )

    token = get_auth_token(client)
    res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "Cascade Project"},
    )
    assert res.status_code == 201
    proj_id = uuid.UUID(res.json()["id"])

    project = db.query(Project).filter(Project.id == proj_id).first()
    repo = Repository(project_id=proj_id, url="https://github.com/a/b", source_type="github")
    db.add(repo)
    db.flush()

    snap = RepositorySnapshot(repository_id=repo.id)
    db.add(snap)
    db.flush()

    job = AnalysisJob(snapshot_id=snap.id, status="COMPLETED")
    f = File(snapshot_id=snap.id, path="app.py", language="python", content="def hi(): pass")
    db.add_all([job, f])
    db.flush()

    mod_ce = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="app", type="module", start_line=1, end_line=1)
    fn_ce = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="hi", type="function", start_line=1, end_line=1)
    db.add_all([mod_ce, fn_ce])
    db.flush()

    db.add_all([
        Module(id=mod_ce.id),
        FunctionEntity(id=fn_ce.id),
        Dependency(snapshot_id=snap.id, source_id=mod_ce.id, target_id=fn_ce.id, type="IMPORTS"),
        CallRelationship(snapshot_id=snap.id, caller_id=mod_ce.id, callee_id=fn_ce.id, resolution_status="RESOLVED"),
        AnalysisFinding(snapshot_id=snap.id, type="DEAD_CODE", severity="low", description="Unused", evidence={"entities": [str(fn_ce.id)]}),
        AuditLog(user_id=project.user_id, project_id=proj_id, action="ANALYZE"),
    ])
    session = ChatSession(user_id=project.user_id, project_id=proj_id, snapshot_id=snap.id)
    db.add(session)
    db.flush()
    db.add(ChatMessage(session_id=session.id, role="user", content="hello"))
    db.commit()

    del_res = client.delete(
        f"/api/projects/{proj_id}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert del_res.status_code == 204

    db.expire_all()
    for model in (
        Project,
        Repository,
        RepositorySnapshot,
        AnalysisJob,
        File,
        CodeEntity,
        Module,
        FunctionEntity,
        Dependency,
        CallRelationship,
        AnalysisFinding,
        ChatSession,
        ChatMessage,
    ):
        assert db.query(model).count() == 0, f"Orphan rows left in {model.__name__}"

    audit = db.query(AuditLog).first()
    assert audit is not None and audit.project_id is None

