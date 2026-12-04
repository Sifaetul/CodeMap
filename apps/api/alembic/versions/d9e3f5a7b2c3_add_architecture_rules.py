"""add architecture boundary rules table

Revision ID: d9e3f5a7b2c3
Revises: c8d2e4f6a1b2
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'd9e3f5a7b2c3'
down_revision: Union[str, None] = 'c8d2e4f6a1b2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'architecture_rules',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('project_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('rule_type', sa.String(length=32), nullable=False, server_default='forbidden_edge'),
        sa.Column('source_pattern', sa.String(length=255), nullable=True),
        sa.Column('target_pattern', sa.String(length=255), nullable=True),
        sa.Column('threshold', sa.Integer(), nullable=True),
        sa.Column('severity', sa.String(length=16), nullable=False, server_default='error'),
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=True),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_architecture_rules_id', 'architecture_rules', ['id'], unique=False)
    op.create_index('ix_architecture_rules_project_id', 'architecture_rules', ['project_id'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_architecture_rules_project_id', table_name='architecture_rules')
    op.drop_index('ix_architecture_rules_id', table_name='architecture_rules')
    op.drop_table('architecture_rules')
