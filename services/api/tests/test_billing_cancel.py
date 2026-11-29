"""Cancel and resume (owner decision, October 13, 2026): cancelling stops renewal and the plan
keeps working until the end of the period already paid for; then the account is Free."""

import time
import uuid
from datetime import UTC, datetime
from urllib.parse import parse_qs

import httpx2
import pytest
from sqlalchemy import select, text

from app.db import get_session_factory
from app.models.billing import PurchaseConsent, Subscription
from app.services import stripe_billing
from tests.auth_flow import outbox
from tests.billing_helpers import cancel_consent, grant_plan
from tests.conftest import stripe_default_transport
from tests.test_billing import member, post_event

PERIOD_END = int(time.time()) + 20 * 86400  # 20 days of the paid month left
INVOICE_URL = "https://invoice.stripe.com/i/test_1"  # net-allow: an emailed link, never fetched


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    stripe_billing.transport_override = stripe_default_transport()
    yield
    stripe_billing.transport_override = None


class FakeStripe:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, list[str]]]] = []

    def transport(self) -> httpx2.MockTransport:
        def handle(request: httpx2.Request) -> httpx2.Response:
            form = parse_qs(request.content.decode())
            self.calls.append((request.url.path, form))
            if request.url.path.startswith("/v1/subscriptions/"):
                return httpx2.Response(
                    200,
                    json={
                        "id": request.url.path.rsplit("/", 1)[-1],
                        "status": "active",
                        "cancel_at_period_end": form.get("cancel_at_period_end") == ["true"],
                        "current_period_end": PERIOD_END,
                    },
                )
            if request.url.path == "/v1/invoices":
                # A plan bought in a trial: one $0 invoice so far.
                return httpx2.Response(
                    200,
                    json={
                        "data": [
                            {
                                "amount_paid": 0,
                                "created": int(time.time()) - 60,
                                "hosted_invoice_url": INVOICE_URL,
                            }
                        ]
                    },
                )
            return httpx2.Response(404, json={"error": "nope"})

        return httpx2.MockTransport(handle)


# The "If you cancel" sheet's ticked box (owner decision, October 18, 2026).
def cancel_body(client) -> dict:
    """The "If you cancel" lines the server built for this plan, ticked."""
    return {"consent": cancel_consent(client)}


def sub_row(user_id: str) -> Subscription:
    with get_session_factory()() as db:
        row = db.scalar(select(Subscription).where(Subscription.user_id == uuid.UUID(user_id)))
        assert row is not None
        db.expunge(row)
        return row


