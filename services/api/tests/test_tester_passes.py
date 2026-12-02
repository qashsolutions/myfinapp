"""Tester passes (owner decision, December 1, 2026; invariant 128): the admin invites up to 20
known people by email; each, signed in with that inbox, ticks the tester agreement and gets
Connected free for 31 days with its 3 bank links and no card asked, then it ends like a trial.
Anyone but an admin gets 404 on the admin routes."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.config import get_settings
from app.db import get_session_factory
from app.models.billing import TesterPass as Pass
from app.models.user import User
from app.routers import tester_passes
from app.services import stripe_billing
from tests.auth_flow import outbox
from tests.conftest import stripe_default_transport
from tests.test_billing import member


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    stripe_billing.transport_override = stripe_default_transport()
    saved = get_settings().admin_emails
    yield
    get_settings().admin_emails = saved
    stripe_billing.transport_override = None


def person():
    """A member with an inbox of their own (a +tag shares the inbox, as trials count it)."""
    client, user_id = member(f"t{uuid.uuid4().hex[:10]}")
    return client, user_id, client.get("/api/auth/session").json()["user"]["email"]


def admin():
    client, user_id, email = person()
    get_settings().admin_emails = [email]
    return client, user_id


def consent(client) -> dict:
    mine = client.get("/api/billing/pass").json()
    assert mine["state"] == "waiting", mine
    c = mine["consent"]
    return {
        "version": c["version"],
        "lines": c["lines"],
        "agreement": c["agreement"],
        "accepted": True,
    }


def test_the_admin_routes_do_not_exist_for_anyone_else() -> None:
    client, _, _ = person()
    assert client.get("/api/billing/passes").status_code == 404
    r = client.post("/api/billing/passes", json={"email": "x@example.com"})
    assert (r.status_code, r.json()["detail"]) == (404, "not_found")
    assert client.delete(f"/api/billing/passes/{uuid.uuid4()}").status_code == 404
    assert client.get("/api/billing/pass").json()["state"] == "none"


def test_an_invited_person_gets_connected_for_31_days_with_3_banks_and_no_card() -> None:
    boss, _ = admin()
    tester, tester_id, email = person()
    before = boss.get("/api/billing/passes").json()
    r = boss.post("/api/billing/passes", json={"email": email.upper()})
    assert r.status_code == 200, r.text
    assert r.json()["left"] == before["left"] - 1
    row = next(p for p in r.json()["passes"] if p["email"] == email.lower())
    assert row["state"] == "invited"
    told = outbox()[-1]
    assert told.to == email.lower() and "/install" in told.text and "31 days" in told.text
    assert "Help & legal, then Send feedback" in told.text  # where it really is
    assert "split a bill with a friend" in told.text  # owner, December 2, 2026

    ent = tester.post("/api/billing/pass/claim", json={"consent": consent(tester)}).json()
    assert ent["plan"] == "connected" and ent["bank_links_max"] == 3
    acc = ent["access"]
    assert (acc["state"], acc["pass"], acc["days"]) == ("trial", True, 31)
    assert acc["card_from"] == acc["trial_ends_at"]  # never asks for a card
    assert tester.get("/api/billing/pass").json()["state"] == "running"
    # Claiming again changes nothing.
    again = tester.post("/api/billing/pass/claim", json={"consent": consent_for_running()})
    same = datetime.fromisoformat(again.json()["access"]["trial_ends_at"])
    assert same == datetime.fromisoformat(acc["trial_ends_at"])
    row = next(
        p for p in boss.get("/api/billing/passes").json()["passes"] if p["email"] == email.lower()
    )
    assert row["state"] == "running"
    with get_session_factory()() as db:
        kept = db.scalar(select(Pass).where(Pass.claimed_by == uuid.UUID(tester_id)))
        assert kept is not None and kept.agreed_text and "[x] I understand" in kept.agreed_text


def consent_for_running() -> dict:
    from app.services import consent_text  # noqa: PLC0415

    t = consent_text.tester_terms(days=31, grace_days=7)
    return {
        "version": consent_text.TESTER_VERSION,
        "lines": t.lines,
        "agreement": t.agreement,
        "accepted": True,
    }


def test_a_changed_agreement_is_refused() -> None:
    boss, _ = admin()
    tester, _, email = person()
    boss.post("/api/billing/passes", json={"email": email})
    body = consent(tester)
    body["lines"] = [*body["lines"][:-1], "Free forever."]
    r = tester.post("/api/billing/pass/claim", json={"consent": body})
    assert (r.status_code, r.json()["detail"]) == (409, "consent_mismatch")
    body = consent(tester)
    body["version"] = "t-2000-01-01"
    r = tester.post("/api/billing/pass/claim", json={"consent": body})
    assert (r.status_code, r.json()["detail"]) == (409, "consent_outdated")


def test_someone_who_used_a_trial_may_still_take_a_pass() -> None:
    boss, _ = admin()
    tester, _, email = person()
    assert tester.post("/api/billing/trial", json={"plan": "private"}).status_code == 200
    boss.post("/api/billing/passes", json={"email": email})
    ent = tester.post("/api/billing/pass/claim", json={"consent": consent(tester)}).json()
    assert ent["plan"] == "connected" and ent["access"]["days"] == 31


def test_someone_elses_pass_is_not_mine() -> None:
    boss, _ = admin()
    _, _, email = person()
    other, _, _ = person()
    boss.post("/api/billing/passes", json={"email": email})
    assert other.get("/api/billing/pass").json()["state"] == "none"
    r = other.post("/api/billing/pass/claim", json={"consent": consent_for_running()})
    assert r.status_code == 404


def test_one_pass_per_inbox_and_at_most_the_cap(monkeypatch) -> None:
    boss, _ = admin()
    _, _, email = person()
    assert boss.post("/api/billing/passes", json={"email": email}).status_code == 200
    local, domain = email.split("@")
    r = boss.post("/api/billing/passes", json={"email": f"{local}+again@{domain}"})
    assert (r.status_code, r.json()["detail"]) == (409, "pass_exists")
    taken = (
        boss.get("/api/billing/passes").json()["max"]
        - boss.get("/api/billing/passes").json()["left"]
    )
    monkeypatch.setattr(tester_passes, "tester_pass_settings", lambda: {"max": taken, "days": 30})
    r = boss.post("/api/billing/passes", json={"email": "someone.new@example.com"})
    assert (r.status_code, r.json()["detail"]) == (409, "passes_full")


def test_removing_a_running_pass_ends_it_and_frees_its_place() -> None:
    boss, _ = admin()
    tester, tester_id, email = person()
    boss.post("/api/billing/passes", json={"email": email})
    tester.post("/api/billing/pass/claim", json={"consent": consent(tester)})
    listed = boss.get("/api/billing/passes").json()
    pid = next(p["id"] for p in listed["passes"] if p["email"] == email.lower())
    after = boss.delete(f"/api/billing/passes/{pid}").json()
    assert after["left"] == listed["left"] + 1
    assert all(p["id"] != pid for p in after["passes"])
    acc = tester.get("/api/billing/entitlements").json()["access"]
    assert acc["state"] == "lapsed"  # then the usual days to download
    with get_session_factory()() as db:
        row = db.get(Pass, uuid.UUID(pid))
        assert row is not None and row.email == "removed" and row.revoked_at is not None
        user = db.get(User, uuid.UUID(tester_id))
        assert user is not None and user.trial_ends_at <= datetime.now(UTC) + timedelta(seconds=5)


def test_an_unused_invite_goes_entirely() -> None:
    boss, _ = admin()
    boss.post("/api/billing/passes", json={"email": "unused.invite@example.com"})
    pid = next(
        p["id"]
        for p in boss.get("/api/billing/passes").json()["passes"]
        if p["email"] == "unused.invite@example.com"
    )
    assert boss.delete(f"/api/billing/passes/{pid}").status_code == 200
    with get_session_factory()() as db:
        assert db.get(Pass, uuid.UUID(pid)) is None


def test_deleting_the_account_removes_the_email_and_frees_the_place() -> None:
    boss, _ = admin()
    tester, tester_id, email = person()
    boss.post("/api/billing/passes", json={"email": email})
    tester.post("/api/billing/pass/claim", json={"consent": consent(tester)})
    left = boss.get("/api/billing/passes").json()["left"]
    from app.services.deletion import soft_delete  # noqa: PLC0415

    with get_session_factory()() as db:
        user = db.get(User, uuid.UUID(tester_id))
        assert user is not None
        soft_delete(db, user)
        db.commit()
        row = db.scalar(select(Pass).where(Pass.claimed_by == uuid.UUID(tester_id)))
        assert row is not None and row.email == "removed"
    assert boss.get("/api/billing/passes").json()["left"] == left + 1


def test_the_admin_can_invite_all_twenty_in_one_sitting() -> None:
    """The invite limit is the passes' own (50 a day), not the tester plan's 10."""
    boss, _ = admin()
    for i in range(12):
        r = boss.post(
            "/api/billing/passes", json={"email": f"sitting{i}.{uuid.uuid4().hex[:6]}@example.com"}
        )
        assert r.status_code in (200, 409), r.text
        assert r.status_code != 429


def test_a_pass_holder_may_buy_while_sales_are_for_admins_only() -> None:
    """Owner, December 1, 2026: payments for testers from day 32. Under "admins" a pass
    holder sees the plans to buy; someone without a pass still doesn't."""
    boss, _ = admin()
    tester, _, email = person()
    plain, _, _ = person()
    saved = get_settings().billing_open
    get_settings().billing_open = "admins"
    try:
        assert tester.get("/api/billing").json()["available"] is False  # invited, not started
        boss.post("/api/billing/passes", json={"email": email})
        tester.post("/api/billing/pass/claim", json={"consent": consent(tester)})
        assert tester.get("/api/billing").json()["available"] is True
        assert plain.get("/api/billing").json()["available"] is False
    finally:
        get_settings().billing_open = saved


