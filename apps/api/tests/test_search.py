import uuid
from packages.shared.models import Project, Repository, RepositorySnapshot, File, CodeEntity


def test_semantic_code_search(client, db):
    client.post("/api/auth/register", json={"email": "search@example.com", "password": "password123"})
    token = client.post("/api/auth/login", data={"username": "search@example.com", "password": "password123"}).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    proj_id = client.post("/api/projects", headers=headers, json={"name": "SearchProj"}).json()["id"]
    repo = Repository(project_id=uuid.UUID(proj_id), url="https://github.com/test/search", source_type="github")
    db.add(repo)
    db.commit()

    snapshot = RepositorySnapshot(repository_id=repo.id)
    db.add(snapshot)
    db.commit()

    f1 = File(
        snapshot_id=snapshot.id,
        path="apps/api/core/security.py",
        language="python",
        line_count=10,
        content="def hash_user_password(raw_secret):\n    # uses bcrypt salt hashing\n    return 'hashed_' + raw_secret\n",
    )
    f2 = File(
        snapshot_id=snapshot.id,
        path="apps/web/src/components/Navbar.tsx",
        language="typescript",
        line_count=5,
        content="export function renderNavbar() {\n    return '<nav>Menu</nav>';\n}\n",
    )
    db.add_all([f1, f2])
    db.commit()

    e1 = CodeEntity(snapshot_id=snapshot.id, file_id=f1.id, name="hash_user_password", type="function", start_line=1, end_line=3)
    e2 = CodeEntity(snapshot_id=snapshot.id, file_id=f2.id, name="renderNavbar", type="function", start_line=1, end_line=3)
    db.add_all([e1, e2])
    db.commit()

    # Query matching code body comment ("bcrypt salt") finds security entity even though name doesn't contain "bcrypt"
    res = client.get(f"/api/projects/{proj_id}/search?q=bcrypt%20salt", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert len(body["results"]) >= 1
    assert body["results"][0]["name"] == "hash_user_password"
    assert body["results"][0]["file_path"] == "apps/api/core/security.py"
