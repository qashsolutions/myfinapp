"""debt_growing: a card's balance growing joins the alert types (November 30, 2026)

Revision ID: 0050
Revises: 0049
Create Date: 2026-11-30

Written by hand from app/models/notification.py. The type CHECK constraints on
notification_prefs and alert_schedule gain `debt_growing`; its key is
`debt:<YYYY-MM>:<16-letter tag>`: a month and a tag the device made, never the card or an
amount. A wider check only, so the build before this one keeps running on it (invariant 31).
"""

from __future__ import annotations

from alembic import op

revision = "0050"
down_revision = "0049"
branch_labels = None
depends_on = None

BEFORE = (
    "upcoming_expense",
    "shortfall_risk",
    "challenge_checkin",
    "goal_behind_pace",
    "milestone_reached",
    "group_activity",
    "weekly_recap",
    "budget_pace",
    "split_activity",
)
AFTER = (*BEFORE, "debt_growing")
TABLES = ("notification_prefs", "alert_schedule")


def _one_of(values: tuple[str, ...]) -> str:
    return f"type IN ({', '.join(repr(v) for v in values)})"


def _set(values: tuple[str, ...]) -> None:
    for table in TABLES:
        op.drop_constraint(op.f(f"ck_{table}_type"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_type"), table, _one_of(values))


def upgrade() -> None:
    _set(AFTER)


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"DELETE FROM {table} WHERE type = 'debt_growing'")
    _set(BEFORE)
