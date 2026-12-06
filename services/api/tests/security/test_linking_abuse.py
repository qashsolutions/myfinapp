"""Linking under attack (owner, December 6, 2026: "negative and destructive testing for bank
plans and cards, so it's robust, secure and has no backdoors"). Every route that reads a bank,
tried with the wrong plan, a locked or stale session, someone else's ids, malformed and oversized
input, forged webhooks and floods; each refusal is checked to reach Plaid not at all, and the
bank token must never appear in any response or log. Runs against fake Plaid only."""

import base64
import hashlib
import json
import logging
import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives import hmac as crypto_hmac
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from sqlalchemy import select, text

from app.db import get_session_factory
from app.linking import plaid, webhook_verify
from app.models.linking import BankConnection
from app.models.session import Session as UserSession
from tests.auth_flow import new_client, outbox, sign_up
from tests.billing_helpers import grant_plan
from tests.plaid_fake import FakePlaid, link_body
from tests.webauthn_fake import FakeAuthenticator

ORIGIN = {"Origin": "http://localhost:5173"}


@pytest.fixture(autouse=True)
def _infra(migrated, bucket):
    outbox().clear()
    plaid.transport_override = None
    webhook_verify.reset()
    yield
    plaid.transport_override = None
    webhook_verify.reset()


@pytest.fixture
def fake() -> FakePlaid:
    f = FakePlaid()
    plaid.transport_override = f.transport()
    return f


def member(name: str, plan: str | None = "connected"):
    client = new_client()
    email = f"{name}+{uuid.uuid4().hex[:6]}@example.com"
    user_id = sign_up(client, email, FakeAuthenticator())["user"]["id"]
    if plan:
        grant_plan(user_id, plan)
    return client, user_id


def linked(fake: FakePlaid, name: str = "maya"):
    client, user_id = member(name)
    r = client.post("/api/linking/start", json=link_body(), headers=ORIGIN)
    assert r.status_code == 200, r.text
    fake.link(r.json()["url"].rsplit("/", 1)[-1], "First Platypus Bank")
    r = client.post("/api/linking/finish", json={"session_id": r.json()["session_id"]})
    assert r.status_code == 200, r.text
    return client, user_id, r.json()["connections"][0]["id"], fake.access_tokens()[-1]


def reads(conn_id: str) -> list[tuple[str, str, dict]]:
    """Every route that reaches the bank, with what it's sent."""
    return [
        ("POST", f"/api/linking/{conn_id}/sync", {"json": {}}),
        ("POST", f"/api/linking/{conn_id}/cards", {}),
        ("POST", f"/api/linking/{conn_id}/accounts", {}),
        ("POST", f"/api/linking/{conn_id}/relink", {"headers": ORIGIN}),
        ("POST", f"/api/linking/{conn_id}/add-accounts", {"headers": ORIGIN}),
    ]


def session_of(user_id: str) -> uuid.UUID:
    with get_session_factory()() as db:
        row = db.scalar(
            select(UserSession)
            .where(UserSession.user_id == uuid.UUID(user_id))
            .order_by(UserSession.created_at.desc())
        )
        assert row is not None
        return row.id


def age(user_id: str, minutes: int, *, activity: bool) -> None:
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE sessions SET passkey_verified_at = passkey_verified_at - "
                "(:m || ' minutes')::interval"
                + (
                    ", last_seen_at = last_seen_at - (:m || ' minutes')::interval"
                    if activity
                    else ""
                )
                + " WHERE id = :id"
            ),
            {"m": str(minutes), "id": session_of(user_id)},
        )


@pytest.mark.parametrize("plan", ["private", None])
def test_a_plan_that_doesnt_link_reads_no_bank_and_reaches_plaid_not_at_all(
    fake: FakePlaid, plan: str | None
) -> None:
    client, user_id, conn_id, _ = linked(fake)
    if plan:
        grant_plan(user_id, plan)
    else:
        with get_session_factory()() as db, db.begin():
            db.execute(
                text("DELETE FROM subscriptions WHERE user_id = :u"), {"u": uuid.UUID(user_id)}
            )
            db.execute(text("DELETE FROM trial_claims"))
    calls = len(fake.requests)
    for method, path, kw in reads(conn_id):
        r = client.request(method, path, **kw)
        assert r.status_code in (403, 404), (path, r.status_code, r.text)
    assert client.post("/api/linking/start", json=link_body(), headers=ORIGIN).status_code in (
        403,
        409,
    )
    # Nothing at all went to Plaid, not even a token lookup.
    assert [p for p, _, _ in fake.requests[calls:] if p != "/item/remove"] == []
    # Leaving is never blocked (invariant 97).
    assert client.get("/api/linking").status_code == 200
    assert client.delete(f"/api/linking/{conn_id}").status_code in (200, 204)


