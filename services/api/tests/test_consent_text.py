"""Consent text comes from the server only (October 28, 2026). The app shows the lines the
server builds for an offer and sends them back with the ticked box; checkout, change and cancel
build them again and refuse any other text (409 consent_mismatch), so a modified app cannot keep
words of its own under a valid CONSENT_VERSION. The expected lines below are written out by hand
from the wording the app showed before (apps/web PlanScreen, version 2026-10-24)."""

import uuid
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.db import get_session_factory
from app.models.billing import PurchaseConsent
from app.services import stripe_billing
from tests.auth_flow import outbox
from tests.billing_helpers import grant_plan
from tests.conftest import stripe_default_transport
from tests.test_billing import FakeStripe as CheckoutStripe
from tests.test_billing import member
from tests.test_billing_cancel import FakeStripe as CancelStripe
from tests.test_billing_cancel import sub_row
from tests.test_billing_change import FakeStripe as ChangeStripe
from tests.test_billing_change import started_days_ago

VERSION = "2026-12-06"
PAY_WITH = [
    "A card from a US bank (Visa, Mastercard, Amex, Discover) or a US bank account.",
    "Paid through Stripe. We never see your card or bank details.",
    "A bank payment takes up to 4 business days; your plan starts then.",
]
PRIVATE_YEARLY = [
    "$20.00 today, then every year.",
    "Renews automatically each year until you cancel.",
    "Yearly costs less than 12 monthly payments ($36.00) only if you stay the year.",
    "Cancel any time in Me → Plan. It runs to the end of the paid year; nothing is refunded.",
    "Switch up any time for the difference. Switch down from 30 days in; the rest becomes credit.",
    "Delete your account early: the months used, this one included, cost the monthly price "
    "($3.00); the rest of the year comes back, less Stripe's fee.",
    *PAY_WITH,
]
AGREE_YEARLY = (
    "I understand my plan renews every year until I cancel, cancelling refunds nothing, and "
    "deleting my account early charges the months used at the monthly price."
)
CONNECTED_MONTHLY = [
    "$7.00 today, then every month.",
    "Renews automatically each month until you cancel.",
    "Cancel any time in Me → Plan. It runs to the month's end.",
    "Switch up any time for the difference. Switch down from 30 days in; the rest becomes credit.",
    "Delete your account: we keep this month; any credit comes back, less Stripe's fee.",
    *PAY_WITH,
]
AGREE_MONTHLY = "I understand my plan renews every month until I cancel."
FOUNDING = [
    "$150.00 today, once. No renewal.",
    "4 years of Connected, every feature.",
    "Pick a plan before it ends, or download within 7 days.",
    "Delete your account: we keep this month and refund the rest, less Stripe's fee.",
    *PAY_WITH,
]
AGREE_FOUNDING = "I understand this is one payment for the whole term, and it doesn't renew."


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    stripe_billing.transport_override = stripe_default_transport()
    yield
    stripe_billing.transport_override = None


def consent(lines: list[str], agreement: str, **extra) -> dict:
    return {"version": VERSION, "lines": lines, "agreement": agreement, "accepted": True, **extra}


def kept(user_id: str) -> list[PurchaseConsent]:
    with get_session_factory()() as db:
        rows = db.scalars(
            select(PurchaseConsent).where(PurchaseConsent.user_id == uuid.UUID(user_id))
        ).all()
        for r in rows:
            db.expunge(r)
        return list(rows)


def day(at: datetime, tz: str = "UTC") -> str:
    local = at.astimezone(ZoneInfo(tz))
    return f"{local.strftime('%b')} {local.day}, {local.year}"


def test_checkout_keeps_only_the_servers_words() -> None:
    client, user_id = member("words")
    stripe = CheckoutStripe()
    stripe_billing.transport_override = stripe.transport()
    body = {"plan": "private", "interval": "yearly"}
    forged = [
        consent(["$0.00 today, never renews."], "I agree to nothing."),
        consent(PRIVATE_YEARLY, "I understand my plan renews every month until I cancel."),
        consent(PRIVATE_YEARLY[:-1], AGREE_YEARLY),  # a line left out
        consent([*PRIVATE_YEARLY[:-1], "Paid however you like."], AGREE_YEARLY),
        consent(CONNECTED_MONTHLY, AGREE_MONTHLY),  # another offer's words
    ]
    for c in forged:
        r = client.post("/api/billing/checkout", json={**body, "consent": c})
        assert (r.status_code, r.json()["detail"]) == (409, "consent_mismatch")
    assert stripe.requests == [] and kept(user_id) == []

    offer = client.get("/api/billing/consent/purchase", params=body).json()
    assert offer["version"] == VERSION
    assert offer["lines"] == PRIVATE_YEARLY and offer["agreement"] == AGREE_YEARLY
    assert [p["icon"] for p in offer["points"]] == [
        "price",
        "renew",
        "term",
        "cancel",
        "renew",
        "refund",
        "card",
        "lock",
        "clock",
    ]
    r = client.post(
        "/api/billing/checkout",
        json={**body, "consent": consent(offer["lines"], offer["agreement"])},
    )
    assert r.status_code == 200, r.text
    (row,) = kept(user_id)
    assert row.terms_version == VERSION
    assert row.terms_text == "\n".join([*PRIVATE_YEARLY, f"[x] {AGREE_YEARLY}"])


