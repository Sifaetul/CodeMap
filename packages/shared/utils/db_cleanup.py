from typing import Iterable, Optional
from sqlalchemy.orm import Session

from packages.shared.models import (
    AnalysisFinding,
    AnalysisJob,
    ApiEndpoint,
    ArchitectureComponent,
    ArchitectureRelationship,
    ArchitectureRule,
    AuditLog,
    CallRelationship,
    ChatMessage,
    ChatSession,
    ClassEntity,
    CodeEntity,
    DatabaseEntity,
    DatabaseReference,
    Dependency,
    File,
    FunctionEntity,
    GitCommit,
    GitFileChange,
    Module,
    Project,
    Repository,
    RepositorySnapshot,
    TestEntity,
    TestReference,
)


def delete_snapshot_records(
    db: Session,
    snapshot_ids: Iterable,
    project_id: Optional[object] = None,
) -> None:
    """Delete all snapshot-scoped graph, finding, and chat records in leaf-to-parent order.

    Explicitly purges child rows so deletes leave zero orphans even when the
    database backend (e.g. SQLite without FK pragmas) does not enforce ON DELETE CASCADE.
    """
    snap_list = list(snapshot_ids)

    chat_query = db.query(ChatSession.id)
    if snap_list and project_id is not None:
        chat_query = chat_query.filter(
            (ChatSession.snapshot_id.in_(snap_list)) | (ChatSession.project_id == project_id)
        )
    elif snap_list:
        chat_query = chat_query.filter(ChatSession.snapshot_id.in_(snap_list))
    elif project_id is not None:
        chat_query = chat_query.filter(ChatSession.project_id == project_id)
    else:
        return

    chat_session_ids = [row[0] for row in chat_query.all()]
    if chat_session_ids:
        db.query(ChatMessage).filter(ChatMessage.session_id.in_(chat_session_ids)).delete(
            synchronize_session=False
        )
        db.query(ChatSession).filter(ChatSession.id.in_(chat_session_ids)).delete(
            synchronize_session=False
        )

    if not snap_list:
        return

    commit_ids = [
        row[0]
        for row in db.query(GitCommit.id).filter(GitCommit.snapshot_id.in_(snap_list)).all()
    ]
    if commit_ids:
        db.query(GitFileChange).filter(GitFileChange.commit_id.in_(commit_ids)).delete(
            synchronize_session=False
        )
    db.query(GitCommit).filter(GitCommit.snapshot_id.in_(snap_list)).delete(
        synchronize_session=False
    )

    for model in (
        ArchitectureRelationship,
        ArchitectureComponent,
        TestReference,
        TestEntity,
        DatabaseReference,
        DatabaseEntity,
        ApiEndpoint,
        AnalysisFinding,
        CallRelationship,
        Dependency,
    ):
        db.query(model).filter(model.snapshot_id.in_(snap_list)).delete(
            synchronize_session=False
        )

    entity_ids = [
        row[0]
        for row in db.query(CodeEntity.id).filter(CodeEntity.snapshot_id.in_(snap_list)).all()
    ]
    if entity_ids:
        for sub_model in (Module, ClassEntity, FunctionEntity):
            db.query(sub_model).filter(sub_model.id.in_(entity_ids)).delete(
                synchronize_session=False
            )

    db.query(CodeEntity).filter(CodeEntity.snapshot_id.in_(snap_list)).delete(
        synchronize_session=False
    )
    db.query(File).filter(File.snapshot_id.in_(snap_list)).delete(
        synchronize_session=False
    )
    db.query(AnalysisJob).filter(AnalysisJob.snapshot_id.in_(snap_list)).delete(
        synchronize_session=False
    )
    db.query(RepositorySnapshot).filter(RepositorySnapshot.id.in_(snap_list)).delete(
        synchronize_session=False
    )


def delete_project_records(db: Session, project: Project) -> list[str]:
    """Delete a project and all transitive child rows; return string snapshot IDs for disk cleanup."""
    repo_ids = [
        row[0]
        for row in db.query(Repository.id).filter(Repository.project_id == project.id).all()
    ]
    snapshot_ids = []
    if repo_ids:
        snapshot_ids = [
            row[0]
            for row in db.query(RepositorySnapshot.id)
            .filter(RepositorySnapshot.repository_id.in_(repo_ids))
            .all()
        ]

    db.query(AuditLog).filter(AuditLog.project_id == project.id).update(
        {AuditLog.project_id: None}, synchronize_session=False
    )
    db.query(ArchitectureRule).filter(ArchitectureRule.project_id == project.id).delete(
        synchronize_session=False
    )
    delete_snapshot_records(db, snapshot_ids, project_id=project.id)
    if repo_ids:
        db.query(Repository).filter(Repository.id.in_(repo_ids)).delete(
            synchronize_session=False
        )
    db.query(Project).filter(Project.id == project.id).delete(synchronize_session=False)
    db.commit()
    return [str(sid) for sid in snapshot_ids]