def test_a_locked_session_reaches_no_bank(fake: FakePlaid) -> None:
    client, user_id, conn_id, _ = linked(fake)
    age(user_id, 60, activity=True)  # idle past the lock
    assert client.get("/api/auth/session").json()["locked"] is True
    calls = len(fake.requests)
    # A locked session is a 403 "locked" (principal.require_unlocked), on every route.
    for method, path, kw in [
        *reads(conn_id),
        ("POST", "/api/linking/start", {"json": link_body(), "headers": ORIGIN}),
    ]:
        r = client.request(method, path, **kw)
        assert r.status_code == 403 and r.json()["detail"] == "locked", path
    assert client.get("/api/linking").json()["detail"] == "locked"
    assert fake.requests[calls:] == []


def test_starting_a_link_needs_a_fresh_passkey_check(fake: FakePlaid) -> None:
    client, user_id = member("sam")
    age(user_id, 10, activity=False)  # active, but the last passkey check is old
    r = client.post("/api/linking/start", json=link_body(), headers=ORIGIN)
    assert r.status_code == 403 and r.json()["detail"] == "step_up_required"
    assert fake.bodies("/link/token/create") == []


def test_malformed_and_oversized_input_is_refused_cleanly(fake: FakePlaid) -> None:
    client, _, conn_id, _ = linked(fake)
    calls = len(fake.requests)
    for bad in ("not-a-uuid", "1' OR '1'='1", "../../etc/passwd", "%00", "0" * 400):
        r = client.post(f"/api/linking/{bad}/sync", json={})
        assert r.status_code in (404, 422), (bad, r.status_code)
    assert (
        client.post(f"/api/linking/{conn_id}/sync", json={"cursor": "x" * 2049}).status_code == 422
    )
    assert client.post(f"/api/linking/{conn_id}/sync", json={"cursor": 42}).status_code == 422
    r = client.post(
        f"/api/linking/{conn_id}/sync",
        content=b"{not json",
        headers={"Content-Type": "application/json"},
    )
    assert r.status_code == 422
    assert client.post("/api/linking/finish", json={"session_id": "nope"}).status_code == 422
    assert (
        client.post("/api/linking/finish", json={"session_id": str(uuid.uuid4())}).status_code
        == 404
    )
    assert fake.requests[calls:] == []


def test_the_bank_token_never_leaves_the_server(fake: FakePlaid, caplog) -> None:
    caplog.set_level(logging.DEBUG)
    client, _, conn_id, access = linked(fake)
    with get_session_factory()() as db:
        row = db.scalar(select(BankConnection).where(BankConnection.id == uuid.UUID(conn_id)))
        assert row is not None
        item = row.item_id
        assert access not in row.access_token_encrypted
    seen: list[str] = []
    for method, path, kw in [
        ("GET", "/api/linking", {}),
        *reads(conn_id),
        ("DELETE", f"/api/linking/{conn_id}", {}),
    ]:
        r = client.request(method, path, **kw)
        seen.append(r.text)
        seen.extend(f"{k}: {v}" for k, v in r.headers.items())
    seen.extend(rec.getMessage() for rec in caplog.records)
    blob = "\n".join(seen)
    assert access not in blob
    assert "access-sandbox" not in blob
    assert item not in "\n".join(s for s in seen[: -len(caplog.records) or None])


def test_bank_responses_are_never_cached(fake: FakePlaid) -> None:
    client, _, conn_id, _ = linked(fake)
    for r in (
        client.get("/api/linking"),
        client.post(f"/api/linking/{conn_id}/sync", json={}),
        client.post(f"/api/linking/{conn_id}/accounts"),
    ):
        assert "no-store" in r.headers.get("cache-control", ""), r.request.url


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _jwt(header: dict, claims: dict, signature: bytes) -> str:
    return (
        f"{_b64(json.dumps(header).encode())}.{_b64(json.dumps(claims).encode())}.{_b64(signature)}"
    )


