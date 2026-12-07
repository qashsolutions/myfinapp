"""Revoke bank connections nobody should still hold (Phase 3, chunk 3.4; docs/security/linking.md).

`stackd-api revoke-links` runs this on a schedule:

1. **Pending:** connections marked revoke_pending (Disconnect or deletion while the provider was
   down) and every connection of a deleted account are revoked at the provider and deleted. One
   the provider still refuses stays for the next run.
2. **Dormant:** a live connection not used for `STACKD_LINK_DORMANT_DAYS` (60, the spec) is
   revoked the same way, audited as BANK_AUTO_REVOKED, and its owner gets an always-on email
   saying what happened and that their accounts and entries stay on the device.
3. **Renew notice (December 6, 2026):** a bank whose year of permission ends within
   `linking.renew_notice_days` gets one "Keep reading?" email per term (renew_noticed_at).
   Past the end the routes refuse reads (renew_required); the bank then goes unused and the
   dormancy rule above revokes it in time.
4. **Plaid's cap (December 6, 2026):** once live connections reach each of plans.yaml
   `linking.plaid_item_warn` (150, 180 of the plan's 200), the admins get one email, counts only.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session as DbSession

from app.config import get_settings
from app.linking import authorization, plaid, token_vault
from app.models.linking import BankConnection
from app.models.user import User
from app.routers.linking import revoke
from app.rules_server.entitlements import load_plans
from app.security.audit import AuditAction, record
from app.services import ops_alerts
from app.services.security_alerts import SecurityEvent, send_alert


def revoke_due(db: DbSession, *, now: datetime | None = None) -> dict[str, int]:
    now = now or datetime.now(UTC)
    counts = {"pending_revoked": 0, "dormant_revoked": 0, "failed": 0, "renew_noticed": 0}
    if not plaid.configured():
        return counts

    pending = db.scalars(
        select(BankConnection)
        .join(User, User.id == BankConnection.user_id)
        .where(or_(BankConnection.status == "revoke_pending", User.deleted_at.is_not(None)))
    ).all()
    for row in pending:
        try:
            revoke(db, row)
            db.commit()
            counts["pending_revoked"] += 1
        except (plaid.LinkError, token_vault.VaultError):
            db.rollback()
            counts["failed"] += 1

    cutoff = now - timedelta(days=get_settings().link_dormant_days)
    dormant = db.execute(
        select(BankConnection, User)
        .join(User, User.id == BankConnection.user_id)
        .where(
            BankConnection.status != "revoke_pending",
            BankConnection.last_used_at < cutoff,
            User.deleted_at.is_(None),
        )
    ).all()
    for row, user in dormant:
        connection_id, email = row.id, user.email
        try:
            revoke(db, row)
        except (plaid.LinkError, token_vault.VaultError):
            row.status = "revoke_pending"  # hidden now; the next run retries
            db.commit()
            counts["failed"] += 1
            continue
        record(
            db,
            actor_id=user.id,
            action=AuditAction.BANK_AUTO_REVOKED,
            target=f"bank_connection:{connection_id}",
        )
        db.commit()
        send_alert(email, SecurityEvent.BANK_AUTO_REVOKED, device_label="", at=now)
        counts["dormant_revoked"] += 1

    notice_from = now - timedelta(days=authorization.days() - authorization.notice_days())
    due = db.execute(
        select(BankConnection, User)
        .join(User, User.id == BankConnection.user_id)
        .where(
            BankConnection.status.in_(("ok", "login_required")),
            BankConnection.authorized_at <= notice_from,
            BankConnection.renew_noticed_at.is_(None),
            User.deleted_at.is_(None),
        )
    ).all()
    for row, user in due:
        row.renew_noticed_at = now
        db.commit()
        end = authorization.ends_at(row.authorized_at)
        send_alert(
            user.email,
            SecurityEvent.BANK_RENEW_DUE,
            device_label="",
            at=now,
            bank=row.institution_name,
            ends=f"{end:%b} {end.day}, {end.year}",
        )
        counts["renew_noticed"] += 1

    counts["plaid_items"] = _warn_near_cap(db)
    return counts


def _warn_near_cap(db: DbSession) -> int:
    """Live connections against Plaid's cap: past each warning line, one admin email (the job
    runs daily, and `notice` sends a kind at most once an hour). Counts only."""
    live = int(
        db.scalar(
            select(func.count())
            .select_from(BankConnection)
            .where(BankConnection.status != "revoke_pending")
        )
        or 0
    )
    settings = load_plans().get("linking", {})
    cap = int(settings.get("plaid_item_cap") or 0)
    crossed = [n for n in settings.get("plaid_item_warn") or [] if live >= int(n)]
    if cap and crossed:
        ops_alerts.notice(
            f"plaid_items_{max(crossed)}",
            "jobs.link_revoke",
            f"Plaid connections: {live} live of the plan's {cap}. Ask Plaid to raise the cap "
            "before it stops new links.",
        )
    return live
