import io
import os
import zipfile
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from apps.api.main import app, limiter
from apps.api.core.deps import get_db
from apps.api.routes.auth import limiter as auth_limiter
from apps.analyzer.pipeline import run_analysis_pipeline
from packages.shared.database import Base
from packages.shared.models import AnalysisJob, Repository, RepositorySnapshot

limiter.enabled = False
auth_limiter.enabled = False


def test_full_architecture_archaeology_workflow(tmp_path):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)

    # 1. Auth & Project Creation
    client.post("/api/auth/register", json={"email": "e2e@example.com", "password": "password123"})
    token = client.post(
        "/api/auth/login", data={"username": "e2e@example.com", "password": "password123"}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    proj = client.post("/api/projects", headers=headers, json={"name": "E2E Atlas", "description": "Flow test"}).json()
    project_id = proj["id"]

    # 2. Prepare a multi-file polyglot sample workspace
    ws = tmp_path / "repo"
    (ws / "core").mkdir(parents=True)
    (ws / "core" / "crypto.py").write_text(
        "def verify_secret_token(raw_value):\n    # Validates HMAC signature\n    return bool(raw_value)\n"
    )
    (ws / "app.py").write_text(
        "from core.crypto import verify_secret_token\n\ndef handle_login(tok):\n    return verify_secret_token(tok)\n"
    )

    db = TestingSessionLocal()
    repo = Repository(project_id=__import__("uuid").UUID(project_id), url="e2e.zip", source_type="zip")
    db.add(repo)
    db.commit()
    snap = RepositorySnapshot(repository_id=repo.id)
    db.add(snap)
    db.commit()
    job = AnalysisJob(snapshot_id=snap.id, status="RUNNING", progress="10%")
    db.add(job)
    db.commit()

    run_analysis_pipeline(db, str(snap.id), str(ws), job)
    assert job.status == "COMPLETED"
    db.close()

    # 3. Verify Graph, Summary, Snapshots, Search, Impact, Chat & ZIP Download
    graph = client.get(f"/api/projects/{project_id}/graph", headers=headers).json()
    entity_nodes = [n for n in graph["nodes"] if n["type"] == "custom"]
    target = next(n for n in entity_nodes if n["data"]["name"] == "verify_secret_token")

    impact = client.post(f"/api/projects/{project_id}/entities/{target['id']}/impact", headers=headers).json()
    assert impact["total_impacted"] >= 1
    assert any(n["name"] == "handle_login" for n in impact["impacted_nodes"])

    search_res = client.get(f"/api/projects/{project_id}/search?q=HMAC%20signature", headers=headers).json()
    assert any(r["name"] == "verify_secret_token" for r in search_res["results"])

    chat_res = client.post(
        f"/api/projects/{project_id}/chat",
        headers=headers,
        json={"message": "What depends on this?", "context_entity_id": target["id"]},
    )
    assert chat_res.status_code == 200
    assert "handle_login" in chat_res.json()["reply"]

    zip_res = client.get(f"/api/projects/{project_id}/download", headers=headers)
    assert zip_res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zip_res.content)) as zf:
        assert any(name.endswith("core/crypto.py") for name in zf.namelist())
