"""Tests for Private GitHub PAT/Askpass cloning and Branch / PR Architecture Diff Engine."""
import os
import subprocess
import tempfile
import shutil


def _auth_header(client, email: str):
    client.post("/api/auth/register", json={"email": email, "password": "StrongPassword123!"})
    res = client.post("/api/auth/login", data={"username": email, "password": "StrongPassword123!"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_git_validation_and_token_scrubbing():
    from packages.shared.utils.git import _scrub_token, validate_git_ref

    assert validate_git_ref("main") is True
    assert validate_git_ref("feature/checkout-v2") is True
    assert validate_git_ref("-evil-flag") is False
    assert validate_git_ref("a..b") is False
    assert validate_git_ref("branch;rm") is False

    secret = "tok_secret_value_12345"
    assert secret not in _scrub_token(f"remote rejected {secret}", secret)


def test_compare_branch_architecture_detects_breaking_removal_and_new_route():
    from packages.shared.branch_diff import compare_branch_architecture

    if shutil.which("git") is None:
        return

    with tempfile.TemporaryDirectory() as repo_dir:
        def git(*args):
            subprocess.run(["git", "-C", repo_dir, *args], check=True, capture_output=True, text=True)

        git("init", "-b", "main")
        git("config", "user.email", "ci@example.com")
        git("config", "user.name", "CI Bot")

        os.makedirs(os.path.join(repo_dir, "app"), exist_ok=True)
        with open(os.path.join(repo_dir, "app", "service.py"), "w") as f:
            f.write(
                "def legacy_tax(amount):\n"
                "    return amount * 0.1\n\n"
                "def active_fee(amount):\n"
                "    return amount * 0.05\n"
            )
        with open(os.path.join(repo_dir, "app", "routes.py"), "w") as f:
            f.write(
                "from fastapi import APIRouter\n"
                "from app.service import legacy_tax\n\n"
                "router = APIRouter()\n\n"
                "@router.get('/tax')\n"
                "def get_tax():\n"
                "    return legacy_tax(100)\n"
            )
        git("add", ".")
        git("commit", "-m", "base main commit")

        # Branch feature/refactor removes legacy_tax while routes.py still calls it, and adds POST /orders
        git("checkout", "-b", "feature/refactor")
        with open(os.path.join(repo_dir, "app", "service.py"), "w") as f:
            f.write(
                "def active_fee(amount):\n"
                "    if amount > 100:\n"
                "        return amount * 0.08\n"
                "    return amount * 0.05\n"
            )
        with open(os.path.join(repo_dir, "app", "orders.py"), "w") as f:
            f.write(
                "from fastapi import APIRouter\n"
                "router = APIRouter()\n\n"
                "@router.post('/orders')\n"
                "def create_order():\n"
                "    return {'ok': True}\n"
            )
        git("add", ".")
        git("commit", "-m", "feature refactor")

        report = compare_branch_architecture(
            repo_url=repo_dir,
            base_ref="main",
            head_ref="feature/refactor",
            allow_local_repo=True,
        )
        assert report["risk_level"] == "HIGH"
        assert "app/orders.py" in report["added_files"]
        assert any(ep["method"] == "POST" and ep["route"] == "/orders" for ep in report["added_api_routes"])
        assert any(b["name"] == "legacy_tax" for b in report["potential_breaking_removals"])
        assert "## CodeAtlas Architecture Diff:" in report["pr_markdown_comment"]
        assert "Potential Breaking Removals" in report["pr_markdown_comment"]


def test_github_auth_status_and_compare_ref_isolation(client):
    h_owner = _auth_header(client, "branch_owner@example.com")
    h_other = _auth_header(client, "branch_other@example.com")

    st = client.get("/api/auth/github/status")
    assert st.status_code == 200
    assert st.json()["supports_pat"] is True

    proj = client.post(
        "/api/projects/",
        json={"name": "Branch Compare Project", "description": "test"},
        headers=h_owner,
    ).json()

    # Cross-tenant isolation on compare-ref
    blocked = client.post(
        f"/api/projects/{proj['id']}/compare-ref",
        json={"base_ref": "main", "head_ref": "dev", "url": "https://github.com/octocat/Hello-World"},
        headers=h_other,
    )
    assert blocked.status_code == 404

    # Project without any linked GitHub repo returns crisp 400
    missing_url = client.post(
        f"/api/projects/{proj['id']}/compare-ref",
        json={"base_ref": "main", "head_ref": "dev"},
        headers=h_owner,
    )
    assert missing_url.status_code == 400