def test_cancel_keeps_the_plan_until_the_paid_period_ends_and_resume_undoes_it() -> None:
    client, user_id = member("cancel")
    grant_plan(user_id, "connected", interval="monthly")
    stripe = FakeStripe()
    stripe_billing.transport_override = stripe.transport()

    # No tick, no cancellation (owner decision, October 18, 2026).
    assert client.post("/api/billing/cancel").status_code == 422
    assert client.post("/api/billing/cancel", json={}).status_code == 422
    assert stripe.calls == []

    r = client.post("/api/billing/cancel", json=cancel_body(client))
    assert r.status_code == 200, r.text
    with get_session_factory()() as db:
        kept = db.scalars(
            select(PurchaseConsent).where(PurchaseConsent.user_id == uuid.UUID(user_id))
        ).all()
    assert [(c.kind, c.plan, c.interval) for c in kept] == [("cancel", "connected", "monthly")]
    assert kept[0].terms_text.endswith("[x] I have read and understood these terms.")
    body = r.json()
    assert body["plan"] == "connected"  # still on: the month is paid for
    assert body["cancel_at_period_end"] is True
    assert body["renews_at"].startswith(
        datetime.fromtimestamp(PERIOD_END, tz=UTC).date().isoformat()
    )
    path, form = next(c for c in reversed(stripe.calls) if c[0].startswith("/v1/subscriptions/"))
    assert path == f"/v1/subscriptions/{sub_row(user_id).external_id}"
    assert form == {"cancel_at_period_end": ["true"]}
    assert client.get("/api/billing/entitlements").json()["plan"] == "connected"
    # One email that says what changed replaces the bare "Your plan changed" (November 24).
    assert not any(m.subject == "Your plan changed" for m in outbox())
    # What cancelling means, by email too (owner, November 24, 2026): the end date, nothing
    # more charged, how to keep it and where refunds go.
    told = [m for m in outbox() if m.subject == "Your Qash plan is cancelled"]
    assert len(told) == 1
    end = datetime.fromtimestamp(PERIOD_END, tz=UTC)
    until = f"{end:%b} {end.day}, {end.year}"
    now = datetime.now(UTC)
    today = f"{now:%b} {now.day}, {now.year}"
    rows = dict(told[0].rows)
    assert rows["Plan"] == "Connected · monthly, $7.00 a month"
    assert rows["Cancelled"] == today
    assert rows["Charged so far"] == "$0.00"
    assert rows["Started"].endswith(f"(free until {until})")
    assert rows["Stays on until"] == f"{until}, free. You won't be charged."
    assert f"It stays on until {until}" in told[0].text
    assert "Charged so far: $0.00" in told[0].text  # the table in the plain text too
    # Nothing paid, so no refund line to contradict itself (owner, November 25, 2026).
    assert "refund" not in told[0].text.lower() and "7 days to subscribe again" in told[0].text
    assert [label for label, _ in told[0].actions] == ["Keep my plan", "View your invoices"]
    assert INVOICE_URL in told[0].text
    assert "cid:qash-logo" in told[0].html and "Charged so far" in told[0].html
    assert "This was done on " in told[0].text and "sign out the device" in told[0].text

    # Cancelling twice changes nothing and asks Stripe nothing.
    again = cancel_body(client)
    n = len(stripe.calls)
    assert client.post("/api/billing/cancel", json=again).json()["cancel_at_period_end"] is True
    assert len(stripe.calls) == n

    assert len([m for m in outbox() if m.subject == "Your Qash plan is cancelled"]) == 1
    r = client.post("/api/billing/resume", json={"tz": "UTC"})
    assert r.status_code == 200 and r.json()["cancel_at_period_end"] is False
    assert len([m for m in outbox() if m.subject == "Your Qash plan is cancelled"]) == 1
    # Keeping it says so: the plan, the price, the next charge and that it renews.
    (kept_mail,) = [m for m in outbox() if m.subject == "Your Qash plan will renew"]
    assert dict(kept_mail.rows) == {
        "Account": kept_mail.to,  # which account (owner, November 25, 2026)
        "Plan": "Connected · monthly",
        "Price": "$7.00 a month",
        "Next charge": f"$7.00 on {until}",
        "Renews": "Every month until you cancel",
    }
    assert "You kept your Qash plan" in kept_mail.text and "This was done on " in kept_mail.text
    # "Cancel any time" links to the Plan screen; where it was done sits in grey under a line.
    assert '">Cancel any time</a> on the Plan screen' in kept_mail.html
    assert "[Cancel any time]" not in kept_mail.text
    assert kept_mail.fine_print and kept_mail.fine_print.startswith("This was done on ")
    assert kept_mail.html.index("This was done on") > kept_mail.html.index("View your invoices")
    assert not any(m.subject == "Your plan changed" for m in outbox())
    _, resumed = next(c for c in reversed(stripe.calls) if c[0].startswith("/v1/subscriptions/"))
    assert resumed == {"cancel_at_period_end": ["false"]}


def test_when_the_period_ends_the_account_is_free_and_nothing_is_deleted() -> None:
    client, user_id = member("ended")
    grant_plan(user_id, "connected", interval="monthly")
    external = sub_row(user_id).external_id
    ended = int(time.time()) - 60
    r = post_event(
        client,
        {
            "id": f"evt_{uuid.uuid4().hex}",
            "type": "customer.subscription.deleted",
            "data": {
                "object": {
                    "id": external,
                    "status": "canceled",
                    "current_period_end": ended,
                    "metadata": {"user_id": user_id, "plan": "connected", "interval": "monthly"},
                }
            },
        },
    )
    assert r.status_code == 200, r.text
    assert client.get("/api/billing").json()["plan"] == "free"


