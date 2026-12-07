"""Read-only bank and card linking (Phase 3, chunk 3.2; docs/security/linking.md).

- GET /api/linking: whether linking is offered, the plan's cap, the user's connections
  (reads only; using a connection is a sync, a card read, a finish or a relink)
- POST /api/linking/start: step-up, plan cap, then a Hosted Link URL to send the browser to
- POST /api/linking/finish: the session's outcome; tokens exchanged, sealed and stored, and
  the shared accounts (name, last four, type) returned to the device and not kept
- POST /api/linking/{id}/sync: the transactions and balances since the device's cursor,
  passed through and not kept (chunk 3.3)
- POST /api/linking/{id}/cards: each shared credit card's statement balance, statement and due
  dates, minimum, last payment, limit and APR, passed through and not kept (chunk 3.5)
- POST /api/linking/{id}/relink: a Hosted Link trip in update mode, when the bank asks the
  user to sign in again (chunk 3.4); finished through /finish like a new link
- POST /api/linking/{id}/accounts: the shared accounts again, passed through to a device that
  doesn't have them yet (December 6, 2026); nothing kept.
- POST /api/linking/{id}/add-accounts: update mode with account selection, after Plaid's
  NEW_ACCOUNTS_AVAILABLE (invariant 96); step-up, since it shares more than before
- POST /api/linking/{id}/new-accounts/dismiss: Not now on that offer
- GET /api/linking/consent: the permission's words before linking (or ?connection_id= to renew
  one bank); POST /start and /{id}/renew take them back ticked (December 6, 2026)
- POST /api/linking/{id}/renew: another year of reading one bank
- GET /api/linking/{id}/consent: what the person last agreed to for this bank
- DELETE /api/linking/{id}: revoke the token at the provider, then delete the connection; if the
  provider is down the connection is hidden at once and the revoke retried (chunk 3.4)
"""

from __future__ import annotations

import hashlib
import hmac
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DbSession

from app.config import get_settings
from app.db import get_db
from app.linking import authorization, plaid, token_vault
from app.linking.status import set_status
from app.models.audit_log import AuditLog
from app.models.linking import BankConnection, LinkConsent, LinkSession
from app.models.user import User
from app.rules_server.entitlements import check_limit, entitlements, ever_paid, load_plans
from app.security.audit import AuditAction, record
from app.security.authz import get_owned, owned_by
from app.security.client import client_ip
from app.security.csrf import same_site_only
from app.security.hashing import pseudonym
from app.security.principal import Caller, require_step_up, require_unlocked
from app.security.rate_limit import rate_limited, session_or_ip
from app.services import ops_alerts
from app.services.recovery import hold_if_recovered
from app.services.security_alerts import SecurityEvent, send_alert

router = APIRouter(prefix="/api/linking", tags=["linking"], dependencies=[Depends(same_site_only)])


class ConnectionOut(BaseModel):
    id: uuid.UUID
    institution_name: str
    created_at: datetime
    status: str = "ok"  # ok | login_required | revoked
    updates_available: bool = False  # the provider's webhook says there is something to pull
    new_accounts: bool = False  # the bank has accounts the person hasn't shared (invariant 96)
    last_synced_at: datetime | None = None
    # The person's permission to read it (December 6, 2026): from when, until when, whether
    # Keep reading is offered now, and whether reads have stopped until they renew.
    authorized_at: datetime | None = None
    renew_by: datetime | None = None
    renew_due: bool = False
    expired: bool = False


class SyncIn(BaseModel):
    cursor: str | None = Field(default=None, max_length=2048)


class SyncTxn(BaseModel):
    transaction_id: str
    account_id: str
    date: str
    direction: str  # "in" | "out"
    amount_cents: int
    description: str
    pending: bool
    pending_transaction_id: str | None


class SyncBalance(BaseModel):
    account_id: str
    current_cents: int
    type: str


class SyncOut(BaseModel):
    added: list[SyncTxn]
    modified: list[SyncTxn]
    removed: list[str]
    balances: list[SyncBalance]
    next_cursor: str
    has_more: bool


