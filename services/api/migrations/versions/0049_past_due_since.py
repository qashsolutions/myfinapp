"""subscriptions.past_due_since (November 28, 2026)

A renewal whose payment failed keeps the plan while it is retried, for at most 14 days after the
first failed payment (plans.yaml `past_due.days`, invariant 100), whatever the payment
provider's retry settings say. Rows already past due start their clock now.

Revision ID: 0049
Revises: 0048
Create Date: 2026-11-28

Written by hand from app/models/billing.py. A nullable column, so the build before this one keeps
running on it (invariant 31).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0049"
down_revision = "0048"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "subscriptions",
        sa.Column("past_due_since", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute("UPDATE subscriptions SET past_due_since = now() WHERE status = 'past_due'")


def downgrade() -> None:
    op.drop_column("subscriptions", "past_due_since")
