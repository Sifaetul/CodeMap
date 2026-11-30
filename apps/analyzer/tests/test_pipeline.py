import pytest
import tempfile
import os
import uuid
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from packages.shared.database import Base
from packages.shared.models import (
    AnalysisJob, File, CodeEntity, Dependency, CallRelationship, AnalysisFinding
)
from apps.analyzer.pipeline import run_analysis_pipeline

SQLALCHEMY_DATABASE_URL = "sqlite:///./test_pipeline.db"
engine = create_engine(SQLALCHEMY_DATABASE_URL, connect_args={"check_same_thread": False})
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)

def test_pipeline_collision_free_and_dependency_persistence():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.makedirs(os.path.join(temp_dir, "utils"), exist_ok=True)
        with open(os.path.join(temp_dir, "utils", "common.py"), "w") as f:
            f.write("""
def execute():
    return "common execute"

def calculate():
    return 42
""")

        os.makedirs(os.path.join(temp_dir, "service"), exist_ok=True)
        with open(os.path.join(temp_dir, "service", "handler.py"), "w") as f:
            f.write("""
from utils.common import execute

def execute():
    return "handler execute"

def process():
    return execute()
""")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)

        assert job.status == "COMPLETED"
        assert job.current_stage == "COMPLETED"

        files = db.query(File).filter(File.snapshot_id == uuid.UUID(snapshot_id)).all()
        assert len(files) == 2

        execute_entities = db.query(CodeEntity).filter(
            CodeEntity.snapshot_id == uuid.UUID(snapshot_id),
            CodeEntity.name == "execute",
            CodeEntity.type == "function"
        ).all()
        assert len(execute_entities) == 2

        dependencies = db.query(Dependency).filter(
            Dependency.snapshot_id == uuid.UUID(snapshot_id)
        ).all()
        assert len(dependencies) >= 1

        db.close()

def test_polyglot_pipeline_python_and_typescript():
    with tempfile.TemporaryDirectory() as temp_dir:
        # Python Backend Service
        os.makedirs(os.path.join(temp_dir, "backend"), exist_ok=True)
        with open(os.path.join(temp_dir, "backend", "api.py"), "w") as f:
            f.write("""
class ApiService:
    def handle_request(self):
        return self.auth()

    def auth(self):
        return True
""")

        # TypeScript Frontend Component
        os.makedirs(os.path.join(temp_dir, "frontend"), exist_ok=True)
        with open(os.path.join(temp_dir, "frontend", "Dashboard.tsx"), "w") as f:
            f.write("""
import React, { useState } from 'react';

export const renderHeader = () => {
    return "Dashboard Header";
};

export default function Dashboard() {
    const title = renderHeader();
    return title;
}
""")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)

        # 1. Verify Polyglot Files
        files = db.query(File).filter(File.snapshot_id == uuid.UUID(snapshot_id)).all()
        lang_by_path = {f.path: f.language for f in files}
        assert lang_by_path["backend/api.py"] == "python"
        assert lang_by_path["frontend/Dashboard.tsx"] == "typescript"

        # 2. Verify Polyglot Entities
        entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == uuid.UUID(snapshot_id)).all()
        ent_names = [e.name for e in entities]
        assert "ApiService" in ent_names
        assert "Dashboard" in ent_names
        assert "renderHeader" in ent_names

        # 3. Verify Analysis Findings
        findings = db.query(AnalysisFinding).filter(
            AnalysisFinding.snapshot_id == uuid.UUID(snapshot_id)
        ).all()
        # Some findings should be detected (e.g. dead code for uncalled entities)
        assert len(findings) >= 1

        db.close()


def test_pipeline_resolves_relative_and_alias_ts_imports():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.makedirs(os.path.join(temp_dir, "src", "components"), exist_ok=True)
        os.makedirs(os.path.join(temp_dir, "src", "lib"), exist_ok=True)

        with open(os.path.join(temp_dir, "src", "lib", "trie.ts"), "w") as f:
            f.write("export function searchTrie() { return []; }\n")

        with open(os.path.join(temp_dir, "src", "components", "Search.tsx"), "w") as f:
            f.write("import { searchTrie } from '../lib/trie';\nexport function Search() { return searchTrie(); }\n")

        with open(os.path.join(temp_dir, "src", "page.tsx"), "w") as f:
            f.write("import { Search } from '@/components/Search';\nexport default function Page() { return Search(); }\n")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)
        deps = db.query(Dependency).filter(Dependency.snapshot_id == uuid.UUID(snapshot_id)).all()
        # Both ../lib/trie and @/components/Search must resolve into module Dependency edges
        assert len(deps) >= 2
        db.close()


def test_pipeline_skips_db_content_above_max_stored_bytes():
    from apps.analyzer.pipeline import MAX_STORED_FILE_BYTES

    with tempfile.TemporaryDirectory() as temp_dir:
        big_py = os.path.join(temp_dir, "generated_big.py")
        padding = "# " + ("x" * (MAX_STORED_FILE_BYTES + 2048))
        with open(big_py, "w", encoding="utf-8") as f:
            f.write(f"def keep_working():\n    return 1\n{padding}\n")

        with open(os.path.join(temp_dir, "small.py"), "w", encoding="utf-8") as f:
            f.write("def tiny():\n    return 2\n")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)
        assert job.status == "COMPLETED"

        big_rec = db.query(File).filter(
            File.snapshot_id == uuid.UUID(snapshot_id),
            File.path == "generated_big.py",
        ).first()
        small_rec = db.query(File).filter(
            File.snapshot_id == uuid.UUID(snapshot_id),
            File.path == "small.py",
        ).first()
        assert big_rec is not None and big_rec.content is None
        assert small_rec is not None and small_rec.content is not None
        db.close()