def test_every_email_says_what_qash_is_under_the_logo() -> None:
    """Owner, December 2, 2026: a tester who never heard of Qash reads what it is first."""
    from app.services.email import TAGLINE, render_html, tester_pass_message  # noqa: PLC0415

    m = tester_pass_message("new@example.com", "https://app.example/install", days=31)
    page = render_html(m)
    assert "Privacy first, zero AI, no ads ever." in page
    assert page.index("Privacy first") < page.index("<h1")
    assert m.text.startswith(f"Qash: {TAGLINE}")


def test_the_day_before_a_pass_ends_the_email_thanks_the_tester() -> None:
    """Owner sign-off, December 2, 2026: a tester's day-before note says tester pass, thanks
    them and points at Send feedback; a plain trial's note is unchanged."""
    from app.jobs import plan_lifecycle  # noqa: PLC0415

    boss, _ = admin()
    tester, tester_id, email = person()
    boss.post("/api/billing/passes", json={"email": email})
    tester.post("/api/billing/pass/claim", json={"consent": consent(tester)})
    now = datetime.now(UTC)
    with get_session_factory()() as db:
        user = db.get(User, uuid.UUID(tester_id))
        assert user is not None
        user.trial_ends_at = now + timedelta(hours=20)
        db.commit()
        assert plan_lifecycle.run(db, now=now, only={uuid.UUID(tester_id)})["ending_soon"] == 1
    note = [m for m in outbox() if m.to == email.lower()][-1]
    assert note.subject.startswith("Your Qash tester pass wraps up on")
    assert "Thank you for testing" in note.text
    assert "Help & legal, then Send feedback" in note.text
    assert "/me/plan" in note.text and "7 more days" in note.text
    assert "free trial" not in note.text and "$" not in note.text
