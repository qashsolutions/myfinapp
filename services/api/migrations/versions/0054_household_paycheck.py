"""household_blobs.kind takes "paycheck" (December 7, 2026)

Revision ID: 0054
Revises: 0053
Create Date: 2026-12-07

Paycheck Together: a member who turns on "Share my paycheck" sends their paychecks as one more
ciphertext blob under the household key. Only the CHECK widens, so the build before this one
keeps running (invariant 31).
"""

from __future__ import annotations

from alembic import op

revision = "0054"
down_revision = "0053"
branch_labels = None
depends_on = None

OLD = "kind IN ('jars', 'summary')"
NEW = "kind IN ('jars', 'summary', 'paycheck')"


def upgrade() -> None:
    op.drop_constraint(op.f("ck_household_blobs_kind"), "household_blobs", type_="check")
    op.create_check_constraint(op.f("ck_household_blobs_kind"), "household_blobs", NEW)


def downgrade() -> None:
    op.execute("DELETE FROM household_blobs WHERE kind = 'paycheck'")
    op.drop_constraint(op.f("ck_household_blobs_kind"), "household_blobs", type_="check")
    op.create_check_constraint(op.f("ck_household_blobs_kind"), "household_blobs", OLD)
