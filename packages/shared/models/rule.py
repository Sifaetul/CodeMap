import uuid
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.sql import func
from packages.shared.database import Base


class ArchitectureRule(Base):
    __tablename__ = "architecture_rules"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name = Column(String(120), nullable=False)
    rule_type = Column(String(32), nullable=False, default="forbidden_edge")
    source_pattern = Column(String(255), nullable=True)
    target_pattern = Column(String(255), nullable=True)
    threshold = Column(Integer, nullable=True)
    severity = Column(String(16), nullable=False, default="error")
    enabled = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
