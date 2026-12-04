import pytest
import uuid
from packages.shared.models import (
    User, Project, Repository, RepositorySnapshot, File, CodeEntity,
    CallRelationship, Dependency
)

def setup_test_project_and_snapshot(client, db):
    # Register & Login
    client.post("/api/auth/register", json={"email": "graph@example.com", "password": "password123"})
    res = client.post("/api/auth/login", data={"username": "graph@example.com", "password": "password123"})
    token = res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Create project
    proj_res = client.post("/api/projects", headers=headers, json={"name": "GraphProj"})
    project_id = proj_res.json()["id"]

    user = db.query(User).filter(User.email == "graph@example.com").first()
    
    repo = Repository(project_id=uuid.UUID(project_id), url="https://github.com/test/repo", source_type="github")
    db.add(repo)
    db.commit()

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()

    file1 = File(snapshot_id=snapshot.id, path="src/main.py", language="python", line_count=20)
    file2 = File(snapshot_id=snapshot.id, path="src/utils.py", language="python", line_count=15)
    db.add_all([file1, file2])
    db.commit()

    ent1 = CodeEntity(snapshot_id=snapshot.id, file_id=file1.id, name="main", type="function", start_line=1, end_line=5)
    ent2 = CodeEntity(snapshot_id=snapshot.id, file_id=file2.id, name="helper", type="function", start_line=1, end_line=5)
    db.add_all([ent1, ent2])
    db.commit()

    call = CallRelationship(snapshot_id=snapshot.id, caller_id=ent1.id, callee_id=ent2.id, resolution_status="RESOLVED")
    dep = Dependency(snapshot_id=snapshot.id, source_id=ent1.id, target_id=ent2.id, type="IMPORTS")
    db.add_all([call, dep])
    db.commit()

    return {
        "headers": headers,
        "project_id": project_id,
        "file1_id": str(file1.id),
        "file2_id": str(file2.id),
        "ent1_id": str(ent1.id),
        "ent2_id": str(ent2.id),
    }

def test_get_project_graph(client, db):
    data = setup_test_project_and_snapshot(client, db)
    headers = data["headers"]
    project_id = data["project_id"]

    res = client.get(f"/api/projects/{project_id}/graph", headers=headers)
    assert res.status_code == 200
    graph = res.json()

    assert "nodes" in graph
    assert "edges" in graph
    
    node_types = {n["type"] for n in graph["nodes"]}
    assert "folder" in node_types
    assert "file" in node_types
    assert "custom" in node_types

    edge_types = {e["type"] for e in graph["edges"]}
    assert "containment" in edge_types
    assert "call" in edge_types
    assert "dependency" in edge_types

def test_get_entity_details_with_code_entity(client, db):
    data = setup_test_project_and_snapshot(client, db)
    headers = data["headers"]
    project_id = data["project_id"]
    ent1_id = data["ent1_id"]
    ent2_id = data["ent2_id"]

    res = client.get(f"/api/projects/{project_id}/entities/{ent1_id}", headers=headers)
    assert res.status_code == 200
    entity_data = res.json()
    assert entity_data["id"] == ent1_id
    assert entity_data["name"] == "main"
    assert entity_data["type"] == "function"
    assert len(entity_data["callees"]) == 1
    assert entity_data["callees"][0]["name"] == "helper"

    # Incoming callers on target entity must include caller function
    res2 = client.get(f"/api/projects/{project_id}/entities/{ent2_id}", headers=headers)
    assert res2.status_code == 200
    ent2_data = res2.json()
    assert any(c["id"] == ent1_id and c["name"] == "main" for c in ent2_data["callers"])

