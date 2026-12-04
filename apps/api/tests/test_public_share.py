"""Tests for guest live demo, public shareable architecture maps, and SVG badges."""
import uuid
from packages.shared.models import CodeEntity, File, Project, Repository, RepositorySnapshot, User


def _auth_header(client, email: str, password: str = "StrongPass123!"):
    client.post("/api/auth/register", json={"email": email, "password": password})
    res = client.post("/api/auth/login", data={"username": email, "password": password})
    assert res.status_code == 200
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_guest_demo_endpoints_and_badge_without_auth(client):
    demo_res = client.get("/api/public/demo")
    assert demo_res.status_code == 200
    demo_meta = demo_res.json()
    assert demo_meta["is_demo"] is True
    assert demo_meta["share_token"] == "demo"
    assert demo_meta["summary"]["files"] >= 8
    assert demo_meta["summary"]["api_endpoints"] >= 4
    assert demo_meta["summary"]["database_entities"] >= 4

    graph_res = client.get("/api/public/share/demo/graph")
    assert graph_res.status_code == 200
    graph = graph_res.json()
    assert len(graph["nodes"]) > 10
    assert len(graph["edges"]) > 10

    verify_token_node = next(
        (n for n in graph["nodes"] if n.get("data", {}).get("name") == "verify_token"),
        None,
    )
    orphan_node = next(
        (n for n in graph["nodes"] if n.get("data", {}).get("name") == "legacy_unused_formatter"),
        None,
    )
    assert verify_token_node is not None
    assert orphan_node is not None

    ent_res = client.get(f"/api/public/share/demo/entities/{verify_token_node['id']}")
    assert ent_res.status_code == 200
    ent_body = ent_res.json()
    assert "def verify_token" in ent_body["source_code"]
    assert any(c["name"] == "require_auth" for c in ent_body["callers"])

    imp_res = client.post(f"/api/public/share/demo/entities/{verify_token_node['id']}/impact?max_depth=5")
    assert imp_res.status_code == 200
    imp = imp_res.json()
    assert imp["safe_to_delete"] is False
    assert imp["direct_count"] >= 1
    assert any(r["route"] == "/api/orders" for r in imp["api_routes_at_risk"])

    safe_res = client.post(f"/api/public/share/demo/entities/{orphan_node['id']}/impact?max_depth=5")
    assert safe_res.status_code == 200
    assert safe_res.json()["safe_to_delete"] is True

    search_res = client.get("/api/public/share/demo/search?q=charge_payment")
    assert search_res.status_code == 200
    assert any(r["name"] == "charge_payment" for r in search_res.json()["results"])

    chat_res = client.post(
        "/api/public/share/demo/chat",
        json={"message": "Explain verify_token", "context_entity_id": verify_token_node["id"]},
    )
    assert chat_res.status_code == 200
    assert chat_res.json()["read_only"] is True
    assert "verify_token" in chat_res.json()["reply"]

    badge_res = client.get("/api/public/share/demo/badge.svg")
    assert badge_res.status_code == 200
    assert "image/svg+xml" in badge_res.headers["content-type"]
    assert "<svg" in badge_res.text
    assert "CodeAtlas Map" in badge_res.text


def test_project_share_enable_rotate_revoke_and_isolation(client, db):
    owner_hdrs = _auth_header(client, "share_owner@example.com")
    other_hdrs = _auth_header(client, "share_other@example.com")

    create_res = client.post(
        "/api/projects",
        json={"name": "Shareable API", "description": "Private by default"},
        headers=owner_hdrs,
    )
    assert create_res.status_code == 201
    proj_data = create_res.json()
    assert proj_data["is_public"] is False
    assert proj_data["share_token"] is None
    project_id = proj_data["id"]

    # Seed one snapshot file and entity directly
    repo = Repository(project_id=uuid.UUID(project_id), url="zip://demo.zip", source_type="zip")
    db.add(repo)
    db.flush()
    snap = RepositorySnapshot(repository_id=repo.id, commit_hash="v1")
    db.add(snap)
    db.flush()
    f = File(snapshot_id=snap.id, path="main.py", language="python", content="def hello():\n    return 1\n")
    db.add(f)
    db.flush()
    ent = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="hello", type="function", start_line=1, end_line=2)
    db.add(ent)
    db.commit()

    # Non-owner cannot share or revoke
    assert client.post(f"/api/projects/{project_id}/share", headers=other_hdrs).status_code == 404
    assert client.delete(f"/api/projects/{project_id}/share", headers=other_hdrs).status_code == 404

    # Unknown token fails with 404
    assert client.get("/api/public/share/nonexistent_token_123/graph").status_code == 404

    # Owner enables sharing
    share_res = client.post(f"/api/projects/{project_id}/share", headers=owner_hdrs)
    assert share_res.status_code == 200
    token1 = share_res.json()["share_token"]
    assert share_res.json()["is_public"] is True
    assert token1

    # Public read works cleanly without exposing user_id or email
    info_res = client.get(f"/api/public/share/{token1}")
    assert info_res.status_code == 200
    info_json = info_res.json()
    assert info_json["name"] == "Shareable API"
    assert "user_id" not in info_json
    assert "email" not in info_json

    pub_graph = client.get(f"/api/public/share/{token1}/graph")
    assert pub_graph.status_code == 200
    assert any(n.get("data", {}).get("name") == "hello" for n in pub_graph.json()["nodes"])

    # Rotating invalidates old token
    rot_res = client.post(f"/api/projects/{project_id}/share", json={"rotate": True}, headers=owner_hdrs)
    assert rot_res.status_code == 200
    token2 = rot_res.json()["share_token"]
    assert token2 != token1
    assert client.get(f"/api/public/share/{token1}/graph").status_code == 404
    assert client.get(f"/api/public/share/{token2}/graph").status_code == 200

    # Revoking disables public access completely
    rev_res = client.delete(f"/api/projects/{project_id}/share", headers=owner_hdrs)
    assert rev_res.status_code == 200
    assert rev_res.json()["is_public"] is False
    assert client.get(f"/api/public/share/{token2}/graph").status_code == 404
