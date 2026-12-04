"""Tests for Security & Auth Exposure Audit Lens."""
import uuid
from packages.shared.models import (
    ApiEndpoint,
    CodeEntity,
    File,
    Repository,
    RepositorySnapshot,
)


def _auth_header(client, email: str, password: str = "StrongPass123!"):
    client.post("/api/auth/register", json={"email": email, "password": password})
    res = client.post("/api/auth/login", data={"username": email, "password": password})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_security_audit_detects_exposures_and_masks_secrets(client, db):
    owner_hdrs = _auth_header(client, "sec_owner@example.com")
    other_hdrs = _auth_header(client, "sec_other@example.com")

    proj_id = client.post("/api/projects", json={"name": "Security Audit Demo"}, headers=owner_hdrs).json()["id"]
    repo = Repository(project_id=uuid.UUID(proj_id), url="zip://sec.zip", source_type="zip")
    db.add(repo)
    db.flush()
    snap = RepositorySnapshot(repository_id=repo.id, commit_hash="v1")
    db.add(snap)
    db.flush()

    secret_val = "live_super_secret_" + "987654321"
    vulnerable_src = (
        f'JWT_SECRET = "{secret_val}"\n'
        'def unsafe_lookup(user_input, conn):\n'
        '    conn.execute(f"SELECT * FROM users WHERE name = \'{user_input}\'")\n'
        '    return eval(user_input)\n'
        '@app.delete("/api/admin/nuke")\n'
        'def delete_all_records():\n'
        '    return {"deleted": True}\n'
        '@app.post("/api/safe")\n'
        'def safe_action(user=Depends(require_auth)):\n'
        '    return {"ok": True}\n'
    )
    f = File(snapshot_id=snap.id, path="app/unsafe_routes.py", language="python", content=vulnerable_src)
    db.add(f)
    db.flush()

    fn_lookup = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="unsafe_lookup", type="function", start_line=2, end_line=4)
    fn_nuke = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="delete_all_records", type="function", start_line=6, end_line=7)
    fn_safe = CodeEntity(snapshot_id=snap.id, file_id=f.id, name="safe_action", type="function", start_line=9, end_line=10)
    db.add_all([fn_lookup, fn_nuke, fn_safe])
    db.flush()
    db.add_all([
        ApiEndpoint(snapshot_id=snap.id, entity_id=fn_nuke.id, method="DELETE", route="/api/admin/nuke", framework="fastapi"),
        ApiEndpoint(snapshot_id=snap.id, entity_id=fn_safe.id, method="POST", route="/api/safe", framework="fastapi"),
    ])
    db.commit()

    # Non-owner isolated
    assert client.get(f"/api/analysis/projects/{proj_id}/security", headers=other_hdrs).status_code == 404

    res = client.get(f"/api/analysis/projects/{proj_id}/security", headers=owner_hdrs)
    assert res.status_code == 200
    body = res.json()
    assert body["counts"]["critical"] >= 2
    assert body["counts"]["high"] >= 2
    assert body["grade"] in ("D", "F")

    rule_ids = {fnd["rule_id"] for fnd in body["findings"]}
    assert "HARDCODED_SECRET" in rule_ids
    assert "SQL_INJECTION_RISK" in rule_ids
    assert "UNSAFE_EXECUTION" in rule_ids
    assert "UNPROTECTED_MUTATION_ROUTE" in rule_ids

    # Safe authenticated endpoint must NOT be flagged
    unprotected_titles = [fnd["title"] for fnd in body["findings"] if fnd["rule_id"] == "UNPROTECTED_MUTATION_ROUTE"]
    assert all("/api/safe" not in t for t in unprotected_titles)
    assert any("/api/admin/nuke" in t for t in unprotected_titles)

    # Full secret literal must NEVER leak in any serialized field
    serialized = str(body)
    assert secret_val not in serialized
    assert "****" in serialized

    # Folder and file rollups present
    assert f"file-{f.id}" in body["node_security"]
    assert "folder-app" in body["node_security"]
