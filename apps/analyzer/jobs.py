import uuid
from datetime import datetime, timezone

from packages.shared.database import SessionLocal
from packages.shared.models import AnalysisJob
from packages.shared.utils.workspace import WORKSPACES_ROOT, cleanup_workspace, is_within_directory
from apps.analyzer.pipeline import run_analysis_pipeline


def run_analysis_job(job_id: str, snapshot_id: str, workspace_dir: str):
    """Run one analysis job end to end and record its status.

    Shared by the Celery worker and by the API's inline mode (ANALYSIS_MODE=inline).
    """
    db = SessionLocal()
    job = None
    try:
        job = db.query(AnalysisJob).filter(AnalysisJob.id == uuid.UUID(str(job_id))).first()
        if not job:
            return

        job.status = "RUNNING"
        job.started_at = datetime.now(timezone.utc)
        db.commit()

        run_analysis_pipeline(db, snapshot_id, workspace_dir, job)

        job.status = "COMPLETED"
        job.progress = "100%"
        job.completed_at = datetime.now(timezone.utc)
        db.commit()
    except Exception as e:
        db.rollback()
        if job is not None:
            job.status = "FAILED"
            job.error_message = str(e)
            db.commit()
    finally:
        db.close()
        if workspace_dir and is_within_directory(workspace_dir, WORKSPACES_ROOT):
            cleanup_workspace(snapshot_id)
