"""Ensure vendor administration tables exist in fresh Alembic deployments

Revision ID: b3c7d8e9f012
Revises: a1f4d9e8c201
Create Date: 2026-12-12 02:05:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

from app.core.database import Base
import app.models.vendor  # noqa: F401  -- ensure metadata registers vendor tables


revision: str = "b3c7d8e9f012"
down_revision: Union[str, None] = "a1f4d9e8c201"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    for tbl_name in ("vendor_users", "clinic_installations", "support_tickets", "remote_support_sessions"):
        if not inspector.has_table(tbl_name):
            Base.metadata.tables[tbl_name].create(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    for tbl_name in ("remote_support_sessions", "support_tickets", "clinic_installations", "vendor_users"):
        if inspector.has_table(tbl_name):
            op.drop_table(tbl_name)
