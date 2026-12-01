"""otp_codes.purpose: one live code per address and purpose (December 1, 2026)

Revision ID: 0051
Revises: 0050
Create Date: 2026-12-01

Written by hand from app/models/otp_code.py. Found in the pen test: with one live code per
address, a deletion code asked for on the public page retired a sign-in code in use. Existing
rows read as sign_in (codes live 10 minutes, so an in-flight deletion or email-change code
asked for before this simply has to be asked for again). A new column with a default only, so
the build before this one keeps running on it (invariant 31).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "otp_codes",
        sa.Column("purpose", sa.String(length=80), nullable=False, server_default="sign_in"),
    )


def downgrade() -> None:
    op.drop_column("otp_codes", "purpose")
