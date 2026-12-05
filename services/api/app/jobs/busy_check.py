"""Tell the admins when the app gets busy (owner decision, December 5, 2026): the API runs well up
to about 150–200 people at the same time, so at 100 the owner wants a heads-up to scale.

Every minute `jobs-loop` counts the people whose app was in use in the last 5 minutes (a
session's `last_seen_at`, which only foreground use moves) and, at `BUSY_AT` or more, emails the
admins through `ops_alerts.notice`: the count and the line, never who. At most one an hour.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session as DbSession

from app.models.session import Session

BUSY_AT = 100  # people at the same time (owner, December 5, 2026)
WINDOW = timedelta(minutes=5)


def active_now(db: DbSession, now: datetime) -> int:
    """People (not devices) with a live session used in the last `WINDOW`."""
    return (
        db.scalar(
            select(func.count(func.distinct(Session.user_id))).where(
                Session.revoked_at.is_(None),
                Session.expires_at > now,
                Session.last_seen_at >= now - WINDOW,
            )
        )
        or 0
    )


def check(db: DbSession, *, now: datetime | None = None, busy_at: int = BUSY_AT) -> int:
    """Count, and email the admins when it reaches the line. Returns the count."""
    from app.services.ops_alerts import notice  # noqa: PLC0415 - light imports

    now = now or datetime.now(UTC)
    count = active_now(db, now)
    if count >= busy_at:
        notice(
            "busy",
            "people using the app",
            f"{count} people used the app in the last 5 minutes (the line is {busy_at}). "
            "The API handles about 150 to 200 at once; time to add a node.",
        )
    return count
