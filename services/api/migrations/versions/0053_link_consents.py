"""link_consents, and a one-year permission per bank (December 6, 2026)

Revision ID: 0053
Revises: 0052
Create Date: 2026-12-06

Written by hand from app/models/linking.py LinkConsent and the new BankConnection and
LinkSession columns. Existing connections start their year from their link date. New columns
only, all with defaults or nullable, so the build before this one keeps running (invariant 31).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0053"
down_revision = "0052"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "link_consents",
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
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("version", sa.String(length=16), nullable=False),
        sa.Column("terms_text", sa.Text(), nullable=False),
        sa.Column("agreed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ip_hash", sa.String(length=64), nullable=True),
        sa.Column("institution_name", sa.String(length=120), nullable=True),
        sa.CheckConstraint("kind IN ('link', 'renew')", name=op.f("ck_link_consents_kind")),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_link_consents_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_link_consents")),
    )
    op.create_index(op.f("ix_link_consents_user_id"), "link_consents", ["user_id"])
    op.add_column(
        "bank_connections",
        sa.Column(
            "authorized_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.execute("UPDATE bank_connections SET authorized_at = created_at")
    op.add_column("bank_connections", sa.Column("consent_id", sa.Uuid(), nullable=True))
    op.add_column(
        "bank_connections",
        sa.Column("renew_noticed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_foreign_key(
        op.f("fk_bank_connections_consent_id_link_consents"),
        "bank_connections",
        "link_consents",
        ["consent_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column("link_sessions", sa.Column("consent_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_link_sessions_consent_id_link_consents"),
        "link_sessions",
        "link_consents",
        ["consent_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("fk_link_sessions_consent_id_link_consents"), "link_sessions", type_="foreignkey"
    )
    op.drop_column("link_sessions", "consent_id")
    op.drop_constraint(
        op.f("fk_bank_connections_consent_id_link_consents"),
        "bank_connections",
        type_="foreignkey",
    )
    op.drop_column("bank_connections", "renew_noticed_at")
    op.drop_column("bank_connections", "consent_id")
    op.drop_column("bank_connections", "authorized_at")
    op.drop_index(op.f("ix_link_consents_user_id"), table_name="link_consents")
    op.drop_table("link_consents")
