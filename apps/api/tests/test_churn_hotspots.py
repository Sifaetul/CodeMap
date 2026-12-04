"""Tests for Git Churn Hotspots ("Bug Magnet Detector") and GitHub deep-link URLs."""
import os
import subprocess
import tempfile
import shutil

from packages.shared.utils.git import collect_git_churn


def _auth_header(client, email: str, password: str = "StrongPass123!"):
    client.post("/api/auth/register", json={"email": email, "password": password})
    res = client.post("/api/auth/login", data={"username": email, "password": password})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_collect_git_churn_on_temp_repo():
    if shutil.which("git") is None:
        return
    with tempfile.TemporaryDirectory() as tmp:
        def git(*args):
            subprocess.run(["git", "-C", tmp, *args], check=True, capture_output=True, text=True)

        git("init")
        git("config", "user.email", "dev@example.com")
        git("config", "user.name", "Test Dev")

        with open(os.path.join(tmp, "hot.py"), "w") as f:
            f.write("def a(x):\n    if x:\n        return 1\n    return 0\n")
        with open(os.path.join(tmp, "calm.py"), "w") as f:
            f.write("def b():\n    return 42\n")
        git("add", ".")
        git("commit", "-m", "initial commit")

        for idx in range(2):
            with open(os.path.join(tmp, "hot.py"), "a") as f:
                f.write(f"def step_{idx}(v):\n    return v + {idx}\n")
            git("add", "hot.py")
            git("commit", "-m", f"update hot {idx}")

        churn = collect_git_churn(tmp)
        assert churn["head_commit"]
        assert len(churn["commits"]) == 3
        hot_changes = sum(1 for c in churn["commits"] for ch in c["changes"] if ch["path"] == "hot.py")
        calm_changes = sum(1 for c in churn["commits"] for ch in c["changes"] if ch["path"] == "calm.py")
        assert hot_changes == 3
        assert calm_changes == 1


def test_demo_churn_hotspots_and_entity_github_url(client):
    res = client.get("/api/public/share/demo/churn")
    assert res.status_code == 200
    body = res.json()
    assert body["is_git_backed"] is True
    assert body["total_commits"] >= 4
    hotspots = body["hotspots"]
    assert len(hotspots) >= 3
    # order_service.py has highest commits in demo_seed
    assert hotspots[0]["file_path"] == "app/services/order_service.py"
    assert hotspots[0]["commits"] >= 3
    assert hotspots[0]["is_bug_magnet"] is True
    assert hotspots[0]["github_url"].startswith("https://github.com/Sifaetul/CodeMap/blob/")

    # Entity details includes github_url with #L anchor and churn metrics
    graph = client.get("/api/public/share/demo/graph").json()
    create_order_node = next(n for n in graph["nodes"] if n.get("data", {}).get("name") == "create_order")
    ent_res = client.get(f"/api/public/share/demo/entities/{create_order_node['id']}")
    assert ent_res.status_code == 200
    ent_data = ent_res.json()
    assert ent_data["github_url"].startswith("https://github.com/Sifaetul/CodeMap/blob/")
    assert "#L" in ent_data["github_url"]
    assert ent_data["churn"]["commits"] >= 3


def test_churn_endpoint_cross_project_isolation(client):
    owner_hdrs = _auth_header(client, "churn_owner@example.com")
    other_hdrs = _auth_header(client, "churn_other@example.com")
    proj_id = client.post("/api/projects", json={"name": "Private Churn"}, headers=owner_hdrs).json()["id"]

    assert client.get(f"/api/analysis/projects/{proj_id}/churn", headers=other_hdrs).status_code == 404
    ok = client.get(f"/api/analysis/projects/{proj_id}/churn", headers=owner_hdrs)
    assert ok.status_code == 200
    assert ok.json()["hotspots"] == []
