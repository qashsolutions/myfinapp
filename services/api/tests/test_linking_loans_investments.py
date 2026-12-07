"""Loans and investments from a linked bank (December 6, 2026; owner: "a complete picture").

Mortgages, student, auto and other loans come from the same /liabilities/get as cards, with a
rate, payment and dates only where the issuer gives them (never guessed). Investment and
retirement account values come from /investments/holdings/get, only once Plaid has approved
Investments (plans.yaml linking.investments). Both pass through and are never stored. Plaid's
connection cap warns the admins at each line, counts only.
"""

from unittest.mock import patch

import pytest

from app.jobs.link_revoke import revoke_due
from app.linking import plaid
from app.rules_server import entitlements
from app.services import ops_alerts
from tests.auth_flow import outbox
from tests.plaid_fake import FakePlaid, link_body
from tests.test_linking import member, start
from tests.test_linking_authorization import linked

ORIGIN = {"Origin": "http://localhost:5173"}


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    plaid.transport_override = None
    ops_alerts.reset_for_tests()
    yield
    plaid.transport_override = None


@pytest.fixture
def fake() -> FakePlaid:
    f = FakePlaid()
    plaid.transport_override = f.transport()
    return f


def investments_on(on: bool):
    real = entitlements.load_plans

    def plans(*a, **k):
        data = real(*a, **k)
        return {**data, "linking": {**data["linking"], "investments": on}}

    return patch.object(entitlements, "load_plans", plans)


def test_loans_pass_through_with_what_the_issuer_gives_and_no_guess(fake: FakePlaid) -> None:
    fake.loan_accounts = [
        {
            "account_id": "acc-mtg",
            "name": "Home Loan",
            "mask": "8888",
            "type": "loan",
            "subtype": "mortgage",
            "balances": {"current": 245000.5},
        },
        {
            "account_id": "acc-stu",
            "name": "Student Loan",
            "mask": "7777",
            "type": "loan",
            "subtype": "student",
            "balances": {"current": 18000},
        },
        {
            "account_id": "acc-car",
            "name": "Auto Loan",
            "mask": "6666",
            "type": "loan",
            "subtype": "auto",
            "balances": {"current": 9500},
        },
    ]
    fake.mortgages = [
        {
            "account_id": "acc-mtg",
            "interest_rate": {"percentage": 6.125},
            "next_monthly_payment": 1850.25,
            "next_payment_due_date": "2026-12-15",
            "maturity_date": "2052-01-01",
        },
    ]
    fake.students = [
        {
            "account_id": "acc-stu",
            "interest_rate_percentage": 4.5,
            "minimum_payment_amount": 210,
            "next_payment_due_date": "2026-12-20",
            "expected_payoff_date": "2034-06-01",
        },
    ]
    client, _, conn_id = linked(fake)
    out = client.post(f"/api/linking/{conn_id}/cards").json()
    loans = {x["account_id"]: x for x in out["loans"]}
    assert loans["acc-mtg"] == {
        "account_id": "acc-mtg",
        "name": "Home Loan",
        "mask": "8888",
        "kind": "mortgage",
        "balance_cents": 24500050,
        "apr_bps": 612,  # 612.5 rounds half-even
        "payment_cents": 185025,
        "due_date": "2026-12-15",
        "payoff_date": "2052-01-01",
    }
    assert loans["acc-stu"]["kind"] == "student" and loans["acc-stu"]["apr_bps"] == 450
    # An auto loan has no details at Plaid: its balance only, the rate left for the person
    assert loans["acc-car"] == {
        "account_id": "acc-car",
        "name": "Auto Loan",
        "mask": "6666",
        "kind": "auto",
        "balance_cents": 950000,
        "apr_bps": None,
        "payment_cents": None,
        "due_date": None,
        "payoff_date": None,
    }
    assert len(out["cards"]) == 1  # the card still comes too, from the same call
    assert len(fake.bodies("/liabilities/get")) == 1
    assert fake.bodies("/investments/holdings/get") == []  # Investments is off


def test_investments_are_asked_for_and_read_only_once_switched_on(fake: FakePlaid) -> None:
    client, _ = member("held")
    start(client, fake, "Brokerage Bank")
    assert fake.bodies("/link/token/create")[-1]["optional_products"] == ["liabilities"]
    words = client.get("/api/linking/consent").json()
    assert "investments" not in " ".join(words["lines"])

    before = link_body()  # the words shown before Investments was switched on
    with investments_on(True):
        r = client.post("/api/linking/start", json=before, headers=ORIGIN)
        assert (r.status_code, r.json()["detail"]) == (409, "consent_outdated")  # asked again
        words = client.get("/api/linking/consent").json()
        assert words["version"].endswith("i")
        assert "For investments: account values." in " ".join(words["lines"])

    fake.investment_accounts = [
        {
            "account_id": "acc-401k",
            "name": "Company 401(k)",
            "mask": "1111",
            "type": "investment",
            "subtype": "401k",
            "balances": {"current": 88000.4},
        },
        {
            "account_id": "acc-brk",
            "name": "Brokerage",
            "mask": "2222",
            "type": "investment",
            "subtype": "brokerage",
            "balances": {"current": 12500},
        },
    ]
    with investments_on(True):
        c2, _, conn_id = linked(fake, "held2")
        assert fake.bodies("/link/token/create")[-1]["optional_products"] == [
            "liabilities",
            "investments",
        ]
        held = c2.post(f"/api/linking/{conn_id}/cards").json()["investments"]
    assert held == [
        {
            "account_id": "acc-401k",
            "name": "Company 401(k)",
            "mask": "1111",
            "kind": "retirement",
            "balance_cents": 8800040,
        },
        {
            "account_id": "acc-brk",
            "name": "Brokerage",
            "mask": "2222",
            "kind": "investments",
            "balance_cents": 1250000,
        },
    ]
    # No investment accounts at this bank: an empty answer, never an error
    fake.investments_error = "NO_INVESTMENT_ACCOUNTS"
    with investments_on(True):
        r = c2.post(f"/api/linking/{conn_id}/cards")
    assert r.status_code == 200 and r.json()["investments"] == []


def test_founding_links_three_and_connected_five() -> None:
    assert entitlements.limits_for("connected")["bank_links_max"] == 5
    assert entitlements.limits_for("founding")["bank_links_max"] == 3
    # everything else Founding grants is still Connected's
    for key, value in entitlements.limits_for("connected").items():
        if key != "bank_links_max":
            assert entitlements.limits_for("founding")[key] == value


def test_the_admins_hear_before_plaids_cap_counts_only(fake: FakePlaid, monkeypatch) -> None:
    from app.db import get_session_factory
    from app.jobs import link_revoke

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(
        ops_alerts, "notice", lambda kind, where, detail, **_: sent.append((kind, detail)) or True
    )
    linked(fake, "capped")
    with get_session_factory()() as db:
        assert revoke_due(db)["plaid_items"] >= 1
    assert sent == []  # far from the lines: nothing
    for live, line in ((150, "plaid_items_150"), (185, "plaid_items_180")):
        sent.clear()
        with get_session_factory()() as db, patch.object(db, "scalar", return_value=live):
            assert link_revoke._warn_near_cap(db) == live
        assert [k for k, _ in sent] == [line]
        assert f"{live} live of the plan's 200" in sent[0][1]