def test_a_cancelled_plan_still_counts_until_its_end_date() -> None:
    client, user_id = member("grace")
    grant_plan(user_id, "private", interval="yearly")
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE subscriptions SET status = 'canceled', renews_at = NULL, "
                "ends_at = now() + interval '200 days' WHERE user_id = :u"
            ),
            {"u": user_id},
        )
    assert client.get("/api/billing").json()["plan"] == "private"
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE subscriptions SET ends_at = now() - interval '1 minute' WHERE user_id = :u"
            ),
            {"u": user_id},
        )
    assert client.get("/api/billing").json()["plan"] == "free"


def test_founding_never_renews_so_there_is_nothing_to_cancel() -> None:
    client, user_id = member("founder")
    grant_plan(user_id, "founding")
    r = client.post("/api/billing/cancel", json=cancel_body(client))
    assert r.status_code == 409 and r.json()["detail"] == "does_not_renew"
    assert client.get("/api/billing").json()["plan"] == "founding"


def test_store_plans_are_cancelled_in_the_store_and_free_has_nothing() -> None:
    client, user_id = member("store")
    grant_plan(user_id, "private", interval="monthly")
    with get_session_factory()() as db, db.begin():
        db.execute(
            text("UPDATE subscriptions SET source = 'apple' WHERE user_id = :u"), {"u": user_id}
        )
    r = client.post("/api/billing/cancel", json=cancel_body(client))
    assert r.status_code == 409 and r.json()["detail"] == "manage_in_store"
    other, _ = member("freeuser")
    assert (
        other.post("/api/billing/cancel", json=cancel_body(client)).json()["detail"]
        == "no_subscription"
    )


def test_cancelling_needs_a_fresh_passkey() -> None:
    client, user_id = member("stale")
    grant_plan(user_id, "connected", interval="monthly")
    session_id = client.get("/api/auth/session").json()["session_id"]
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE sessions SET passkey_verified_at = now() - interval '10 minutes' "
                "WHERE id = :id"
            ),
            {"id": session_id},
        )
    assert client.post("/api/billing/cancel", json=cancel_body(client)).status_code == 403


class ScheduledStripe(FakeStripe):
    """A subscription someone changed with a schedule in Stripe's Dashboard: Stripe refuses to
    touch its cancellation until the schedule is released (found testing in the browser)."""

    def __init__(self) -> None:
        super().__init__()
        self.scheduled = True

    def transport(self) -> httpx2.MockTransport:
        plain = super().transport()

        def handle(request: httpx2.Request) -> httpx2.Response:
            path = request.url.path
            if path.endswith("/release") and path.startswith("/v1/subscription_schedules/"):
                self.calls.append((path, {}))
                self.scheduled = False
                return httpx2.Response(200, json={"id": "sub_sched_1", "status": "released"})
            if path.startswith("/v1/subscriptions/") and self.scheduled:
                if request.method == "GET":
                    self.calls.append((path, {}))
                    return httpx2.Response(
                        200, json={"id": path.rsplit("/", 1)[-1], "schedule": "sub_sched_1"}
                    )
                self.calls.append((path, parse_qs(request.content.decode())))
                return httpx2.Response(
                    400, json={"error": {"type": "invalid_request_error", "code": None}}
                )
            return plain.handle_request(request)

        return httpx2.MockTransport(handle)


def test_a_subscription_under_a_schedule_is_released_then_cancelled() -> None:
    """R4-2 (owner, November 29, 2026): a schedule made in Stripe's Dashboard blocked cancelling
    in the app ("Couldn't change your plan"). The app owns plan changes: it releases the schedule
    and tries once more."""
    client, user_id = member("scheduled")
    grant_plan(user_id, "connected", interval="monthly")
    stripe = ScheduledStripe()
    stripe_billing.transport_override = stripe.transport()
    r = client.post("/api/billing/cancel", json=cancel_body(client))
    assert r.status_code == 200, r.text
    assert r.json()["cancel_at_period_end"] is True
    assert any(path.endswith("/release") for path, _ in stripe.calls)
