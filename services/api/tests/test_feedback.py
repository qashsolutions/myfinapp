"""Send feedback (owner decision, December 1, 2026; invariant 129): a signed-in person's own
words go to the admins by email, with who, where and on what; nothing is kept."""

import uuid

import pytest
from sqlalchemy import text

from app.config import get_settings
from app.db import get_session_factory
from tests.auth_flow import new_client, outbox
from tests.test_billing import member


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    saved = get_settings().admin_emails
    get_settings().admin_emails = ["owner@example.com", "second@example.com"]
    yield
    get_settings().admin_emails = saved


def test_feedback_reaches_every_admin_with_where_it_came_from() -> None:
    client, _ = member("fb")
    words = f"The Check card text is cut off {uuid.uuid4().hex[:6]}"
    r = client.post("/api/feedback", json={"text": words, "screen": "/money"})
    assert r.status_code == 204, r.text
    sent = [m for m in outbox() if m.subject.startswith("Qash feedback")]
    assert {m.to for m in sent} == {"owner@example.com", "second@example.com"}
    rows = dict(sent[0].rows)
    assert rows["Screen"] == "/money" and "@example.com" in rows["From"]
    assert words in sent[0].text


def test_nothing_is_kept() -> None:
    client, _ = member("fbkeep")
    marker = f"zzmarker{uuid.uuid4().hex}"
    assert client.post("/api/feedback", json={"text": marker, "screen": "/"}).status_code == 204
    with get_session_factory()() as db:
        cols = db.execute(
            text(
                "SELECT table_name, column_name FROM information_schema.columns "
                "WHERE table_schema = 'public' "
                "AND data_type IN ('text', 'character varying')"
            )
        ).all()
        for table, col in cols:
            found = db.execute(
                text(f'SELECT 1 FROM "{table}" WHERE "{col}" LIKE :m LIMIT 1'),  # noqa: S608
                {"m": f"%{marker}%"},
            ).first()
            assert found is None, f"{table}.{col} kept the feedback"


def test_needs_a_session_words_and_a_plain_path() -> None:
    assert new_client().post("/api/feedback", json={"text": "hi"}).status_code == 401
    client, _ = member("fbbad")
    assert client.post("/api/feedback", json={"text": "   "}).status_code == 422
    assert client.post("/api/feedback", json={"text": "x" * 1001}).status_code == 422
    r = client.post("/api/feedback", json={"text": "hi", "screen": "/money?amount=5"})
    assert r.status_code == 422


def test_without_an_admin_it_says_so() -> None:
    get_settings().admin_emails = []
    client, _ = member("fbnone")
    r = client.post("/api/feedback", json={"text": "hello"})
    assert (r.status_code, r.json()["detail"]) == (503, "feedback_unavailable")


def test_ten_an_hour_per_device() -> None:
    client, _ = member("fblimit")
    codes = [client.post("/api/feedback", json={"text": f"n{i}"}).status_code for i in range(11)]
    assert codes[:10] == [204] * 10 and codes[10] == 429
