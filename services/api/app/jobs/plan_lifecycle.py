"""Trials and plan ends (owner decision, October 14, 2026). Run hourly by `jobs-loop`.

- The day before a free trial or a cancelled plan ends (plans.yaml `reminder_days_before`):
  one "ends on …" email with a link to choose a plan (users.ending_notice_for remembers
  which end date it was for); for a trial, one push beside it with fixed words.
- A Founding term (owner decision, October 28, 2026): an email and a push 30, 7 and 1 day
  before it ends (plans.yaml `founding.reminder_days_before`; the last one sent is kept in
  subscriptions.founding_reminded_days, so each goes once), then "ended" on the day.
- When it has ended with no subscription: a friendly "your trial (or plan) has wrapped up"
  email (Founding's own on the day it ends), then one
  reminder a day for the rest of the 7 days (users.lapsed_notice_for, lapsed_reminded_on), each
  with the fixed push to devices that allowed alerts (October 20, 2026).
- An inbox that may not buy again (a payment the bank flagged as fraud, refunded in full,
  October 25, 2026) gets one honest note instead (the bank returned the payment; download your
  data; the closing date), no daily reminders, and a closing email that doesn't invite signing
  up again. A lost dispute is never here: its account is `ended` and stays open (owner).
- Seven days later: the account is closed through `deletion.soft_delete(plan_ended=True)`, and
  a last email says so; devices keep what they hold until the person decides (not erased).
Emails carry a link and dates, never amounts.

A household of two is one plan (owner decision, October 29, 2026; invariant 54): the partner the
holder's plan covers gets the same notices for that plan (ending soon, Founding's stages, ended,
the daily reminders), each saying it is the plan they share, and the same 7 days; the two
accounts close in the same run. Someone the shared plan stopped covering (they left, or its
holder did) gets the ended note for that and their own 7 days.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.models.billing import Subscription
from app.models.household import HouseholdMember
from app.models.linking import BankConnection
from app.models.notification import NotificationSettings
from app.models.user import User
from app.rules_server import notify as notify_rules
from app.rules_server.entitlements import (
    access,
    active_subscription,
    ever_paid,
    household_pair,
    household_plan,
    load_plans,
    past_due_days,
    trial_settings,
)
from app.security.audit import AuditAction, record
from app.services import email, ops_alerts, stripe_billing
from app.services.alerts import (
    FOUNDING_ENDED_LABEL,
    FOUNDING_ENDS_SOON_LABEL,
    PLAN_ENDED_LABEL,
    TRIAL_ENDS_TOMORROW_LABEL,
)
from app.services.deletion import soft_delete
from app.services.email import plan_link
from app.services.plan_end import end_reason
from app.services.stripe_billing import is_blocked


def _day(db: DbSession, user: User, when: datetime) -> str:
    """The calendar day in the person's own time zone (the one alerts use; UTC when they never
    set one). In UTC an evening end in the US read as the next day, promising a day more than
    the account had (round 6, November 29, 2026)."""
    tz = db.scalar(
        select(NotificationSettings.timezone).where(NotificationSettings.user_id == user.id)
    )
    local = when.astimezone(notify_rules.zone(tz or "UTC"))
    return f"{local:%B} {local.day}, {local.year}"


def _ending(db: DbSession, user: User, now: datetime) -> tuple[datetime, bool] | None:
    """The end coming up for this account (trial or cancelled paid plan), if any."""
    state = access(db, user, now=now)
    if state["state"] == "trial":
        return state["trial_ends_at"], True
    return _paid_ending(db, user, now)


def _on_pass(db: DbSession, user: User, now: datetime) -> bool:
    """A trial that is a tester pass (invariant 128): its notes say so."""
    state = access(db, user, now=now)
    return state["state"] == "trial" and bool(state.get("pass"))


def _paid_ending(db: DbSession, user: User, now: datetime) -> tuple[datetime, bool] | None:
    sub = active_subscription(db, user.id, now=now)
    if sub is not None and sub.status == "canceled" and sub.ends_at is not None:
        return sub.ends_at, False
    if sub is not None and sub.cancel_at_period_end and sub.renews_at is not None:
        return sub.renews_at, False
    return None


def _push(
    db: DbSession,
    user_id: uuid.UUID,
    now: datetime,
    *,
    body: str = PLAN_ENDED_LABEL,
    tag: str = "plan-ended",
) -> None:
    """The same fixed words to every device that allowed alerts; no amounts, no dates."""
    from app.jobs import alert_dispatch  # noqa: PLC0415 - keeps the job imports light

    alert_dispatch._deliver(
        db, user_id, {"title": "Qash", "body": body, "tag": tag, "url": "/me/plan"}, now
    )


def run(
    db: DbSession, *, now: datetime | None = None, only: set[uuid.UUID] | None = None
) -> dict[str, int]:
    """`only` limits the run to some accounts (tests)."""
    now = now or datetime.now(UTC)
    before = timedelta(days=int(trial_settings()["reminder_days_before"]))
    counts = {"ending_soon": 0, "ended": 0, "reminded": 0, "deleted": 0}
    _end_long_past_due(db, now, only)
    candidates = {
        *db.scalars(select(User.id).where(User.deleted_at.is_(None), User.trial_plan.is_not(None))),
        *db.scalars(select(Subscription.user_id).distinct()),
        # A household's partner may have no plan of their own (invariant 54).
        *db.scalars(select(HouseholdMember.user_id).where(HouseholdMember.left_at.is_(None))),
        *db.scalars(select(User.id).where(User.household_cover_ended_at.is_not(None))),
    }
    sender = email.get_sender()
    for user_id in sorted(candidates if only is None else candidates & only):
        # Each account on its own (October 28, 2026): a failure (an email refused, a database
        # error) rolls back only that account's stamps, to be tried again next hour, and each
        # account is committed once its emails went, so a later failure never re-sends them.
        try:
            with db.begin_nested():
                _one(db, user_id, now, before, sender, counts)
            db.commit()
        except Exception as exc:  # noqa: BLE001 - reported, and the run goes on
            db.rollback()
            ops_alerts.report("plan_lifecycle_failed", "plan_lifecycle.run", exc)
    return counts


def _end_long_past_due(db: DbSession, now: datetime, only: set[uuid.UUID] | None) -> int:
    """A Stripe renewal still failing `past_due.days` after its first failed payment is
    cancelled at Stripe (invariant 100): the plan already stopped counting then, and this makes
    Stripe agree, so its retries can't charge later and a new plan can be bought. Store plans
    are left to their store; the limit still applies to them."""
    ended = 0
    since = now - timedelta(days=past_due_days())
    rows = db.scalars(
        select(Subscription).where(
            Subscription.source == "stripe",
            Subscription.status == "past_due",
            Subscription.past_due_since.is_not(None),
            Subscription.past_due_since <= since,
        )
    ).all()
    for row in rows:
        if only is not None and row.user_id not in only:
            continue
        try:
            with db.begin_nested():
                if row.external_id:
                    stripe_billing.cancel_now(row.external_id)
                row.status = "canceled"
                row.ends_at = now
                row.renews_at = None
                row.cancel_at_period_end = False
            db.commit()
            ended += 1
        except Exception as exc:  # noqa: BLE001 - reported; tried again next hour
            db.rollback()
            ops_alerts.report("past_due_cancel_failed", "plan_lifecycle.past_due", exc)
    return ended


def _holds_bank(db: DbSession, user_id: uuid.UUID) -> bool:
    return (
        db.scalar(
            select(BankConnection.id).where(
                BankConnection.user_id == user_id, BankConnection.status != "revoke_pending"
            )
        )
        is not None
    )


def _trial_banks_go(db: DbSession, user: User) -> bool:
    """A trial with nothing ever paid links banks only while it runs (invariant 99)."""
    return not ever_paid(db, user.id) and _holds_bank(db, user.id)


def _drop_trial_banks(db: DbSession, user: User) -> bool:
    """Revoke a never-paid trial's banks once it has ended (invariant 99): each audited, revoked
    at Plaid now or marked for `stackd-api revoke-links`. True when something went."""
    if not _trial_banks_go(db, user):
        return False
    from app.routers.linking import revoke_all  # noqa: PLC0415 - router import cycle

    for row in db.scalars(
        select(BankConnection).where(
            BankConnection.user_id == user.id, BankConnection.status != "revoke_pending"
        )
    ):
        record(
            db,
            actor_id=user.id,
            action=AuditAction.BANK_AUTO_REVOKED,
            target=f"bank_connection:{row.id}",
        )
    revoke_all(db, user.id)
    return True


def _one(
    db: DbSession,
    user_id: uuid.UUID,
    now: datetime,
    before: timedelta,
    sender: email.EmailSender,
    counts: dict[str, int],
) -> None:
    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None:
        return
    found = household_plan(db, user, now=now)
    state = found.access
    shared = found.shared  # in a household of two: the notices say it's the plan they share
    if found.covered:
        assert found.holder_id is not None
        _covered_notices(db, user, found.holder_id, now, before, sender, counts)
        return
    sub = active_subscription(db, user.id, now=now)
    if sub is not None and sub.plan == "founding" and sub.ends_at is not None:
        _founding_reminder(db, user, sub, now, sender, counts, shared=shared)
        return
    ending = _ending(db, user, now)
    if ending is not None:
        end, trial = ending
        if end - now <= before and user.ending_notice_for != end:
            sender.send(
                email.plan_ending_message(
                    user.email,
                    _day(db, user, end),
                    plan_link(),
                    trial,
                    shared=shared,
                    banks=trial and _trial_banks_go(db, user),
                    tester=trial and _on_pass(db, user, now),
                )
            )
            if trial:
                # Beside the email, once (owner, October 28, 2026); nothing daily in a trial.
                _push(db, user.id, now, body=TRIAL_ENDS_TOMORROW_LABEL, tag="trial-ends")
            user.ending_notice_for = end
            counts["ending_soon"] += 1
        return
    if state["state"] != "lapsed":
        return
    dropped = end_reason(db, user, state) == "trial" and _drop_trial_banks(db, user)
    if state.get("split_guest"):
        # In a split group: a guest now, never deleted for it (owner decision, November 8,
        # 2026). One note per end; leaving every group starts the usual 7 days and notes.
        if user.split_guest_notice_for != state["ended_at"]:
            sender.send(
                email.plan_ended_guest_message(
                    user.email, plan_link(), trial=end_reason(db, user, state) == "trial"
                )
            )
            user.split_guest_notice_for = state["ended_at"]
            _push(db, user.id, now)
            counts["ended"] += 1
        return
    ended, delete_at = state["ended_at"], state["delete_at"]
    # The payment was refunded as possible fraud and this inbox may not buy again: honest
    # notes with no "keep going" (October 25, 2026).
    # Why it ended: the one reading the Plan screen shows too (invariant 73).
    reason = end_reason(db, user, state)
    blocked = reason == "payment_returned"
    pair = household_pair(db, user.id)
    # The holder lost a dispute (owner decision, October 29, 2026): the one their plan covered
    # hears only that the plan that covered them ended, never about the dispute, and the notes
    # don't say it ends for both (the holder's account is `ended`, not lapsed).
    if reason == "holder_lost":
        shared = False
    # Never closed without the ended email for this end (invariant 68): an account whose end
    # moved later than its notice (a household's plan, read again) hears of it first.
    if now >= delete_at and user.lapsed_notice_for == ended:
        # Both accounts of a household close together (invariant 54): a partner whose 7 days
        # are over too goes in this run, read before this closing splits the household.
        together = [user]
        for other_id in pair or ():
            other = db.get(User, other_id)
            if other is None or other.id == user.id or other.deleted_at is not None:
                continue
            theirs = access(db, other, now=now)
            if (
                theirs["state"] == "lapsed"
                and theirs["delete_at"] is not None  # a split guest is never closed for it
                and now >= theirs["delete_at"]
                and other.lapsed_notice_for == theirs["ended_at"]
            ):
                together.append(other)
        for person in together:
            address, welcome_back = person.email, not is_blocked(db, person)
            record(
                db, actor_id=person.id, action=AuditAction.DELETE_REQUESTED, target="plan_lapsed"
            )
            soft_delete(db, person, now=now, plan_ended=True)
            sender.send(
                email.account_deleted_after_plan_message(
                    # "closed both accounts" only when both did close
                    address,
                    welcome_back=welcome_back,
                    shared=shared and len(together) > 1,
                )
            )
            counts["deleted"] += 1
    elif user.lapsed_notice_for != ended:
        founding = reason == "founding"
        if blocked:
            sender.send(
                email.plan_ended_payment_returned_message(user.email, _day(db, user, delete_at))
            )
        elif reason == "holder_lost":
            sender.send(
                email.household_plan_ended_message(
                    user.email, _day(db, user, delete_at), plan_link()
                )
            )
        elif reason in ("cover_ended", "cover_switched"):
            sender.send(
                email.household_cover_ended_message(
                    user.email,
                    _day(db, user, delete_at),
                    plan_link(),
                    switched=reason == "cover_switched",
                )
            )
        elif founding:
            sender.send(
                email.founding_ended_message(
                    user.email, _day(db, user, delete_at), plan_link(), shared=shared
                )
            )
        else:
            sender.send(
                email.plan_ended_message(
                    user.email,
                    _day(db, user, delete_at),
                    plan_link(),
                    trial=reason == "trial",
                    shared=shared,
                    banks_disconnected=dropped,
                )
            )
        user.lapsed_notice_for = ended
        user.lapsed_reminded_on = now.date()
        if not blocked and founding:
            _push(db, user.id, now, body=FOUNDING_ENDED_LABEL, tag="founding-ended")
        else:
            _push(db, user.id, now)
        counts["ended"] += 1
    elif not blocked and user.lapsed_reminded_on != now.date():
        # One friendly note a day for the rest of the 7 days (owner, October 20, 2026).
        days_left = max(1, -(-int((delete_at - now).total_seconds()) // 86400))
        sender.send(
            email.plan_lapsed_reminder_message(
                user.email, _day(db, user, delete_at), days_left, plan_link(), shared=shared
            )
        )
        user.lapsed_reminded_on = now.date()
        _push(db, user.id, now)
        counts["reminded"] += 1


def _founding_reminder(
    db: DbSession,
    user: User,
    sub: Subscription,
    now: datetime,
    sender: email.EmailSender,
    counts: dict[str, int],
    *,
    shared: bool = False,
    covered: bool = False,
) -> None:
    """The reminder due now for a Founding term that is ending, once each: only the nearest
    stage, so a run that missed one (an outage) never sends two at once. `covered`: `user` is
    the partner the holder's term covers, whose own row says which stage they had."""
    assert sub.ends_at is not None
    left = sub.ends_at - now
    due = [d for d in load_plans()["founding"]["reminder_days_before"] if left <= timedelta(days=d)]
    if not due:
        return
    stage = int(min(due))
    if covered:
        sent = user.shared_reminded_days if user.ending_notice_for == sub.ends_at else None
    else:
        sent = sub.founding_reminded_days
    if sent is not None and sent <= stage:
        return
    sender.send(
        email.founding_ending_message(
            user.email,
            _day(db, user, sub.ends_at),
            plan_link(),
            tomorrow=left <= timedelta(days=1),
            shared=shared or covered,
        )
    )
    _push(db, user.id, now, body=FOUNDING_ENDS_SOON_LABEL, tag="founding-ends")
    if covered:
        user.ending_notice_for = sub.ends_at
        user.shared_reminded_days = stage
    else:
        sub.founding_reminded_days = stage
    counts["ending_soon"] += 1


def _covered_notices(
    db: DbSession,
    user: User,
    holder_id: uuid.UUID,
    now: datetime,
    before: timedelta,
    sender: email.EmailSender,
    counts: dict[str, int],
) -> None:
    """The partner a household's plan covers hears what its holder hears about that plan
    ending (invariant 54), stamped on their own row so each goes to them once."""
    holder = db.get(User, holder_id)
    if holder is None:
        return
    sub = active_subscription(db, holder.id, now=now)
    if sub is not None and sub.plan == "founding" and sub.ends_at is not None:
        _founding_reminder(db, user, sub, now, sender, counts, covered=True)
        return
    ending = _ending(db, holder, now)
    if ending is None:
        return
    end, trial = ending
    if end - now <= before and user.ending_notice_for != end:
        sender.send(
            email.plan_ending_message(
                user.email,
                _day(db, user, end),
                plan_link(),
                trial,
                shared=True,
                banks=trial and _trial_banks_go(db, user),
            )
        )
        if trial:
            _push(db, user.id, now, body=TRIAL_ENDS_TOMORROW_LABEL, tag="trial-ends")
        user.ending_notice_for = end
        counts["ending_soon"] += 1
