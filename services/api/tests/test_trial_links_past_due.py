"""Gaming the plan (owner decisions, November 28, 2026; invariants 99 and 100).

- A trial links 1 bank (paid Connected links 3), so a throwaway inbox costs at most one Plaid
  connection.
- A trial that ends with nothing ever paid has its banks revoked at once, said the day
  before and when it ends; an account that paid keeps them unread for a return (invariant 98's
  lapse rule) and a bank payment still clearing counts as paid.
- Accounts that never paid linking more than 20 banks in a day emails the admins.
- A failed renewal keeps the plan for at most 14 days after the first failed payment, whatever
  the payment provider's retry settings say.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, text

from app.db import get_session_factory
from app.jobs import plan_lifecycle
from app.linking import plaid
from app.models.billing import Subscription
from app.services import ops_alerts, stripe_billing
from tests.auth_flow import outbox
from tests.billing_helpers import grant_plan
from tests.conftest import stripe_default_transport
from tests.plaid_fake import FakePlaid, link_body
from tests.test_billing import member

# One bank_connected audit row for :u, as a finished link writes it.
LINKED_ROW = (
    "INSERT INTO audit_log (id, created_at, updated_at, at, actor_id, action, target) "
    "VALUES (gen_random_uuid(), now(), now(), now(), :u, 'bank_connected', 'bank_connection:x')"
)


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    ops_alerts.reset_for_tests()
    stripe_billing.transport_override = stripe_default_transport()
    yield
    stripe_billing.transport_override = None
    plaid.transport_override = None


@pytest.fixture
def fake() -> FakePlaid:
    f = FakePlaid()
    plaid.transport_override = f.transport()
    return f


def link(client, fake: FakePlaid, bank: str) -> int:
    r = client.post(
        "/api/linking/start", json=link_body(), headers={"Origin": "http://localhost:5173"}
    )
    if r.status_code != 200:
        return r.status_code
    token = r.json()["url"].rsplit("/", 1)[-1]
    fake.link(token, bank)
    return client.post(
        "/api/linking/finish", json={"session_id": r.json()["session_id"]}
    ).status_code


def trial(fake: FakePlaid, name: str):
    client, user_id = member(name)
    assert client.post("/api/billing/trial", json={"plan": "connected"}).status_code == 200
    return client, user_id


def set_user(user_id: str, **fields) -> None:
    sets = ", ".join(f"{k} = :{k}" for k in fields)
    with get_session_factory()() as db, db.begin():
        db.execute(text(f"UPDATE users SET {sets} WHERE id = :u"), {"u": user_id, **fields})


def run_job(user_id: str, now: datetime) -> dict[str, int]:
    with get_session_factory()() as db:
        return plan_lifecycle.run(db, now=now, only={uuid.UUID(user_id)})


# --- Invariant 99: a trial links one bank, and a never-paid trial's bank goes at its end ------


def test_a_trial_links_one_bank_and_paid_connected_links_three(fake: FakePlaid) -> None:
    client, user_id = trial(fake, "onebank")
    assert client.get("/api/billing/entitlements").json()["bank_links_max"] == 1
    assert client.get("/api/linking").json()["max_connections"] == 1
    assert link(client, fake, "First Platypus Bank") == 200
    assert link(client, fake, "Tattersall Federal Credit Union") == 403  # plan_limit
    assert fake.bodies("/item/public_token/exchange").__len__() == 1  # never billed a second
    grant_plan(user_id, "connected", interval="monthly")
    assert client.get("/api/billing/entitlements").json()["bank_links_max"] == 3
    assert link(client, fake, "Tattersall Federal Credit Union") == 200


def test_a_never_paid_trial_is_told_then_its_bank_goes_when_it_ends(fake: FakePlaid) -> None:
    client, user_id = trial(fake, "trialend")
    assert link(client, fake, "First Platypus Bank") == 200
    now = datetime.now(UTC)
    # The day before: the usual note, plus what happens to the bank.
    set_user(user_id, trial_ends_at=now + timedelta(hours=12))
    assert run_job(user_id, now)["ending_soon"] == 1
    soon = outbox()[-1]
    assert "First Platypus Bank" not in soon.text  # no bank names in email
    assert "your linked bank is disconnected when it ends" in soon.text
    # It ends: revoked at Plaid, gone from the server, said in the ended note.
    set_user(user_id, trial_ends_at=now - timedelta(hours=1))
    assert run_job(user_id, now)["ended"] == 1
    assert fake.removed == fake.access_tokens()
    assert client.get("/api/linking").json()["connections"] == []
    assert "Your linked bank was disconnected" in outbox()[-1].text
    with get_session_factory()() as db:
        n = db.execute(
            text(
                "SELECT count(*) FROM audit_log WHERE actor_id = :u "
                "AND action = 'bank_auto_revoked' AND target LIKE 'bank_connection:%'"
            ),
            {"u": user_id},
        ).scalar_one()
    assert n == 1
    run_job(user_id, now)  # the next hour changes nothing
    assert len(fake.removed) == 1


def test_no_bank_no_bank_line(fake: FakePlaid) -> None:
    client, user_id = trial(fake, "nobank")
    now = datetime.now(UTC)
    set_user(user_id, trial_ends_at=now + timedelta(hours=12))
    run_job(user_id, now)
    assert "linked bank" not in outbox()[-1].text
    set_user(user_id, trial_ends_at=now - timedelta(hours=1))
    run_job(user_id, now)
    assert "linked bank" not in outbox()[-1].text


def test_an_account_that_paid_keeps_its_banks_unread_and_a_clearing_payment_counts(
    fake: FakePlaid,
) -> None:
    # Paid once, then lapsed: kept for a return (invariant 98's lapse rule).
    client, user_id = member("paidonce")
    grant_plan(user_id, "connected", interval="monthly")
    assert link(client, fake, "First Platypus Bank") == 200
    now = datetime.now(UTC)
    with get_session_factory()() as db, db.begin():
        db.execute(
            text("UPDATE subscriptions SET status = 'canceled', ends_at = :e WHERE user_id = :u"),
            {"e": now - timedelta(hours=1), "u": user_id},
        )
    run_job(user_id, now)
    assert fake.removed == []
    # A trial whose Connected purchase by bank is still clearing: bought, so kept.
    other, other_id = trial(fake, "clearing")
    assert link(other, fake, "First Platypus Bank") == 200
    with get_session_factory()() as db, db.begin():
        db.add(
            Subscription(
                user_id=uuid.UUID(other_id),
                plan="connected",
                source="stripe",
                external_id=f"sub_{uuid.uuid4().hex[:8]}",
                status="active",
                interval="monthly",
                first_payment="pending",
            )
        )
    set_user(other_id, trial_ends_at=now - timedelta(hours=1))
    run_job(other_id, now)
    assert fake.removed == []


# --- The alert: never-paid accounts linking more than 20 banks in a day ----------------------


def test_never_paid_links_past_twenty_a_day_email_the_admins_once(
    fake: FakePlaid, monkeypatch
) -> None:
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(
        ops_alerts, "notice", lambda kind, where, detail, **_: sent.append((kind, detail)) or True
    )
    client, user_id = trial(fake, "alerts")
    with get_session_factory()() as db, db.begin():
        # The count is everyone's: start from no links today (other tests link too).
        db.execute(text("DELETE FROM audit_log WHERE action = 'bank_connected'"))
        for _ in range(19):
            db.execute(
                text(LINKED_ROW),
                {"u": user_id},
            )
    assert link(client, fake, "First Platypus Bank") == 200  # the 20th: not past it yet
    assert sent == []
    with get_session_factory()() as db, db.begin():
        db.execute(text("DELETE FROM bank_connections WHERE user_id = :u"), {"u": user_id})
    assert link(client, fake, "Tattersall Federal Credit Union") == 200  # the 21st
    assert [k for k, _ in sent] == ["unpaid_links"]
    assert "21" in sent[0][1] and "@" not in sent[0][1]  # a count, never who


def test_links_by_paying_accounts_never_count(fake: FakePlaid, monkeypatch) -> None:
    sent: list[str] = []
    monkeypatch.setattr(ops_alerts, "notice", lambda kind, *a, **_: sent.append(kind) or True)
    client, user_id = member("payer")
    grant_plan(user_id, "connected", interval="monthly")
    with get_session_factory()() as db, db.begin():
        for _ in range(25):
            db.execute(
                text(LINKED_ROW),
                {"u": user_id},
            )
    assert link(client, fake, "First Platypus Bank") == 200
    assert sent == []


# --- Invariant 100: a failed renewal keeps the plan 14 days at most --------------------------


def _status(user_id: str, status: str) -> None:
    """Through the ORM, as every Stripe and store event writes it."""
    with get_session_factory()() as db, db.begin():
        row = db.scalar(select(Subscription).where(Subscription.user_id == uuid.UUID(user_id)))
        assert row is not None
        row.status = status


def _since(user_id: str):
    with get_session_factory()() as db:
        return db.scalar(
            select(Subscription.past_due_since).where(Subscription.user_id == uuid.UUID(user_id))
        )


def test_past_due_keeps_the_plan_fourteen_days_then_stops(fake: FakePlaid) -> None:
    client, user_id = member("pastdue")
    grant_plan(user_id, "connected", interval="monthly")
    assert _since(user_id) is None
    _status(user_id, "past_due")
    first = _since(user_id)
    assert first is not None
    billing = client.get("/api/billing").json()
    assert billing["plan"] == "connected" and billing["status"] == "past_due"
    until = datetime.fromisoformat(billing["past_due_until"])
    assert abs((until - (first + timedelta(days=14))).total_seconds()) < 2
    _status(user_id, "past_due")  # Stripe retrying again: the clock never restarts
    assert _since(user_id) == first
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE subscriptions SET past_due_since = now() - interval '14 days 1 minute'"
                " WHERE user_id = :u"
            ),
            {"u": user_id},
        )
    billing = client.get("/api/billing").json()
    assert billing["plan"] == "free"
    assert billing["entitlements"]["access"]["state"] == "lapsed"
    # The card is fixed: active again, the clock cleared, the plan back.
    _status(user_id, "active")
    assert _since(user_id) is None
    assert client.get("/api/billing").json()["plan"] == "connected"


def test_a_partner_covered_by_a_connected_trial_links_one_bank_too(fake: FakePlaid) -> None:
    """Sibling: the household's one plan (invariant 54) is the holder's trial, so the partner
    it covers gets the trial's limit, not paid Connected's."""
    holder, _ = trial(fake, "holder")
    partner, _ = member("partner")
    code = holder.post("/api/household/invites").json()["code"]
    assert partner.post("/api/household/join", json={"code": code}).status_code == 200
    assert partner.get("/api/billing/entitlements").json()["bank_links_max"] == 1
    assert link(partner, fake, "First Platypus Bank") == 200
    assert link(partner, fake, "Tattersall Federal Credit Union") == 403
