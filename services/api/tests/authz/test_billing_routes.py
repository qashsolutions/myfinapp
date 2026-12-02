"""One user's plan is never another's: billing reads are per caller, and only a signed
Stripe event (never a client) can change a subscription."""

import json
import time
import uuid

import pytest

from app.services import stripe_billing
from tests.auth_flow import new_client, outbox, sign_up
from tests.billing_helpers import grant_plan
from tests.webauthn_fake import FakeAuthenticator


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()


def test_plan_is_per_user_and_unsigned_events_change_nothing() -> None:
    alice, bob = new_client(), new_client()
    alice_id = sign_up(alice, f"alice+{uuid.uuid4().hex[:6]}@example.com", FakeAuthenticator())[
        "user"
    ]["id"]
    bob_id = sign_up(bob, f"bob+{uuid.uuid4().hex[:6]}@example.com", FakeAuthenticator())["user"][
        "id"
    ]
    grant_plan(alice_id, "connected")

    assert alice.get("/api/billing").json()["plan"] == "connected"
    assert bob.get("/api/billing").json()["plan"] == "free"
    assert bob.get("/api/billing/entitlements").json()["goals_active_max"] == 2

    # Bob cannot upgrade himself by posting an unsigned "event" naming his own id.
    event = {
        "id": f"evt_{uuid.uuid4().hex}",
        "type": "checkout.session.completed",
        "data": {
            "object": {
                "mode": "subscription",
                "client_reference_id": bob_id,
                "subscription": "sub_forged",
                "customer": "cus_forged",
                "metadata": {"user_id": bob_id, "plan": "connected", "interval": "yearly"},
            }
        },
    }
    payload = json.dumps(event).encode()
    forged = stripe_billing.sign(payload, "not-the-secret", timestamp=int(time.time()))
    r = bob.post("/api/webhooks/stripe", content=payload, headers={"stripe-signature": forged})
    assert r.status_code == 400
    assert bob.post("/api/webhooks/stripe", content=payload).status_code == 400
    assert bob.get("/api/billing").json()["plan"] == "free"
    assert bob.post("/api/billing/portal").status_code == 404  # no customer of his own


def test_a_tester_pass_is_only_its_inboxs_and_only_an_admin_manages_them() -> None:
    """Invariant 128: a pass starts only for the inbox it was made for; the list, invites and
    removals are the admin's, 404 for anyone else, so another member's pass can't be seen,
    taken or removed."""
    from app.config import get_settings  # noqa: PLC0415
    from app.services import consent_text  # noqa: PLC0415

    boss, mallory, tester = new_client(), new_client(), new_client()
    boss_email = f"boss{uuid.uuid4().hex[:8]}@example.com"
    tester_email = f"tess{uuid.uuid4().hex[:8]}@example.com"
    sign_up(boss, boss_email, FakeAuthenticator())
    sign_up(mallory, f"mal{uuid.uuid4().hex[:8]}@example.com", FakeAuthenticator())
    sign_up(tester, tester_email, FakeAuthenticator())
    saved = get_settings().admin_emails
    get_settings().admin_emails = [boss_email]
    try:
        r = boss.post("/api/billing/passes", json={"email": tester_email})
        pid = next(p["id"] for p in r.json()["passes"] if p["email"] == tester_email)
        terms = consent_text.tester_terms(days=30, grace_days=7)
        body = {
            "consent": {
                "version": consent_text.TESTER_VERSION,
                "lines": terms.lines,
                "agreement": terms.agreement,
                "accepted": True,
            }
        }
        assert mallory.get("/api/billing/passes").status_code == 404
        assert mallory.delete(f"/api/billing/passes/{pid}").status_code == 404
        assert mallory.post("/api/billing/pass/claim", json=body).status_code == 404
        assert tester.post("/api/billing/pass/claim", json=body).status_code == 200
        assert mallory.get("/api/billing/entitlements").json()["plan"] == "free"
    finally:
        get_settings().admin_emails = saved
