"""Tests for Guided 5-Minute Codebase Onboarding Tour endpoints."""


def _auth_header(client, email: str, password: str = "StrongPass123!"):
    client.post("/api/auth/register", json={"email": email, "password": password})
    res = client.post("/api/auth/login", data={"username": email, "password": password})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_demo_onboarding_tour_chapters_and_valid_node_ids(client):
    res = client.get("/api/public/share/demo/onboarding-tour")
    assert res.status_code == 200
    body = res.json()
    assert body["project_name"] == "CodeAtlas Commerce Engine (Demo)"
    assert body["estimated_minutes"] >= 3
    chapters = body["chapters"]
    assert len(chapters) >= 4
    categories = [c["category"] for c in chapters]
    assert "OVERVIEW" in categories
    assert "ENTRYPOINT" in categories
    assert "CORE HUB" in categories
    assert "DATABASE" in categories

    # Every node_id in the tour should exist in the live graph
    graph = client.get("/api/public/share/demo/graph").json()
    graph_ids = {n["id"] for n in graph["nodes"]} | {"project-root"}
    for ch in chapters:
        assert ch["node_id"] in graph_ids
        assert ch["ai_prompt"]
        assert ch["explanation"]


def test_onboarding_tour_empty_snapshot_and_isolation(client):
    owner_hdrs = _auth_header(client, "tour_owner@example.com")
    other_hdrs = _auth_header(client, "tour_other@example.com")

    proj_id = client.post("/api/projects", json={"name": "Empty Repo"}, headers=owner_hdrs).json()["id"]
    assert client.get(f"/api/projects/{proj_id}/onboarding-tour", headers=other_hdrs).status_code == 404

    empty_res = client.get(f"/api/projects/{proj_id}/onboarding-tour", headers=owner_hdrs)
    assert empty_res.status_code == 200
    assert empty_res.json()["chapters"] == []
