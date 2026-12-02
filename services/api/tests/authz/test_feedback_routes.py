"""Feedback names only its own sender: the From line is the session's account, never one the
body names (invariant 129)."""

import uuid

import pytest

from app.config import get_settings
from tests.auth_flow import new_client, outbox, sign_up
from tests.webauthn_fake import FakeAuthenticator


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    saved = get_settings().admin_emails
    get_settings().admin_emails = ["owner@example.com"]
    yield
    get_settings().admin_emails = saved


def test_feedback_is_always_from_the_signed_in_account() -> None:
    alice = new_client()
    alice_email = f"alice{uuid.uuid4().hex[:8]}@example.com"
    sign_up(alice, alice_email, FakeAuthenticator())
    r = alice.post(
        "/api/feedback",
        json={"text": "hi", "screen": "/", "from_email": "bob@example.com", "user_id": "x"},
    )
    assert r.status_code == 204
    sent = [m for m in outbox() if m.subject.startswith("Qash feedback")][-1]
    assert dict(sent.rows)["From"] == alice_email
