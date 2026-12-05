"""Tests for Auto-Refactor Unified Diff Patch Generator."""


def test_demo_safe_remove_and_decouple_refactor_patches(client):
    graph_res = client.get("/api/public/share/demo/graph")
    assert graph_res.status_code == 200
    nodes = graph_res.json()["nodes"]

    # Find create_order service function (with callers + callee) and legacy_unused_formatter
    create_order = next(
        n for n in nodes
        if n["data"]["name"] == "create_order" or n["data"]["name"].endswith(".create_order")
    )
    legacy_fn = next(
        n for n in nodes
        if n["data"]["name"] == "legacy_unused_formatter" or n["data"]["name"].endswith(".legacy_unused_formatter")
    )

    # Safe remove patch for legacy_unused_formatter removes function block cleanly
    res_legacy = client.post(
        f"/api/public/share/demo/entities/{legacy_fn['id']}/refactor-patch?mode=safe_remove"
    )
    assert res_legacy.status_code == 200, res_legacy.text
    d1 = res_legacy.json()
    assert "--- a/app/utils/token_helper.py" in d1["diff"]
    assert "+++ b/app/utils/token_helper.py" in d1["diff"]
    assert "-def legacy_unused_formatter" in d1["diff"]
    assert "app/utils/token_helper.py" in d1["files_modified"]

    # Safe remove patch for create_order also generates hunks in calling files (orders.py / tests)
    res_co = client.post(
        f"/api/public/share/demo/entities/{create_order['id']}/refactor-patch?mode=safe_remove"
    )
    assert res_co.status_code == 200, res_co.text
    d2 = res_co.json()
    assert len(d2["files_modified"]) >= 2
    assert "--- a/app/services/order_service.py" in d2["diff"]
    assert "--- a/app/api/orders.py" in d2["diff"]

    # Decouple mode emits interface/port wrapper cleanly
    res_dec = client.post(
        f"/api/public/share/demo/entities/{create_order['id']}/refactor-patch?mode=decouple"
    )
    assert res_dec.status_code == 200, res_dec.text
    d3 = res_dec.json()
    assert d3["mode"] == "decouple"
    assert "+class CreateOrderPort:" in d3["diff"]

    # Nested folder paths (both raw / and %2F) + malformed file UUID error handling
    res_folder = client.post(
        "/api/public/share/demo/entities/folder-app/services/refactor-patch?mode=safe_remove"
    )
    assert res_folder.status_code == 200, res_folder.text
    assert "--- a/app/services/order_service.py" in res_folder.json()["diff"]

    res_bad_file = client.post(
        "/api/public/share/demo/entities/file-not-a-uuid/refactor-patch?mode=safe_remove"
    )
    assert res_bad_file.status_code == 400


def test_refactor_patch_ownership_isolation(client):
    client.post("/api/auth/register", json={"email": "patch_a@example.com", "password": "StrongPassword123!"})
    tok_a = client.post("/api/auth/login", data={"username": "patch_a@example.com", "password": "StrongPassword123!"}).json()["access_token"]
    client.post("/api/auth/register", json={"email": "patch_b@example.com", "password": "StrongPassword123!"})
    tok_b = client.post("/api/auth/login", data={"username": "patch_b@example.com", "password": "StrongPassword123!"}).json()["access_token"]

    proj = client.post(
        "/api/projects/",
        json={"name": "Patch Private", "description": "test"},
        headers={"Authorization": f"Bearer {tok_a}"},
    ).json()

    blocked = client.post(
        f"/api/projects/{proj['id']}/entities/project-root/refactor-patch?mode=safe_remove",
        headers={"Authorization": f"Bearer {tok_b}"},
    )
    assert blocked.status_code == 404