def test_every_offer_has_its_own_words() -> None:
    client, _ = member("offers")
    get = client.get
    monthly = get("/api/billing/consent/purchase?plan=connected&interval=monthly").json()
    assert (monthly["lines"], monthly["agreement"]) == (CONNECTED_MONTHLY, AGREE_MONTHLY)
    founding = get("/api/billing/consent/purchase?plan=founding").json()
    assert (founding["lines"], founding["agreement"]) == (FOUNDING, AGREE_FOUNDING)
    r = get("/api/billing/consent/purchase?plan=private")
    assert (r.status_code, r.json()["detail"]) == (422, "interval_required")


def test_a_trial_says_when_the_first_charge_is_on_the_devices_calendar() -> None:
    client, user_id = member("trialwords")
    assert client.post("/api/billing/trial", json={"plan": "private"}).status_code == 200
    stripe_billing.transport_override = CheckoutStripe().transport()
    ends = client.get("/api/billing/entitlements").json()["access"]["trial_ends_at"]
    end = datetime.fromisoformat(ends)
    tz = "Pacific/Kiritimati"  # UTC+14: often a day ahead of UTC
    first = f"Free until {day(end, tz)}, then $20.00 every year."
    params = {"plan": "private", "interval": "yearly", "tz": tz}
    offer = client.get("/api/billing/consent/purchase", params=params).json()
    assert offer["lines"] == [first, *PRIVATE_YEARLY[1:]]
    body = {"plan": "private", "interval": "yearly"}
    # The same lines under another zone are not what that zone would read.
    if day(end, tz) != day(end, "UTC"):
        r = client.post(
            "/api/billing/checkout",
            json={**body, "consent": consent(offer["lines"], offer["agreement"])},
        )
        assert r.json()["detail"] == "consent_mismatch"
    r = client.post(
        "/api/billing/checkout",
        json={**body, "consent": consent(offer["lines"], offer["agreement"], tz=tz)},
    )
    assert r.status_code == 200, r.text
    assert kept(user_id)[0].terms_text.startswith(first)


def test_a_switch_keeps_only_the_previews_words() -> None:
    client, user_id = member("switchwords")
    grant_plan(user_id, "private", interval="monthly")
    started_days_ago(user_id, 40)
    stripe = ChangeStripe("price_private_m")
    stripe_billing.transport_override = stripe.transport()
    target = {"plan": "connected", "interval": "monthly"}
    preview = client.post("/api/billing/change/preview", json=target).json()
    renews = sub_row(user_id).renews_at
    assert renews is not None
    # The same rows as the switch's email and invoice (December 6, 2026). Stripe gave no lines
    # here, so Today names the halves without amounts.
    lines = [
        "Was: Private · monthly",
        "Now: Connected · monthly, starts now",
        "Today: $5.12: Connected less what's left of Private.",
        f"Then: $7.00 a month, next on {day(renews)}",
        "Renews: Every month until you cancel.",
        "Later: Switching down again opens in 30 days.",
        "If you leave: Delete your account: we keep this month; any credit comes back, less "
        "Stripe's fee.",
    ]
    assert preview["consent"]["lines"] == lines
    assert preview["consent"]["agreement"] == AGREE_MONTHLY
    assert [p["head"] for p in preview["consent"]["points"]] == [
        "Was",
        "Now",
        "Today",
        "Then",
        "Renews",
        "Later",
        "If you leave",
    ]

    switched = len([p for p in stripe.paths() if p.startswith("/v1/subscriptions/")])
    when = {"proration_date": preview["proration_date"]}
    for c in (
        consent(["Nothing today."], AGREE_MONTHLY),
        consent(
            [*lines[:2], "Today: $0.01: Connected less what's left of Private.", *lines[3:]],
            AGREE_MONTHLY,
        ),
    ):
        r = client.post("/api/billing/change", json={**target, **when, "consent": c})
        assert (r.status_code, r.json()["detail"]) == (409, "consent_mismatch")
    assert len([p for p in stripe.paths() if p.startswith("/v1/subscriptions/")]) == switched
    assert kept(user_id) == []

    r = client.post(
        "/api/billing/change",
        json={**target, **when, "consent": consent(lines, AGREE_MONTHLY)},
    )
    assert r.status_code == 200, r.text
    assert r.json()["plan"] == "connected"
    (row,) = kept(user_id)
    assert (row.kind, row.terms_text) == ("change", "\n".join([*lines, f"[x] {AGREE_MONTHLY}"]))