def _signed(fake: FakePlaid, body: bytes, *, iat: float, alg: str = "ES256") -> str:
    header = _b64(json.dumps({"alg": alg, "kid": fake.key_id, "typ": "JWT"}).encode())
    claims = _b64(
        json.dumps(
            {"iat": int(iat), "request_body_sha256": hashlib.sha256(body).hexdigest()}
        ).encode()
    )
    der = fake.signing_key.sign(f"{header}.{claims}".encode(), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    return f"{header}.{claims}.{_b64(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"


def test_forged_webhooks_change_nothing(fake: FakePlaid) -> None:
    client, _, conn_id, _ = linked(fake)
    with get_session_factory()() as db:
        item = db.scalar(
            select(BankConnection.item_id).where(BankConnection.id == uuid.UUID(conn_id))
        )
    body = json.dumps(
        {"webhook_type": "ITEM", "webhook_code": "USER_PERMISSION_REVOKED", "item_id": item}
    ).encode()
    digest = hashlib.sha256(body).hexdigest()
    now = time.time()
    claims = {"iat": int(now), "request_body_sha256": digest}
    mac = crypto_hmac.HMAC(fake.key_id.encode(), hashes.SHA256())
    mac.update(b"x")
    forged = [
        _jwt({"alg": "none", "kid": fake.key_id}, claims, b""),  # no signature at all
        _jwt({"alg": "HS256", "kid": fake.key_id}, claims, mac.finalize()),  # alg confusion
        _jwt({"alg": "ES256", "kid": fake.key_id}, claims, b"\x00" * 64),  # zero signature
        _jwt({"alg": "ES256", "kid": "../../keys"}, claims, b"\x01" * 64),  # kid injection
        _jwt({"alg": "ES256"}, claims, b"\x01" * 64),  # no kid
        _signed(fake, body, iat=now + 120),  # from the future
        _signed(fake, body, iat=now - 301),  # just too old
        _signed(fake, b'{"item_id":"someone-else"}', iat=now),  # signed another body
        _signed(fake, body, iat=now, alg="ES512"),  # a valid signature under the wrong alg
        "",
        "a.b",
        "a." * 5000,
    ]
    hook = new_client()
    for token in forged:
        r = hook.post("/api/webhooks/plaid", content=body, headers={"Plaid-Verification": token})
        assert r.status_code == 400, token[:60]
    r = hook.post("/api/webhooks/plaid", content=body)  # no header at all
    assert r.status_code == 400
    for junk in (b"[]", b'"x"', b"null", b"{" * 10000):
        r = hook.post(
            "/api/webhooks/plaid",
            content=junk,
            headers={"Plaid-Verification": _signed(fake, junk, iat=now)},
        )
        assert r.status_code in (200, 400), junk[:20]
    assert client.get("/api/linking").json()["connections"][0]["status"] == "ok"


def test_flooding_link_start_is_rate_limited(fake: FakePlaid) -> None:
    client, _ = member("flo")
    codes = [
        client.post("/api/linking/start", json=link_body(), headers=ORIGIN).status_code
        for _ in range(12)
    ]
    assert codes[:10] == [200] * 10
    assert codes[10:] == [429, 429]
    assert len(fake.bodies("/link/token/create")) == 10


def test_another_persons_session_and_connection_are_invisible(fake: FakePlaid) -> None:
    alice, _, conn_id, _ = linked(fake, "alice")
    bob, _ = member("bob")
    r = alice.post("/api/linking/start", json=link_body(), headers=ORIGIN)
    session_id = r.json()["session_id"]
    calls = len(fake.requests)
    for method, path, kw in reads(conn_id):
        assert bob.request(method, path, **kw).status_code == 404, path
    assert bob.delete(f"/api/linking/{conn_id}").status_code == 404
    assert bob.post("/api/linking/finish", json={"session_id": session_id}).status_code == 404
    assert all(c["id"] != conn_id for c in bob.get("/api/linking").json()["connections"])
    assert fake.requests[calls:] == []
    assert alice.get("/api/linking").json()["connections"][0]["id"] == conn_id


# The permission's renew route (December 6, 2026): under attack like every other.
def _backdate(conn_id: str, days: int) -> None:
    with get_session_factory()() as db, db.begin():
        db.execute(
            text(
                "UPDATE bank_connections SET authorized_at = now() - (:d || ' days')::interval "
                "WHERE id = :id"
            ),
            {"d": str(days), "id": uuid.UUID(conn_id)},
        )


def test_renewing_is_refused_for_every_wrong_reason_and_never_calls_plaid(fake: FakePlaid) -> None:
    client, user_id, conn_id, _ = linked(fake)
    bank = "First Platypus Bank"
    calls = len(fake.requests)
    good = link_body(bank)
    wrong = [
        ({}, 422),  # nothing ticked
        ({"consent": {**good["consent"], "accepted": False}}, 422),
        (link_body(), 409),  # the new-link words, not this bank's
        (link_body("Another Bank"), 409),  # another bank's words
        ({"consent": {**good["consent"], "version": "1999-01-01"}}, 409),
        ({"consent": {**good["consent"], "lines": ["x" * 5000]}}, 409),
        ({"consent": {**good["consent"], "lines": ["a"] * 13}}, 422),  # over the cap
    ]
    for body, code in wrong:
        r = client.post(f"/api/linking/{conn_id}/renew", json=body)
        assert r.status_code == code, (body, r.status_code, r.text)
    # Refused attempts count against the hourly limit too (rate_limit: a failed request still
    # counts), so past it these are 429: still a refusal, still nothing sent.
    for bad in ("not-a-uuid", "1' OR '1'='1", "%00", str(uuid.uuid4())):
        assert client.post(f"/api/linking/{bad}/renew", json=good).status_code in (404, 422, 429)
    assert fake.requests[calls:] == []
    with get_session_factory()() as db:
        n = db.scalar(
            text("SELECT count(*) FROM link_consents WHERE user_id = :u AND kind = 'renew'"),
            {"u": uuid.UUID(user_id)},
        )
    assert n == 0  # nothing refused was kept


def test_renewing_a_locked_disconnected_or_withdrawn_bank_is_refused(fake: FakePlaid) -> None:
    client, user_id, conn_id, _ = linked(fake)
    body = link_body("First Platypus Bank")
    # Withdrawn at the bank: link it afresh, never renew
    with get_session_factory()() as db, db.begin():
        db.execute(
            text("UPDATE bank_connections SET status = 'revoked' WHERE id = :id"),
            {"id": uuid.UUID(conn_id)},
        )
    r = client.post(f"/api/linking/{conn_id}/renew", json=body)
    assert (r.status_code, r.json()["detail"]) == (409, "connection_revoked")
    # Being disconnected (Plaid was down): gone as far as the person is concerned
    with get_session_factory()() as db, db.begin():
        db.execute(
            text("UPDATE bank_connections SET status = 'revoke_pending' WHERE id = :id"),
            {"id": uuid.UUID(conn_id)},
        )
    assert client.post(f"/api/linking/{conn_id}/renew", json=body).status_code == 404
    # Disconnected and deleted, then renewed by a stale screen
    client2, _, conn2, _ = linked(fake, "late")
    assert client2.delete(f"/api/linking/{conn2}").status_code in (200, 204)
    assert client2.post(f"/api/linking/{conn2}/renew", json=body).status_code == 404
    # Locked: 403 locked, like every other route
    age(user_id, 60, activity=True)
    r = client.post(f"/api/linking/{conn_id}/renew", json=body)
    assert (r.status_code, r.json()["detail"]) == (403, "locked")


def test_renewing_after_a_disconnect_never_brings_the_bank_back(fake: FakePlaid) -> None:
    """A renew whose permission is recorded while a Disconnect lands: the row is read again,
    locked, after the record (`_still_live`), so a bank being removed stays removed."""
    client, _, conn_id, _ = linked(fake)
    _backdate(conn_id, 400)
    from app.routers import linking as router

    real = router._still_live

    def disconnect_meanwhile(db, connection_id):
        with get_session_factory()() as other, other.begin():
            other.execute(
                text("UPDATE bank_connections SET status = 'revoke_pending' WHERE id = :id"),
                {"id": connection_id},
            )
        return real(db, connection_id)

    router._still_live = disconnect_meanwhile
    try:
        r = client.post(f"/api/linking/{conn_id}/renew", json=link_body("First Platypus Bank"))
    finally:
        router._still_live = real
    assert r.status_code == 404
    with get_session_factory()() as db:
        row = db.get(BankConnection, uuid.UUID(conn_id))
        assert row is not None and row.status == "revoke_pending"
        assert row.authorized_at < datetime.now(UTC) - timedelta(days=399)  # not renewed


def test_flooding_renew_is_rate_limited(fake: FakePlaid) -> None:
    client, _, conn_id, _ = linked(fake)
    body = link_body("First Platypus Bank")
    codes = [client.post(f"/api/linking/{conn_id}/renew", json=body).status_code for _ in range(12)]
    # link_start's 10 an hour, shared with starting a link (one was used to link)
    assert codes.count(200) == 9 and codes[-1] == 429


def test_an_expired_bank_reads_nothing_even_through_a_webhook(fake: FakePlaid) -> None:
    client, _, conn_id, _ = linked(fake)
    _backdate(conn_id, 366)
    with get_session_factory()() as db:
        item = db.scalar(
            select(BankConnection.item_id).where(BankConnection.id == uuid.UUID(conn_id))
        )
    body = json.dumps(
        {"webhook_type": "TRANSACTIONS", "webhook_code": "SYNC_UPDATES_AVAILABLE", "item_id": item}
    ).encode()
    hook = new_client()
    r = hook.post(
        "/api/webhooks/plaid",
        content=body,
        headers={"Plaid-Verification": _signed(fake, body, iat=time.time())},
    )
    assert r.status_code == 200  # a flag only
    calls = len(fake.requests)
    r = client.post(f"/api/linking/{conn_id}/sync", json={})
    assert (r.status_code, r.json()["detail"]) == (403, "renew_required")
    assert fake.requests[calls:] == []
