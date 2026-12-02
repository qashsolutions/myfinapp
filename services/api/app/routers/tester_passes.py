"""Tester passes (owner decision, December 1, 2026; invariant 128; docs/spec.md "Tester passes").

The admin invites up to plans.yaml `tester_passes.max` known people by email. Each person,
signed in with that inbox, reads and ticks the tester agreement once, and their pass starts:
Connected for `days` as a trial with no card asked and the plan's own bank links. It then ends
like any trial. Removing a pass ends its access now; anyone but an admin gets 404 on the
admin routes, as if they were not there.

- GET  /api/billing/pass            mine: is a pass waiting, or running, and the agreement
- POST /api/billing/pass/claim      tick the agreement; the pass starts now
- GET  /api/billing/passes          admin: every pass not removed, and how many are left
- POST /api/billing/passes          admin (step-up): invite an email; it gets the install link
- DELETE /api/billing/passes/{id}   admin (step-up): remove; a running pass ends now
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from app.config import get_settings
from app.db import get_db
from app.models.billing import TesterPass
from app.models.user import User
from app.routers.billing import ConsentIn, ConsentPointOut, ConsentTextOut
from app.rules_server.entitlements import (
    access,
    entitlements,
    is_tester,
    store_entitlements,
    tester_pass_settings,
    trial_settings,
)
from app.security.audit import AuditAction, record
from app.security.client import client_ip
from app.security.csrf import same_site_only
from app.security.hashing import pseudonym
from app.security.principal import Caller, require_step_up, require_unlocked
from app.security.rate_limit import rate_limited, session_or_ip
from app.services import consent_text, plan_history
from app.services.email import get_sender, tester_pass_message
from app.services.otp import canonical_email, normalize_email

router = APIRouter(prefix="/api/billing", tags=["billing"], dependencies=[Depends(same_site_only)])
ADMIN_LIMIT = Depends(rate_limited("tester_pass", key=session_or_ip))


def inbox_hash(email: str) -> str:
    """The inbox a pass matches, as trials count it: maya+2@ and m.aya@gmail.com are one."""
    return pseudonym(canonical_email(email))


def _terms() -> consent_text.ConsentText:
    return consent_text.tester_terms(
        days=int(tester_pass_settings()["days"]), grace_days=int(trial_settings()["grace_days"])
    )


def _terms_out() -> ConsentTextOut:
    text = _terms()
    return ConsentTextOut(
        version=consent_text.TESTER_VERSION,
        points=[
            ConsentPointOut(text=p.text, icon=p.icon, head=p.head)  # type: ignore[arg-type]
            for p in text.points
        ],
        lines=text.lines,
        agreement=text.agreement,
    )


def _mine(db: DbSession, user: User) -> TesterPass | None:
    return db.scalar(
        select(TesterPass).where(
            TesterPass.email_hash == inbox_hash(user.email), TesterPass.revoked_at.is_(None)
        )
    )


class PassOut(BaseModel):
    # waiting: a pass for this inbox not yet started; running; none.
    state: Literal["none", "waiting", "running"]
    days: int
    ends_at: datetime | None = None
    consent: ConsentTextOut | None = None


@router.get("/pass")
def my_pass(
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> PassOut:
    days = int(tester_pass_settings()["days"])
    row = _mine(db, caller.user)
    if row is None or (row.claimed_by is not None and row.claimed_by != caller.user.id):
        return PassOut(state="none", days=days)
    if row.claimed_by is None:
        return PassOut(state="waiting", days=days, consent=_terms_out())
    return PassOut(state="running", days=days, ends_at=caller.user.trial_ends_at)


class ClaimIn(BaseModel):
    consent: ConsentIn


@router.post("/pass/claim")
def claim_pass(
    body: ClaimIn,
    caller: Annotated[Caller, Depends(require_unlocked)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> dict:
    """Start the pass once the agreement is ticked. A 3-day trial running or ended gives way to
    it; someone on a paid plan, or covered by a partner's, has nothing to start (409)."""
    row = db.scalar(
        select(TesterPass)
        .where(
            TesterPass.email_hash == inbox_hash(caller.user.email),
            TesterPass.revoked_at.is_(None),
        )
        .with_for_update()
    )
    if row is None or (row.claimed_by is not None and row.claimed_by != caller.user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")
    if row.claimed_by == caller.user.id:
        return entitlements(db, caller.user.id)  # already running: nothing changes
    if access(db, caller.user)["state"] in ("subscribed", "paused", "ended"):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="pass_not_available")
    terms = _terms()
    consent = body.consent
    if consent.version != consent_text.TESTER_VERSION:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="consent_outdated")
    if consent.lines != terms.lines or consent.agreement != terms.agreement:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="consent_mismatch")
    now = datetime.now(UTC)
    row.claimed_by = caller.user.id
    row.claimed_at = now
    row.agreed_version = consent_text.TESTER_VERSION
    row.agreed_text = "\n".join([*terms.lines, f"[x] {terms.agreement}"])
    caller.user.trial_plan = "connected"
    caller.user.trial_ends_at = now + timedelta(days=int(tester_pass_settings()["days"]))
    plan_history.add(db, caller.user.id, "trial_started", "connected", at=now)
    store_entitlements(db, caller.user.id)
    record(
        db,
        actor_id=caller.user.id,
        action=AuditAction.TESTER_PASS,
        target="pass:claimed",
        ip=client_ip(request),
    )
    db.commit()
    return entitlements(db, caller.user.id)