class CardDetail(BaseModel):
    account_id: str
    statement_balance_cents: int | None
    statement_date: str | None
    due_date: str | None
    minimum_cents: int | None
    last_payment_cents: int | None
    last_payment_date: str | None
    limit_cents: int | None
    apr_bps: int | None
    is_overdue: bool


class LoanDetail(BaseModel):
    """A linked loan (December 6, 2026): what a debt needs. Rate, payment and dates only where
    the issuer gives them (mortgages and student loans); never guessed."""

    account_id: str
    name: str
    mask: str | None
    kind: str  # mortgage | home_equity | student | auto | other
    balance_cents: int | None
    apr_bps: int | None
    payment_cents: int | None
    due_date: str | None
    payoff_date: str | None


class InvestmentDetail(BaseModel):
    """A linked investment or retirement account's value, for Net worth (December 6, 2026)."""

    account_id: str
    name: str
    mask: str | None
    kind: str  # investments | retirement
    balance_cents: int | None


class CardsOut(BaseModel):
    """Everything about the debts and holdings a connection shares, in one call after a sync:
    cards (chunk 3.5), loans and investments (December 6, 2026)."""

    cards: list[CardDetail]
    loans: list[LoanDetail] = []
    investments: list[InvestmentDetail] = []


class LinkingOut(BaseModel):
    available: bool  # the server is configured for a provider
    max_connections: int | None  # the plan's cap; 0 = not on this plan, null = unlimited
    connections: list[ConnectionOut]


class LinkConsentPoint(BaseModel):
    text: str
    icon: str | None = None
    head: str | None = None


class LinkConsentOut(BaseModel):
    version: str
    points: list[LinkConsentPoint]
    lines: list[str]
    agreement: str


class LinkConsentIn(BaseModel):
    """The words shown, sent back unchanged with the box ticked; the server builds them again
    and refuses any difference (as purchase consents, October 28, 2026)."""

    version: str = Field(max_length=16)
    lines: list[str] = Field(min_length=1, max_length=12)
    agreement: str = Field(min_length=1, max_length=300)
    accepted: Literal[True]


class StartIn(BaseModel):
    consent: LinkConsentIn


class AgreedOut(BaseModel):
    kind: str  # link | renew
    version: str
    agreed_at: datetime
    lines: list[str]


class StartOut(BaseModel):
    session_id: uuid.UUID
    url: str


class FinishIn(BaseModel):
    session_id: uuid.UUID


class LinkedAccount(BaseModel):
    account_id: str
    name: str
    mask: str | None
    type: str
    subtype: str | None


class LinkedConnection(ConnectionOut):
    accounts: list[LinkedAccount]


class FinishOut(BaseModel):
    status: str  # "linked" | "cancelled" | "already_linked"
    connections: list[LinkedConnection]
    # Banks this user already has a working connection to. Plaid's guidance: such a link is
    # never exchanged, so no second item (and no second monthly fee) exists; the user is
    # pointed at "Sign in again" on the one they have.
    already_linked: list[str] = []
    # Banks Plaid linked but whose accounts couldn't be read this time (October 28, 2026):
    # their access is revoked straight away (or queued for revoke-links), so the person links
    # them again; the others in the same trip are kept.
    failed: list[str] = []


def _origin(request: Request) -> str:
    origins = get_settings().origins
    requested = request.headers.get("origin")
    return requested if requested and requested in origins else origins[0]


def _client_user_id(user_id: uuid.UUID) -> str:
    """A stable pseudonym for the provider: never the email or our row id."""
    secret = get_settings().secret_key.get_secret_value().encode()
    return hmac.new(secret, f"link-user:{user_id}".encode(), hashlib.sha256).hexdigest()[:32]


LIVE = BankConnection.status != "revoke_pending"


def _count(db: DbSession, caller: Caller) -> int:
    stmt = owned_by(
        select(func.count()).select_from(BankConnection), BankConnection, caller.principal
    ).where(LIVE)
    return int(db.scalar(stmt) or 0)


def _live(db: DbSession, connection_id: uuid.UUID, caller: Caller) -> BankConnection:
    row = get_owned(db, BankConnection, connection_id, caller.principal)
    if row.status == "revoke_pending":  # already disconnected, as far as the user is concerned
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")
    return row