def test_get_entity_details_with_folder_node(client, db):
    data = setup_test_project_and_snapshot(client, db)
    headers = data["headers"]
    project_id = data["project_id"]

    res = client.get(f"/api/projects/{project_id}/entities/folder-src", headers=headers)
    assert res.status_code == 200
    folder_data = res.json()
    assert folder_data["type"] == "folder"
    assert folder_data["name"] == "src"
    assert "Directory: src" in folder_data["source_code"]
    assert folder_data["start_line"] == 1
    assert folder_data["end_line"] >= 1
    assert any(c["name"] == "main.py" for c in folder_data["callees"])

    # Nested multi-segment folder paths containing '/' must resolve cleanly and surface external callers/importers
    snap_uuid = db.query(File).filter(File.id == uuid.UUID(data["file1_id"])).first().snapshot_id
    nested_file = File(snapshot_id=snap_uuid, path="apps/api/core/config.py", language="python")
    db.add(nested_file)
    db.commit()
    nested_mod = CodeEntity(snapshot_id=snap_uuid, file_id=nested_file.id, name="apps.api.core.config", type="module", start_line=1, end_line=5)
    db.add(nested_mod)
    db.commit()
    db.add(Dependency(snapshot_id=snap_uuid, source_id=uuid.UUID(data["ent1_id"]), target_id=nested_mod.id, type="IMPORTS"))
    db.commit()

    nested_res = client.get(f"/api/projects/{project_id}/entities/folder-apps/api/core", headers=headers)
    assert nested_res.status_code == 200
    nested_data = nested_res.json()
    assert nested_data["type"] == "folder"
    assert nested_data["name"] == "core"
    assert nested_data["file_path"] == "apps/api/core"
    assert "apps/api/core/config.py" in nested_data["source_code"]
    assert nested_data["callees"][0]["id"] == f"file-{nested_file.id}"
    assert nested_data["callees"][0]["name"] == "config.py"
    assert any(c["id"] == f"file-{data['file1_id']}" and c["name"] == "main.py" for c in nested_data["callers"])

def test_get_entity_details_with_file_node(client, db):
    data = setup_test_project_and_snapshot(client, db)
    headers = data["headers"]
    project_id = data["project_id"]
    file1_id = data["file1_id"]
    file2_id = data["file2_id"]

    res = client.get(f"/api/projects/{project_id}/entities/file-{file1_id}", headers=headers)
    assert res.status_code == 200
    file_data = res.json()
    assert file_data["type"] == "file"
    assert file_data["name"] == "main.py"
    assert len(file_data["callees"]) >= 1

    # Target file node must report external callers/importers in Called by
    res2 = client.get(f"/api/projects/{project_id}/entities/file-{file2_id}", headers=headers)
    assert res2.status_code == 200
    file2_data = res2.json()
    assert any(c["name"] in ("main", "main.py") for c in file2_data["callers"])

def test_entity_details_cross_project_isolation(client, db):
    data = setup_test_project_and_snapshot(client, db)

    # Second user with their own project tries to fetch User 1's file/entity via User 2's project ID
    client.post("/api/auth/register", json={"email": "attacker@example.com", "password": "password123"})
    tok2 = client.post("/api/auth/login", data={"username": "attacker@example.com", "password": "password123"}).json()["access_token"]
    h2 = {"Authorization": f"Bearer {tok2}"}
    p2_id = client.post("/api/projects", headers=h2, json={"name": "AttackerProj"}).json()["id"]

    res_file = client.get(f"/api/projects/{p2_id}/entities/file-{data['file1_id']}", headers=h2)
    assert res_file.status_code == 404

    res_ent = client.get(f"/api/projects/{p2_id}/entities/{data['ent1_id']}", headers=h2)
    assert res_ent.status_code == 404


def test_simulate_entity_impact(client, db):
    data = setup_test_project_and_snapshot(client, db)
    headers = data["headers"]
    project_id = data["project_id"]

    # ent1 (main) calls ent2 (helper), so changing ent2 impacts ent1
    res = client.post(f"/api/projects/{project_id}/entities/{data['ent2_id']}/impact", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["target_name"] == "helper"
    assert body["total_impacted"] == 1
    assert body["direct_count"] == 1
    assert body["safe_to_delete"] is False
    assert body["summary"]
    assert len(body["issues"]) >= 1
    assert len(body["delete_checklist"]) >= 1
    first_imp = body["impacted_nodes"][0]
    assert first_imp["id"] == data["ent1_id"]
    assert first_imp["depth"] == 1
    assert first_imp["relation_type"] == "calls"
    assert "Calls" in first_imp["reason"]
    assert first_imp["chain"] == ["main", "helper"]
    assert "src/main.py" in body["affected_files"]

    # Deleting entrypoint ent1 (main) has no upstream dependents and flags ent2 (helper) as newly orphaned
    res_ent1 = client.post(f"/api/projects/{project_id}/entities/{data['ent1_id']}/impact", headers=headers)
    assert res_ent1.status_code == 200
    b1 = res_ent1.json()
    assert b1["safe_to_delete"] is True
    assert any(o["id"] == data["ent2_id"] and o["name"] == "helper" for o in b1["newly_orphaned"])

    # File-level impact simulation works too
    res_file = client.post(f"/api/projects/{project_id}/entities/file-{data['file1_id']}/impact", headers=headers)
    assert res_file.status_code == 200

    # Folder-level impact simulation (including nested '/') works too
    res_folder = client.post(f"/api/projects/{project_id}/entities/folder-src/impact", headers=headers)
    assert res_folder.status_code == 200
