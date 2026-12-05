"""The busy check emails the admins at 100 people at once, leaves out
ended and idle sessions, and says only the count (owner, December 5, 2026)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import update

from app.config import get_settings
from app.db import get_session_factory
from app.jobs import busy_check
from app.models.session import Session
from app.services import ops_alerts
from tests.auth_flow import new_client, outbox, sign_up
from tests.webauthn_fake import FakeAuthenticator


@pytest.fixture(autouse=True)
def _admins(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(get_settings(), "admin_emails", ["ops@example.com"])
    ops_alerts.reset_for_tests()
    outbox().clear()
    yield
    ops_alerts.reset_for_tests()


def _people(n: int, tag: str) -> None:
    for i in range(n):
        sign_up(new_client(), f"busy-{tag}-{i}@example.com", FakeAuthenticator())


def test_counts_people_in_use_in_the_last_five_minutes_and_emails_only_the_count(migrated) -> None:
    now = datetime.now(UTC)
    with get_session_factory()() as db:
        before = busy_check.active_now(db, now)
    _people(3, "a")
    outbox().clear()  # the sign-up codes
    with get_session_factory()() as db:
        assert busy_check.active_now(db, now) == before + 3
        assert busy_check.check(db, now=now, busy_at=before + 4) == before + 3
    assert outbox() == []  # under the line: nothing sent
    with get_session_factory()() as db:
        assert busy_check.check(db, now=now, busy_at=before + 3) == before + 3
    [mail] = outbox()
    assert mail.to == "ops@example.com"
    assert mail.subject == "Qash notice: busy"
    assert f"{before + 3} people used the app in the last 5 minutes" in mail.text
    assert "busy-a-" not in mail.text and "@example.com" not in mail.text
    # One an hour at most.
    with get_session_factory()() as db:
        busy_check.check(db, now=now, busy_at=1)
    assert len(outbox()) == 1


def test_idle_and_ended_sessions_are_left_out(migrated) -> None:
    now = datetime.now(UTC)
    with get_session_factory()() as db:
        db.execute(update(Session).values(last_seen_at=now - timedelta(minutes=6)))
        db.commit()
        assert busy_check.active_now(db, now) == 0
        db.execute(update(Session).values(last_seen_at=now, revoked_at=now))
        db.commit()
        assert busy_check.active_now(db, now) == 0
        db.execute(update(Session).values(revoked_at=None, expires_at=now - timedelta(seconds=1)))
        db.commit()
        assert busy_check.active_now(db, now) == 0