def test_cancelling_keeps_only_the_servers_words() -> None:
    client, user_id = member("cancelwords")
    grant_plan(user_id, "connected", interval="monthly")
    stripe = CancelStripe()
    stripe_billing.transport_override = stripe.transport()
    renews = sub_row(user_id).renews_at
    assert renews is not None
    lines = [
        f"Stays on: Connected runs until {day(renews.replace(tzinfo=renews.tzinfo or UTC))}.",
        "No charges: Nothing more is billed after that.",
        "7-day grace: Then subscribe again or download your data.",
        "Then deleted: Account and data go; leftover credit is refunded.",
        "Money back: Cancelling doesn't refund what you've already paid. Any refund we do make "
        "goes back to the card you paid with, Apple Pay included.",
    ]
    agreement = "I have read and understood these terms."
    offer = client.get("/api/billing/consent/cancel").json()
    assert (offer["lines"], offer["agreement"]) == (lines, agreement)
    assert [(p["head"], p["icon"]) for p in offer["points"]][0] == ("Stays on", None)

    for c in (
        consent(["Keep everything: Connected stays on forever."], agreement),
        consent(
            [*lines, "Want money back?: Delete your account instead: $500.00 back."], agreement
        ),
    ):
        r = client.post("/api/billing/cancel", json={"consent": c})
        assert (r.status_code, r.json()["detail"]) == (409, "consent_mismatch")
    assert not any("cancel_at_period_end" in form for _, form in stripe.calls)
    assert kept(user_id) == []

    r = client.post("/api/billing/cancel", json={"consent": consent(lines, agreement)})
    assert r.status_code == 200, r.text
    assert r.json()["cancel_at_period_end"] is True
    (row,) = kept(user_id)
    assert (row.kind, row.terms_text) == ("cancel", "\n".join([*lines, f"[x] {agreement}"]))
    # Nothing renews any more: there is nothing left to cancel or to word.
    other, _ = member("nocancel")
    r = other.get("/api/billing/consent/cancel")
    assert (r.status_code, r.json()["detail"]) == (404, "no_subscription")


def test_cancelling_with_a_linked_bank_says_when_it_disconnects() -> None:
    """R4-1 (owner, November 29, 2026): someone on Connected with a bank linked is told the bank
    stays until the plan ends, then disconnects; without one the sheet is unchanged."""
    from app.linking import token_vault
    from app.models.linking import BankConnection

    client, user_id = member("cancelbanks")
    grant_plan(user_id, "connected", interval="monthly")
    stripe_billing.transport_override = CancelStripe().transport()
    renews = sub_row(user_id).renews_at
    assert renews is not None
    until = day(renews.replace(tzinfo=renews.tzinfo or UTC))
    banks = f"Banks: Linked banks stay until {until}, then disconnect."
    assert banks not in client.get("/api/billing/consent/cancel").json()["lines"]
    with get_session_factory()() as db:
        db.add(
            BankConnection(
                user_id=uuid.UUID(user_id),
                provider="plaid",
                item_id=f"item-{uuid.uuid4().hex}",
                institution_name="Tartan Bank",
                last_used_at=datetime.now(UTC),
                access_token_encrypted=token_vault.seal("access-sandbox-cancel"),
                key_id=token_vault.key_id(),
            )
        )
        db.commit()
    lines = client.get("/api/billing/consent/cancel").json()["lines"]
    assert lines[1] == banks, lines


def test_the_switch_shows_stripes_two_halves_like_the_invoice() -> None:
    """December 6, 2026 (owner, after a real switch): the confirmation names what the invoice
    names: the new plan for the rest of the period, less the old plan's unused time."""
    client, user_id = member("switchhalves")
    grant_plan(user_id, "private", interval="monthly")
    started_days_ago(user_id, 40)
    stripe = ChangeStripe("price_private_m")
    stripe.due, stripe.total = 350, 350
    end = int(datetime(2027, 1, 2, 18, 0, tzinfo=UTC).timestamp())
    stripe.lines = [
        {
            "amount": 612,
            "parent": {"subscription_item_details": {"proration": True}},
            "period": {"start": end - 27 * 86400, "end": end},
        },
        {
            "amount": -262,
            "parent": {"subscription_item_details": {"proration": True}},
            "period": {"start": end - 27 * 86400, "end": end},
        },
    ]
    stripe_billing.transport_override = stripe.transport()
    target = {"plan": "connected", "interval": "monthly", "tz": "America/Chicago"}
    preview = client.post("/api/billing/change/preview", json=target).json()
    rows = {p["head"]: p["text"] for p in preview["consent"]["points"]}
    assert rows["Today"] == "$3.50: Connected to Jan 2, 2027 is $6.12, less $2.62 unused Private."
    assert rows["Then"] == "$7.00 a month, next on Jan 2, 2027"
    assert preview["due_now_cents"] == 350
    # The switch takes exactly those words back, and keeps them.
    r = client.post(
        "/api/billing/change",
        json={
            "plan": "connected",
            "interval": "monthly",
            "proration_date": preview["proration_date"],
            "consent": consent(
                preview["consent"]["lines"],
                preview["consent"]["agreement"],
                tz="America/Chicago",
            ),
        },
    )
    assert r.status_code == 200, r.text
    assert "less $2.62 unused Private" in kept(user_id)[0].terms_text
