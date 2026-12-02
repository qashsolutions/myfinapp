"""tester_passes: known people the admin invites to try Qash free (December 1, 2026)

Revision ID: 0052
Revises: 0051
Create Date: 2026-12-01

Written by hand from app/models/billing.py TesterPass (invariant 128). A new table only, so the
build before this one keeps running on it (invariant 31).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0052"
down_revision = "0051"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "tester_passes",
        sa.Column("id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("email_hash", sa.String(length=64), nullable=False),
        sa.Column("invited_by", sa.Uuid(), nullable=True),
        sa.Column("claimed_by", sa.Uuid(), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("agreed_version", sa.String(length=32), nullable=True),
        sa.Column("agreed_text", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(
            ["invited_by"],
            ["users.id"],
            name=op.f("fk_tester_passes_invited_by_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["claimed_by"],
            ["users.id"],
            name=op.f("fk_tester_passes_claimed_by_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_tester_passes")),
    )
    op.create_index(
        op.f("ix_tester_passes_email_hash"), "tester_passes", ["email_hash"], unique=False
    )
    op.create_index(
        op.f("ix_tester_passes_claimed_by"), "tester_passes", ["claimed_by"], unique=False
    )
    op.create_index(
        "ix_tester_passes_live_inbox",
        "tester_passes",
        ["email_hash"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table("tester_passes")