def test_pipeline_disambiguates_same_file_class_methods():
    with tempfile.TemporaryDirectory() as temp_dir:
        with open(os.path.join(temp_dir, "services.py"), "w", encoding="utf-8") as f:
            f.write("""
class Alpha:
    def process(self):
        return self.run()

    def run(self):
        return 1

class Beta:
    def run(self):
        return 2
""")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)
        assert job.status == "COMPLETED"

        alpha_cls = db.query(CodeEntity).filter(
            CodeEntity.snapshot_id == uuid.UUID(snapshot_id),
            CodeEntity.name == "Alpha",
        ).first()
        beta_cls = db.query(CodeEntity).filter(
            CodeEntity.snapshot_id == uuid.UUID(snapshot_id),
            CodeEntity.name == "Beta",
        ).first()
        proc = db.query(CodeEntity).filter(
            CodeEntity.snapshot_id == uuid.UUID(snapshot_id),
            CodeEntity.name == "process",
        ).first()
        alpha_run = db.query(CodeEntity).filter(
            CodeEntity.snapshot_id == uuid.UUID(snapshot_id),
            CodeEntity.parent_id == alpha_cls.id,
            CodeEntity.name == "run",
        ).first()
        beta_run = db.query(CodeEntity).filter(
            CodeEntity.snapshot_id == uuid.UUID(snapshot_id),
            CodeEntity.parent_id == beta_cls.id,
            CodeEntity.name == "run",
        ).first()

        assert alpha_run is not None and beta_run is not None and alpha_run.id != beta_run.id
        rel = db.query(CallRelationship).filter(
            CallRelationship.snapshot_id == uuid.UUID(snapshot_id),
            CallRelationship.caller_id == proc.id,
        ).first()
        assert rel is not None and rel.callee_id == alpha_run.id
        db.close()


def test_pipeline_classifies_test_and_generated_files_and_excludes_tests_from_dead_code():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.makedirs(os.path.join(temp_dir, "src"), exist_ok=True)
        os.makedirs(os.path.join(temp_dir, "tests"), exist_ok=True)

        with open(os.path.join(temp_dir, "src", "core.py"), "w", encoding="utf-8") as f:
            f.write("def unused_helper():\n    return 42\n")

        with open(os.path.join(temp_dir, "tests", "test_core.py"), "w", encoding="utf-8") as f:
            f.write("def test_feature_behavior():\n    assert True\n")

        with open(os.path.join(temp_dir, "src", "bundle.min.js"), "w", encoding="utf-8") as f:
            f.write("function generatedBundle(){return 1;}\n")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)
        assert job.status == "COMPLETED"

        files = {
            f.path: f
            for f in db.query(File).filter(File.snapshot_id == uuid.UUID(snapshot_id)).all()
        }
        assert files["src/core.py"].is_test is False
        assert files["src/core.py"].is_generated is False
        assert files["tests/test_core.py"].is_test is True
        assert files["src/bundle.min.js"].is_generated is True

        dead_descs = [
            f.description
            for f in db.query(AnalysisFinding).filter(
                AnalysisFinding.snapshot_id == uuid.UUID(snapshot_id),
                AnalysisFinding.type == "DEAD_CODE",
            ).all()
        ]
        assert any("unused_helper" in d for d in dead_descs)
        assert not any("test_feature_behavior" in d for d in dead_descs)
        assert not any("generatedBundle" in d for d in dead_descs)
        db.close()


def test_pipeline_discovers_api_endpoints_and_database_entities():
    from packages.shared.models import ApiEndpoint, DatabaseEntity

    with tempfile.TemporaryDirectory() as temp_dir:
        os.makedirs(os.path.join(temp_dir, "backend"), exist_ok=True)
        os.makedirs(os.path.join(temp_dir, "web", "app", "api", "health"), exist_ok=True)

        with open(os.path.join(temp_dir, "backend", "models.py"), "w", encoding="utf-8") as f:
            f.write("""
class OrderRecord(Base):
    __tablename__ = "orders"
    id = Column(String)
""")

        with open(os.path.join(temp_dir, "backend", "routes.py"), "w", encoding="utf-8") as f:
            f.write("""
router = APIRouter(prefix="/api/orders")

@router.get("/{order_id}")
async def get_order(order_id: str):
    return {"id": order_id}
""")

        with open(os.path.join(temp_dir, "web", "app", "api", "health", "route.ts"), "w", encoding="utf-8") as f:
            f.write("export async function GET() { return Response.json({ ok: true }); }\n")

        db = TestingSessionLocal()
        snapshot_id = str(uuid.uuid4())
        job = AnalysisJob(id=uuid.uuid4(), snapshot_id=uuid.UUID(snapshot_id), status="PENDING")
        db.add(job)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, temp_dir, job)
        assert job.status == "COMPLETED"

        endpoints = db.query(ApiEndpoint).filter(ApiEndpoint.snapshot_id == uuid.UUID(snapshot_id)).all()
        routes = {(e.method, e.route, e.framework) for e in endpoints}
        assert ("GET", "/api/orders/{order_id}", "fastapi") in routes
        assert ("GET", "/api/health", "nextjs") in routes

        models = db.query(DatabaseEntity).filter(DatabaseEntity.snapshot_id == uuid.UUID(snapshot_id)).all()
        assert any(m.name == "orders" and m.type == "Model" for m in models)

        # Endpoint handler should not be flagged as dead code
        dead_descs = [
            f.description
            for f in db.query(AnalysisFinding).filter(
                AnalysisFinding.snapshot_id == uuid.UUID(snapshot_id),
                AnalysisFinding.type == "DEAD_CODE",
            ).all()
        ]
        assert not any("get_order" in d for d in dead_descs)
        db.close()
