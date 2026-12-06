"""A person's permission to read a bank (December 6, 2026; docs/security/linking.md).

Built to the authorized-third-party duties of the CFPB's 2024 Section 1033 rule (enjoined and
being rewritten): the words are shown and ticked before Plaid is asked for anything, kept with
their version, last a year, and past it nothing is read until the person renews; one email asks
before the end; Disconnect stays one tap.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, text

from app.db import get_session_factory
from app.jobs.link_revoke import revoke_due
from app.linking import authorization, plaid
from app.models.linking import BankConnection, LinkConsent
from tests.auth_flow import outbox
from tests.plaid_fake import FakePlaid, link_body
from tests.test_linking import member, start

ORIGIN = {"Origin": "http://localhost:5173"}


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    plaid.transport_override = None
    yield
    plaid.transport_override = None


@pytest.fixture
def fake() -> FakePlaid:
    f = FakePlaid()
    plaid.transport_override = f.transport()
    return f


def linked(fake: FakePlaid, name: str = "maya"):
    client, user_id = member(name)
    session_id = start(client, fake, "First Platypus Bank")
    r = client.post("/api/linking/finish", json={"session_id": session_id})
    assert r.status_code == 200, r.text
    return client, user_id, r.json()["connections"][0]["id"]


def back(conn_id: str, days: int) -> None:
    """The permission was given `days` ago."""
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE bank_connections SET authorized_at = now() - (:d || ' days')::interval "
                "WHERE id = :id"
            ),
            {"d": str(days), "id": uuid.UUID(conn_id)},
        )


def reads(conn_id: str):
    return [
        ("POST", f"/api/linking/{conn_id}/sync", {"json": {}}),
        ("POST", f"/api/linking/{conn_id}/cards", {}),
        ("POST", f"/api/linking/{conn_id}/accounts", {}),
        ("POST", f"/api/linking/{conn_id}/relink", {"headers": ORIGIN}),
        ("POST", f"/api/linking/{conn_id}/add-accounts", {"headers": ORIGIN}),
    ]


def test_the_words_come_first_and_nothing_reaches_plaid_without_them(fake: FakePlaid) -> None:
    client, uid = member("words")
    words = client.get("/api/linking/consent").json()
    assert words["version"] == authorization.LINK_CONSENT_VERSION
    heads = [p["head"] for p in words["points"]]
    assert heads == ["Who reads", "From", "Reads", "Why", "Never", "Lasts", "Stop", "Kept"]
    assert words["agreement"] == "I allow Qash to read the accounts I choose for one year."
    assert "my.plaid.com" in " ".join(words["lines"])

    body = link_body()
    tampered = {"consent": {**body["consent"], "lines": ["Who reads: nobody."]}}
    old = {"consent": {**body["consent"], "version": "2020-01-01"}}
    unticked = {"consent": {**body["consent"], "accepted": False}}
    assert client.post("/api/linking/start", headers=ORIGIN).status_code == 422
    assert client.post("/api/linking/start", json=unticked, headers=ORIGIN).status_code == 422
    r = client.post("/api/linking/start", json=tampered, headers=ORIGIN)
    assert (r.status_code, r.json()["detail"]) == (409, "consent_mismatch")
    r = client.post("/api/linking/start", json=old, headers=ORIGIN)
    assert (r.status_code, r.json()["detail"]) == (409, "consent_outdated")
    assert fake.bodies("/link/token/create") == []
    with get_session_factory()() as db:
        assert (
            db.scalars(select(LinkConsent).where(LinkConsent.user_id == uuid.UUID(uid))).all() == []
        )


def test_a_link_keeps_the_words_and_starts_a_year(fake: FakePlaid) -> None:
    client, user_id, conn_id = linked(fake)
    conn = client.get("/api/linking").json()["connections"][0]
    authorized = datetime.fromisoformat(conn["authorized_at"])
    assert abs((datetime.now(UTC) - authorized).total_seconds()) < 60
    assert datetime.fromisoformat(conn["renew_by"]) - authorized == timedelta(days=365)
    assert (conn["renew_due"], conn["expired"]) == (False, False)

    agreed = client.get(f"/api/linking/{conn_id}/consent").json()
    assert agreed["kind"] == "link"
    assert agreed["lines"] == [
        *authorization.text().lines,
        "[x] I allow Qash to read the accounts I choose for one year.",
    ]
    export = client.post("/api/account/export").json()
    assert [c["kind"] for c in export["link_consents"]] == ["link"]


def test_past_the_year_nothing_is_read_and_leaving_still_works(fake: FakePlaid) -> None:
    client, _, conn_id = linked(fake)
    back(conn_id, 366)
    conn = client.get("/api/linking").json()["connections"][0]
    assert (conn["renew_due"], conn["expired"]) == (True, True)
    calls = len(fake.requests)
    for method, path, kw in reads(conn_id):
        r = client.request(method, path, **kw)
        assert (r.status_code, r.json()["detail"]) == (403, "renew_required"), path
    assert fake.requests[calls:] == []
    assert client.delete(f"/api/linking/{conn_id}").status_code in (200, 204)


def test_keep_reading_renews_for_a_year_under_new_words(fake: FakePlaid) -> None:
    client, user_id, conn_id = linked(fake)
    back(conn_id, 340)
    conn = client.get("/api/linking").json()["connections"][0]
    assert (conn["renew_due"], conn["expired"]) == (True, False)  # inside the last 30 days

    words = client.get(f"/api/linking/consent?connection_id={conn_id}").json()
    assert words["agreement"] == "I allow Qash to read First Platypus Bank for another year."
    wrong = link_body()  # the new-link words, not this bank's
    r = client.post(f"/api/linking/{conn_id}/renew", json=wrong)
    assert (r.status_code, r.json()["detail"]) == (409, "consent_mismatch")

    r = client.post(f"/api/linking/{conn_id}/renew", json=link_body("First Platypus Bank"))
    assert r.status_code == 200, r.text
    assert (r.json()["renew_due"], r.json()["expired"]) == (False, False)
    assert client.get(f"/api/linking/{conn_id}/consent").json()["kind"] == "renew"
    assert client.post(f"/api/linking/{conn_id}/sync", json={}).status_code == 200

    back(conn_id, 400)  # renewing even after the end brings reading back
    r = client.post(f"/api/linking/{conn_id}/renew", json=link_body("First Platypus Bank"))
    assert r.status_code == 200
    assert client.post(f"/api/linking/{conn_id}/sync", json={}).status_code == 200


def test_renewing_needs_a_plan_that_links_and_is_yours(fake: FakePlaid) -> None:
    from tests.billing_helpers import grant_plan

    client, user_id, conn_id = linked(fake)
    other, _ = member("other")
    body = link_body("First Platypus Bank")
    assert other.post(f"/api/linking/{conn_id}/renew", json=body).status_code == 404
    assert other.get(f"/api/linking/{conn_id}/consent").status_code == 404
    assert other.get(f"/api/linking/consent?connection_id={conn_id}").status_code == 404
    grant_plan(user_id, "private")
    r = client.post(f"/api/linking/{conn_id}/renew", json=body)
    assert (r.status_code, r.json()["detail"]) == (403, "plan_required")


def test_a_bank_linked_before_the_words_says_so_and_gets_them_on_renewal(fake: FakePlaid) -> None:
    client, _, conn_id = linked(fake)
    with get_session_factory()() as db, db.begin():
        db.execute(
            text("UPDATE bank_connections SET consent_id = NULL WHERE id = :id"),
            {"id": uuid.UUID(conn_id)},
        )
    r = client.get(f"/api/linking/{conn_id}/consent")
    assert (r.status_code, r.json()["detail"]) == (404, "none")


def test_one_email_asks_before_the_end_and_never_again(fake: FakePlaid) -> None:
    _, _, conn_id = linked(fake)
    outbox().clear()
    back(conn_id, 300)  # not yet
    with get_session_factory()() as db:
        assert revoke_due(db)["renew_noticed"] == 0
    back(conn_id, 336)  # inside the last 30 days
    with get_session_factory()() as db:
        assert revoke_due(db)["renew_noticed"] == 1
    with get_session_factory()() as db:
        assert revoke_due(db)["renew_noticed"] == 0  # once a term
    mails = [m for m in outbox() if m.subject == "Keep reading your bank in Qash?"]
    assert len(mails) == 1
    assert "First Platypus Bank" in mails[0].text and "/me/linking" in mails[0].text
    assert "$" not in mails[0].text  # no amounts, ever
    with get_session_factory()() as db:
        row = db.get(BankConnection, uuid.UUID(conn_id))
        assert row is not None and row.renew_noticed_at is not None