class PassRow(BaseModel):
    id: uuid.UUID
    email: str
    state: Literal["invited", "running", "ended"]
    invited_at: datetime
    started_at: datetime | None = None
    ends_at: datetime | None = None


class PassesOut(BaseModel):
    max: int
    left: int
    days: int
    passes: list[PassRow]


def _admin(caller: Caller) -> None:
    if not is_tester(caller.user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")


def _passes(db: DbSession) -> PassesOut:
    cfg = tester_pass_settings()
    rows = list(
        db.scalars(
            select(TesterPass)
            .where(TesterPass.revoked_at.is_(None))
            .order_by(TesterPass.created_at, TesterPass.id)
        )
    )
    now = datetime.now(UTC)
    out: list[PassRow] = []
    for row in rows:
        user = db.get(User, row.claimed_by) if row.claimed_by else None
        ends = user.trial_ends_at if user is not None else None
        state: Literal["invited", "running", "ended"] = (
            "invited" if row.claimed_by is None else "running" if ends and ends > now else "ended"
        )
        out.append(
            PassRow(
                id=row.id,
                email=row.email,
                state=state,
                invited_at=row.created_at,
                started_at=row.claimed_at,
                ends_at=ends if row.claimed_by else None,
            )
        )
    return PassesOut(
        max=int(cfg["max"]),
        left=max(0, int(cfg["max"]) - len(rows)),
        days=int(cfg["days"]),
        passes=out,
    )


@router.get("/passes")
def list_passes(
    caller: Annotated[Caller, Depends(require_unlocked)],
    db: Annotated[DbSession, Depends(get_db)],
) -> PassesOut:
    _admin(caller)
    return _passes(db)


class InviteIn(BaseModel):
    email: str = Field(min_length=3, max_length=320)


@router.post("/passes", dependencies=[ADMIN_LIMIT])
def add_pass(
    body: InviteIn,
    caller: Annotated[Caller, Depends(require_step_up)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> PassesOut:
    _admin(caller)
    email = normalize_email(body.email)
    if "@" not in email or email.startswith("@") or email.endswith("@"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="invalid_email")
    cfg = tester_pass_settings()
    taken = db.scalar(
        select(func.count()).select_from(TesterPass).where(TesterPass.revoked_at.is_(None))
    )
    if (taken or 0) >= int(cfg["max"]):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="passes_full")
    db.add(TesterPass(email=email, email_hash=inbox_hash(email), invited_by=caller.user.id))
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="pass_exists") from None
    record(
        db,
        actor_id=caller.user.id,
        action=AuditAction.TESTER_PASS,
        target="pass:added",
        ip=client_ip(request),
    )
    db.commit()
    link = f"{get_settings().origins[0].rstrip('/')}/install"
    get_sender().send(tester_pass_message(email, link, days=int(cfg["days"])))
    return _passes(db)


@router.delete("/passes/{pass_id}", dependencies=[ADMIN_LIMIT])
def remove_pass(
    pass_id: uuid.UUID,
    caller: Annotated[Caller, Depends(require_step_up)],
    request: Request,
    db: Annotated[DbSession, Depends(get_db)],
) -> PassesOut:
    """An invite not yet used goes entirely; a used one is kept without its email, and a pass
    still running ends now (then the trial's usual 7 days to download)."""
    _admin(caller)
    row = db.get(TesterPass, pass_id, with_for_update=True)
    if row is None or row.revoked_at is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="not_found")
    now = datetime.now(UTC)
    if row.claimed_by is None:
        db.delete(row)
    else:
        end_pass(db, row, now=now)
        if (user := db.get(User, row.claimed_by)) is not None:
            store_entitlements(db, user.id)
    record(
        db,
        actor_id=caller.user.id,
        action=AuditAction.TESTER_PASS,
        target="pass:removed",
        ip=client_ip(request),
    )
    db.commit()
    return _passes(db)


def end_pass(db: DbSession, row: TesterPass, *, now: datetime) -> None:
    """Remove a used pass: its access ends now if still running, and its email goes."""
    row.revoked_at = now
    row.email = "removed"
    user = db.get(User, row.claimed_by) if row.claimed_by else None
    if user is not None and user.trial_ends_at and user.trial_ends_at > now:
        user.trial_ends_at = now