def _still_live(db: DbSession, connection_id: uuid.UUID) -> BankConnection:
    """After waiting on the provider, read the row again, locked: a Disconnect may have
    revoked and deleted it, or marked it revoke_pending, meanwhile (invariant 72). Gone is 404,
    as `_live` answers, and nothing is written."""
    row = db.scalar(
        select(BankConnection)
        .where(BankConnection.id == connection_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None or row.status == "revoke_pending":
        db.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")
    return row


def _require_linking(db: DbSession, caller: Caller) -> None:
    """Reading a bank needs a plan that links (October 24, 2026): once a Connected plan or
    trial ends, its connections are kept (resubscribing picks up where it left off) but not
    read, so neither the provider's data nor its per-connection bill runs on for free."""
    if entitlements(db, caller.user.id).get("bank_links_max") == 0:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="plan_required")


def _require_authorized(row: BankConnection) -> None:
    """Past the permission's end nothing is read until the person renews it (December 6,
    2026): no call reaches the provider."""
    if authorization.expired(row.authorized_at, datetime.now(UTC)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="renew_required")


def _consent_out(text: authorization.ConsentText) -> LinkConsentOut:
    return LinkConsentOut(
        version=authorization.version(),
        points=[LinkConsentPoint(text=p.text, icon=p.icon, head=p.head) for p in text.points],
        lines=text.lines,
        agreement=text.agreement,
    )


def _check_words(consent: LinkConsentIn, institution: str | None) -> None:
    canonical = authorization.text(institution)
    if consent.version != authorization.version():
        raise HTTPException(status.HTTP_409_CONFLICT, detail="consent_outdated")
    if consent.lines != canonical.lines or consent.agreement != canonical.agreement:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="consent_mismatch")


def _record_link_consent(
    db: DbSession,
    caller: Caller,
    request: Request,
    consent: LinkConsentIn,
    *,
    kind: str,
    institution: str | None = None,
) -> LinkConsent:
    _check_words(consent, institution)
    canonical = authorization.text(institution)
    ip = client_ip(request)
    row = LinkConsent(
        user_id=caller.user.id,
        kind=kind,
        version=authorization.version(),
        terms_text="\n".join([*canonical.lines, f"[x] {canonical.agreement}"]),
        agreed_at=datetime.now(UTC),
        ip_hash=pseudonym(ip) if ip else None,
        institution_name=institution,
    )
    db.add(row)
    db.flush()
    return row


def _connection_out(r: BankConnection, now: datetime) -> ConnectionOut:
    return ConnectionOut(
        id=r.id,
        institution_name=r.institution_name,
        created_at=r.created_at,
        status=r.status,
        updates_available=r.updates_available_at is not None,
        new_accounts=_offers_new_accounts(r),
        last_synced_at=r.last_synced_at,
        authorized_at=r.authorized_at,
        renew_by=authorization.ends_at(r.authorized_at),
        renew_due=authorization.renew_due(r.authorized_at, now),
        expired=authorization.expired(r.authorized_at, now),
    )


def _bad_gateway(exc: plaid.LinkError) -> HTTPException:
    if exc.code == "linking_unavailable":
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="linking_unavailable")
    return HTTPException(status.HTTP_502_BAD_GATEWAY, detail=exc.code)


