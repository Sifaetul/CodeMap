"""add public sharing fields to projects

Revision ID: c8d2e4f6a1b2
Revises: b7c1d2e3f4a5
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'c8d2e4f6a1b2'
down_revision: Union[str, None] = 'b7c1d2e3f4a5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'projects',
        sa.Column('is_public', sa.Boolean(), nullable=False, server_default=sa.text('false')),
    )
    op.add_column('projects', sa.Column('share_token', sa.String(), nullable=True))
    op.create_index('ix_projects_share_token', 'projects', ['share_token'], unique=True)


def downgrade() -> None:
    op.drop_index('ix_projects_share_token', table_name='projects')
    op.drop_column('projects', 'share_token')
    op.drop_column('projects', 'is_public')