@router.get("")
def linking_status(
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> LinkingOut:
    rows = db.scalars(
        owned_by(select(BankConnection), BankConnection, caller.principal)
        .where(LIVE)
        .order_by(BankConnection.created_at, BankConnection.id)
    ).all()
    # Writes nothing (October 28, 2026): a top-level cross-site GET carries the session
    # cookie, so a link elsewhere could keep a connection alive. "Opening the app" for the
    # 60-day dormancy rule is the pull LinkedSync makes on open, POST .../sync.
    cap = entitlements(db, caller.user.id).get("bank_links_max")
    return LinkingOut(
        available=plaid.configured(),
        max_connections=None if cap is None else int(cap),
        connections=[_connection_out(r, datetime.now(UTC)) for r in rows],
    )


@router.get("/consent")
def link_consent(
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
    connection_id: uuid.UUID | None = None,
) -> LinkConsentOut:
    """The words to read and tick: before a new link, or before renewing one bank's year."""
    if connection_id is None:
        return _consent_out(authorization.text())
    return _consent_out(authorization.text(_live(db, connection_id, caller).institution_name))


@router.post("/{connection_id}/renew", dependencies=[Depends(rate_limited("link_start"))])
def renew(
    connection_id: uuid.UUID,
    body: StartIn,
    caller: Annotated[Caller, Depends(require_unlocked)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> ConnectionOut:
    """Another year of reading this bank, under the words ticked now (December 6, 2026).
    Nothing reaches the provider; a bank that ended access must be linked afresh."""
    _require_linking(db, caller)
    row = _live(db, connection_id, caller)
    if row.status == "revoked":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="connection_revoked")
    consent = _record_link_consent(
        db, caller, request, body.consent, kind="renew", institution=row.institution_name
    )
    row = _still_live(db, connection_id)
    now = datetime.now(UTC)
    row.authorized_at = now
    row.consent_id = consent.id
    row.renew_noticed_at = None
    db.commit()
    return _connection_out(row, now)


@router.get("/{connection_id}/consent")
def agreed(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> AgreedOut:
    """What the person last agreed to for this bank: 404 `none` for a bank linked before the
    words were shown (December 6, 2026); it gets them when it renews."""
    row = _live(db, connection_id, caller)
    consent = db.get(LinkConsent, row.consent_id) if row.consent_id else None
    if consent is None or consent.user_id != caller.user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="none")
    return AgreedOut(
        kind=consent.kind,
        version=consent.version,
        agreed_at=consent.agreed_at,
        lines=consent.terms_text.split("\n"),
    )


@router.post("/start", dependencies=[Depends(rate_limited("link_start"))])
def start(
    body: StartIn,
    caller: Annotated[Caller, Depends(require_step_up)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> StartOut:
    hold_if_recovered(caller.user)  # a day after an email-only recovery (invariant 74)
    if not plaid.configured():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="linking_unavailable")
    check_limit(db, caller.user.id, "bank_links_max", _count(db, caller))
    _check_words(body.consent, None)  # before Plaid is asked for anything
    session_id = uuid.uuid4()
    try:
        link = plaid.create_link_token(
            _client_user_id(caller.user.id),
            f"{_origin(request)}/me/linking/done?session={session_id}",
        )
    except plaid.LinkError as exc:
        raise _bad_gateway(exc) from exc
    consent = _record_link_consent(db, caller, request, body.consent, kind="link")
    db.add(
        LinkSession(
            id=session_id,
            user_id=caller.user.id,
            link_token_encrypted=token_vault.seal(link["link_token"]),
            expires_at=datetime.now(UTC) + timedelta(hours=6),
            consent_id=consent.id,
        )
    )
    db.commit()
    return StartOut(session_id=session_id, url=link["hosted_link_url"])


def _offers_new_accounts(row: BankConnection) -> bool:
    """Linked banks offers "Add them" only on a connection that still reads (invariant 96)."""
    return row.new_accounts_at is not None and row.status in ("ok", "login_required")


def _update_mode(
    db: DbSession, caller: Caller, request: Request, row: BankConnection, *, add_accounts: bool
) -> StartOut:
    session_id = uuid.uuid4()
    try:
        link = plaid.create_link_token(
            _client_user_id(caller.user.id),
            f"{_origin(request)}/me/linking/done?session={session_id}",
            access_token=token_vault.open_(row.access_token_encrypted),
            account_selection=add_accounts,
        )
    except plaid.LinkError as exc:
        raise _bad_gateway(exc) from exc
    row = _still_live(db, row.id)
    db.add(
        LinkSession(
            id=session_id,
            user_id=caller.user.id,
            connection_id=row.id,
            add_accounts=add_accounts,
            link_token_encrypted=token_vault.seal(link["link_token"]),
            expires_at=datetime.now(UTC) + timedelta(hours=6),
        )
    )
    db.commit()
    return StartOut(session_id=session_id, url=link["hosted_link_url"])


@router.post("/{connection_id}/relink", dependencies=[Depends(rate_limited("link_start"))])
def relink(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_unlocked)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> StartOut:
    """Plaid update mode for a connection whose bank wants the user to sign in again. No
    step-up: it restores what the user already allowed and reads nothing new."""
    _require_linking(db, caller)
    row = _live(db, connection_id, caller)
    _require_authorized(row)
    return _update_mode(db, caller, request, row, add_accounts=False)


@router.post("/{connection_id}/add-accounts", dependencies=[Depends(rate_limited("link_start"))])
def add_accounts(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_step_up)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> StartOut:
    """Update mode with account selection (invariant 96): the person picks accounts the bank
    added since they linked it. Step-up and the recovery hold, like a new link, because it
    shares more than before. Same item, so no new connection and no second monthly fee."""
    hold_if_recovered(caller.user)
    _require_linking(db, caller)
    row = _live(db, connection_id, caller)
    _require_authorized(row)
    if row.status == "revoked":  # consent withdrawn at the bank: Disconnect, then link again
        raise HTTPException(status.HTTP_409_CONFLICT, detail="connection_revoked")
    return _update_mode(db, caller, request, row, add_accounts=True)


@router.post("/{connection_id}/new-accounts/dismiss", status_code=status.HTTP_204_NO_CONTENT)
def dismiss_new_accounts(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> None:
    """Not now: the offer goes until Plaid says the bank added another account."""
    row = _live(db, connection_id, caller)
    row.new_accounts_at = None
    db.commit()


def _finish_relink(
    db: DbSession, link_session: LinkSession, now: datetime, caller: Caller, request: Request
) -> FinishOut:
    """After update mode: if the provider reads the item again, it is repaired."""
    row = db.get(BankConnection, link_session.connection_id)
    link_session.finished_at = now
    if row is None or row.status == "revoke_pending":
        db.commit()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")
    try:
        if link_session.add_accounts and not plaid.update_finished(
            token_vault.open_(link_session.link_token_encrypted)
        ):
            db.commit()  # they left Plaid's page: the offer stays (invariant 96)
            return FinishOut(status="cancelled", connections=[])
        shared = plaid.accounts(token_vault.open_(row.access_token_encrypted))
    except plaid.LinkError as exc:
        db.commit()
        if exc.code in ("item_login_required", "pending_expiration"):
            return FinishOut(status="cancelled", connections=[])
        raise _bad_gateway(exc) from exc
    set_status(db, row, "ok")
    row.last_used_at = now
    if link_session.add_accounts:
        # Only the news this trip answered: a NEW_ACCOUNTS_AVAILABLE that came after the trip
        # started is about another account, so its offer stays.
        if row.new_accounts_at is not None and row.new_accounts_at <= link_session.created_at:
            row.new_accounts_at = None
        record(
            db,
            actor_id=link_session.user_id,
            action=AuditAction.BANK_ACCOUNTS_ADDED,
            target=f"bank_connection:{row.id}",
            ip=client_ip(request),
        )
    db.commit()
    if link_session.add_accounts:
        send_alert(
            caller.user.email,
            SecurityEvent.BANK_ACCOUNTS_ADDED,
            device_label=caller.session.device_label,
            at=now,
        )
    return FinishOut(
        status="linked",
        connections=[
            LinkedConnection(
                id=row.id,
                institution_name=row.institution_name,
                created_at=row.created_at,
                accounts=[LinkedAccount(**a) for a in shared],
            )
        ],
    )


@router.post("/finish", dependencies=[Depends(rate_limited("bank_link_finish", key=session_or_ip))])
def finish(
    body: FinishIn,
    caller: Annotated[Caller, Depends(require_unlocked)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> FinishOut:
    # One finish at a time per person (October 28, 2026): the person's row, then the session,
    # both held to the commit, so a second finish of the same session sees it used, and two
    # sessions count the plan's places one after the other.
    db.execute(select(User.id).where(User.id == caller.user.id).with_for_update())
    link_session = db.scalar(
        owned_by(select(LinkSession), LinkSession, caller.principal)
        .where(LinkSession.id == body.session_id)
        .with_for_update()
    )
    if link_session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")
    now = datetime.now(UTC)
    if link_session.finished_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="session_used")
    if link_session.expires_at < now:
        raise HTTPException(status.HTTP_410_GONE, detail="session_expired")
    if link_session.connection_id is not None:
        return _finish_relink(db, link_session, now, caller, request)
    try:
        adds = plaid.link_results(token_vault.open_(link_session.link_token_encrypted))
    except plaid.LinkError as exc:
        raise _bad_gateway(exc) from exc
    link_session.finished_at = now
    if not adds:
        db.commit()
        return FinishOut(status="cancelled", connections=[])

    cap = entitlements(db, caller.user.id).get("bank_links_max")
    room = None if cap is None else max(0, int(cap) - _count(db, caller))
    # Banks with a working connection already (a disconnected or bank-revoked one may be
    # linked afresh). Plaid bills an item while an access token exists, so a duplicate or an
    # over-cap link is never exchanged: its public token simply expires unused.
    have = set(
        db.scalars(
            owned_by(select(BankConnection.institution_id), BankConnection, caller.principal).where(
                BankConnection.status.in_(("ok", "login_required")),
                BankConnection.institution_id.is_not(None),
            )
        )
    )
    linked: list[LinkedConnection] = []
    already: list[str] = []
    failed: list[str] = []
    last_error: plaid.LinkError | None = None
    over_cap = False
    for add in adds:
        if add.institution_id is not None and add.institution_id in have:
            already.append(add.institution_name)
            continue
        if room is not None and len(linked) >= room:
            over_cap = True
            continue
        try:
            access_token, item_id = plaid.exchange(add.public_token)
        except plaid.LinkError as exc:  # no access token exists: nothing to keep or revoke
            failed.append(add.institution_name)
            last_error = exc
            continue
        # From here Plaid bills the item until its token is revoked, so the token is sealed
        # in a row (or revoked) before anything else can fail (October 28, 2026).
        row = db.scalar(select(BankConnection).where(BankConnection.item_id == item_id))
        if row is not None and row.user_id != caller.user.id:
            _drop_token(access_token, "linking.finish.foreign_item")
            failed.append(add.institution_name)
            last_error = plaid.LinkError("provider_error")
            continue
        fresh = row is None
        if row is None:
            row = BankConnection(
                user_id=caller.user.id,
                provider="plaid",
                item_id=item_id,
                institution_name=add.institution_name,
                institution_id=add.institution_id,
                last_used_at=now,
                access_token_encrypted="",
                key_id="",
            )
            db.add(row)
        row.access_token_encrypted = token_vault.seal(access_token)
        row.key_id = token_vault.key_id()
        # A new link is a new permission: its year starts now, under the words ticked first.
        row.authorized_at = now
        row.consent_id = link_session.consent_id
        row.renew_noticed_at = None
        db.flush()
        try:
            shared = plaid.accounts(access_token)
        except plaid.LinkError as exc:
            if fresh:
                # Not usable without its accounts: revoke now, or leave it sealed and hidden
                # as revoke_pending for `stackd-api revoke-links`. Never counted or listed.
                try:
                    revoke(db, row)
                except (plaid.LinkError, token_vault.VaultError):
                    row.status = "revoke_pending"
                db.flush()
            failed.append(add.institution_name)
            last_error = exc
            continue
        if add.institution_id is not None:
            have.add(add.institution_id)
        record(
            db,
            actor_id=caller.user.id,
            action=AuditAction.BANK_CONNECTED,
            target=f"bank_connection:{row.id}",
            ip=client_ip(request),
        )
        linked.append(
            LinkedConnection(
                id=row.id,
                institution_name=row.institution_name,
                created_at=row.created_at,
                accounts=[LinkedAccount(**a) for a in shared],
            )
        )
    db.commit()
    if linked:
        send_alert(
            caller.user.email,
            SecurityEvent.BANK_CONNECTED,
            device_label=caller.session.device_label,
            at=now,
        )
        _watch_unpaid_links(db, caller.user.id, now)
    if last_error is not None and not linked and not already:
        raise _bad_gateway(last_error)
    if over_cap and not linked and not already:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="plan_limit")
    if not linked and already:
        return FinishOut(
            status="already_linked", connections=[], already_linked=already, failed=failed
        )
    return FinishOut(status="linked", connections=linked, already_linked=already, failed=failed)


def _drop_token(access_token: str, where: str) -> None:
    """Revoke a token we can't keep. If the provider refuses, a person is told (the token has
    no row to retry from), and the request carries on."""
    try:
        plaid.remove_item(access_token)
    except plaid.LinkError as exc:
        ops_alerts.report("bank_token_not_revoked", where, exc)


@router.post("/{connection_id}/accounts", dependencies=[Depends(rate_limited("link_sync"))])
def connection_accounts(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> LinkedConnection:
    """Bring a connection to this device (owner, December 6, 2026: "whichever device I log in
    from, it should carry over"): the accounts the person shared, read from the provider and
    passed straight to the device, as finishing a link does. Nothing about them is kept; the
    device then reads the transactions with its own first sync."""
    _require_linking(db, caller)
    row = _live(db, connection_id, caller)
    _require_authorized(row)
    if row.status == "revoked":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="connection_revoked")
    try:
        shared = plaid.accounts(token_vault.open_(row.access_token_encrypted))
    except plaid.LinkError as exc:
        if exc.code in ("item_login_required", "pending_expiration"):
            row = _still_live(db, row.id)
            set_status(db, row, "login_required")
            db.commit()
            raise HTTPException(status.HTTP_409_CONFLICT, detail="login_required") from exc
        raise _bad_gateway(exc) from exc
    row = _still_live(db, row.id)
    row.last_used_at = datetime.now(UTC)
    db.commit()
    return LinkedConnection(
        id=row.id,
        institution_name=row.institution_name,
        created_at=row.created_at,
        accounts=[LinkedAccount(**a) for a in shared],
    )


@router.post("/{connection_id}/sync", dependencies=[Depends(rate_limited("link_sync"))])
def sync(
    connection_id: uuid.UUID,
    body: SyncIn,
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> SyncOut:
    """Pass-through: the provider's changes go to the device and nowhere else. Nothing about
    the transactions is logged or stored; the connection only notes when it was last read."""
    _require_linking(db, caller)
    row = _live(db, connection_id, caller)
    _require_authorized(row)
    if row.status == "revoked":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="connection_revoked")
    try:
        result = plaid.transactions_sync(token_vault.open_(row.access_token_encrypted), body.cursor)
    except plaid.LinkError as exc:
        if exc.code in ("item_login_required", "pending_expiration"):
            row = _still_live(db, row.id)
            set_status(db, row, "login_required")
            row.last_used_at = datetime.now(UTC)  # the app was opened all the same
            db.commit()
            raise HTTPException(status.HTTP_409_CONFLICT, detail="login_required") from exc
        raise _bad_gateway(exc) from exc
    row = _still_live(db, row.id)
    now = datetime.now(UTC)
    row.last_used_at = now
    row.last_synced_at = now
    if not result.has_more:
        row.updates_available_at = None
    if row.status == "login_required":
        set_status(db, row, "ok")
    db.commit()
    return SyncOut(
        added=[SyncTxn(**t) for t in result.added],
        modified=[SyncTxn(**t) for t in result.modified],
        removed=result.removed,
        balances=[SyncBalance(**b) for b in result.balances],
        next_cursor=result.next_cursor,
        has_more=result.has_more,
    )


@router.post("/{connection_id}/cards", dependencies=[Depends(rate_limited("link_sync"))])
def cards(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> CardsOut:
    """Pass-through, like sync: the card facts go to the device and nowhere else."""
    _require_linking(db, caller)
    row = _live(db, connection_id, caller)
    _require_authorized(row)
    if row.status == "revoked":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="connection_revoked")
    try:
        token = token_vault.open_(row.access_token_encrypted)
        found, loans = plaid.liabilities(token)
        held = plaid.investments(token)
    except plaid.LinkError as exc:
        if exc.code in ("item_login_required", "pending_expiration"):
            row = _still_live(db, row.id)
            set_status(db, row, "login_required")
            row.last_used_at = datetime.now(UTC)  # the app was opened all the same
            db.commit()
            raise HTTPException(status.HTTP_409_CONFLICT, detail="login_required") from exc
        raise _bad_gateway(exc) from exc
    row = _still_live(db, row.id)
    row.last_used_at = datetime.now(UTC)
    db.commit()
    return CardsOut(
        cards=[CardDetail(**c) for c in found],
        loans=[LoanDetail(**x) for x in loans],
        investments=[InvestmentDetail(**x) for x in held],
    )


def revoke(db: DbSession, row: BankConnection) -> None:
    """Revoke at the provider, then delete our copy. Raises LinkError if the provider fails."""
    plaid.remove_item(token_vault.open_(row.access_token_encrypted))
    db.delete(row)


@router.delete(
    "/{connection_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(rate_limited("bank_disconnect", key=session_or_ip))],
)
def disconnect(
    connection_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_unlocked)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> None:
    """No step-up: leaving is never harder than joining (docs/security/linking.md). If the
    provider can't be reached, the connection is hidden now and `stackd-api revoke-links`
    keeps trying, so the user is never stuck with a connection they asked to drop."""
    row = _live(db, connection_id, caller)
    try:
        revoke(db, row)
    except (plaid.LinkError, token_vault.VaultError):
        row.status = "revoke_pending"
    record(
        db,
        actor_id=caller.user.id,
        action=AuditAction.BANK_DISCONNECTED,
        target=f"bank_connection:{connection_id}",
        ip=client_ip(request),
    )
    db.commit()
    send_alert(
        caller.user.email,
        SecurityEvent.BANK_DISCONNECTED,
        device_label=caller.session.device_label,
        at=datetime.now(UTC),
    )


def _watch_unpaid_links(db: DbSession, user_id: uuid.UUID, now: datetime) -> None:
    """Accounts that never paid linking more than plans.yaml `linking_alerts` banks in a day
    emails the admins (owner decision, November 28, 2026): throwaway trials running up Plaid's
    monthly fee per bank. Counted from the audit log, so a link revoked since still counts;
    the email carries the count and the limit only."""
    if ever_paid(db, user_id):
        return
    limit = int(load_plans()["linking_alerts"]["unpaid_links_per_day"])
    linked = (
        db.execute(
            select(AuditLog.actor_id).where(
                AuditLog.action == AuditAction.BANK_CONNECTED.value,
                AuditLog.at >= now - timedelta(days=1),
                AuditLog.actor_id.is_not(None),
            )
        )
        .scalars()
        .all()
    )
    paid: dict[uuid.UUID, bool] = {}
    count = 0
    for actor in linked:
        if actor not in paid:
            paid[actor] = ever_paid(db, actor)
        count += 0 if paid[actor] else 1
    if count > limit:
        ops_alerts.notice(
            "unpaid_links",
            "POST /api/linking/finish",
            f"Accounts that never paid linked {count} banks in the last 24 hours (the limit "
            f"is {limit}). Each costs Plaid's monthly fee; check for throwaway trials.",
        )


def disconnect_for_plan(
    db: DbSession, user_id: uuid.UUID, plan: str, *, ip: str | None = None
) -> bool:
    """A live plan that doesn't link never holds a connection (hard constraint 3, invariant
    98): every path that starts one (switching down, buying Private at checkout or in a store)
    calls this, and the sheet before it says so. Each connection is audited and revoked at
    Plaid now, or marked for `stackd-api revoke-links` when Plaid is down. A plan that ends
    (lapsed, paused) is not one: its banks stay unread for a return, and Disconnect stays open
    (invariant 97). True when something was disconnected."""
    limits = load_plans()["plans"].get(plan)  # Founding is Connected: not under "plans"
    if limits is None or limits["bank_links_max"] != 0:
        return False
    rows = db.scalars(
        select(BankConnection).where(
            BankConnection.user_id == user_id, BankConnection.status != "revoke_pending"
        )
    ).all()
    for row in rows:
        record(
            db,
            actor_id=user_id,
            action=AuditAction.BANK_DISCONNECTED,
            target=f"bank_connection:{row.id}",
            ip=ip,
        )
    if rows:
        revoke_all(db, user_id)
    return bool(rows)


def revoke_all(db: DbSession, user_id: uuid.UUID) -> None:
    """Account deletion: revoke every connection. One the provider refuses is marked
    revoke_pending and retried by `stackd-api revoke-links`, never forgotten with a live token
    at the provider; the purge waits for it (deletion.purge_due)."""
    for row in db.scalars(select(BankConnection).where(BankConnection.user_id == user_id)):
        try:
            revoke(db, row)
        except (plaid.LinkError, token_vault.VaultError):
            row.status = "revoke_pending"
    db.flush()
