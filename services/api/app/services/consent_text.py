"""The words someone reads and ticks before paying, switching or cancelling (docs/spec.md
"Plans & billing": "Before you subscribe", "Change your plan", "If you cancel").

The server is the only source (October 28, 2026): the app shows these lines as the server
built them and sends them back, and the billing routes rebuild them from the same facts and
refuse anything else (409 `consent_mismatch`), so a modified client can never store its own
text under a valid CONSENT_VERSION. The wording itself is unchanged from what the app built
before (apps/web PlanScreen, version 2026-10-24); a change to it bumps CONSENT_VERSION.

Pure: every input is passed in (prices from plans.yaml, the moment, the device's time zone).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta, tzinfo
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# The "Before you subscribe" wording. Bump it whenever any line below changes; an app holding
# an older version gets 409 consent_outdated and loads the terms again.
CONSENT_VERSION = "2026-12-06"

# During a trial the first charge is on the trial-end day (owner decision, October 28, 2026),
# through Stripe's trial or, closer than 49 hours, a billing cycle anchored on the trial end.
# Under 31 minutes left the first charge is today (stripe_billing.ANCHOR_MIN, repeated here
# so this module stays pure).
ANCHOR_MIN = timedelta(minutes=31)

SHORT = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

# How to pay, as three short lines (owner, November 24, 2026; was one paragraph).
PAY_WITH = (
    ("A card from a US bank (Visa, Mastercard, Amex, Discover) or a US bank account.", "card"),
    ("Paid through Stripe. We never see your card or bank details.", "lock"),
    ("A bank payment takes up to 4 business days; your plan starts then.", "clock"),
)
CANCEL_AGREEMENT = "I have read and understood these terms."

# The tester agreement (owner decision, December 1, 2026; invariant 128): ticked once before a
# tester pass starts. Bump TESTER_VERSION whenever a line below changes.
TESTER_VERSION = "t-2026-12-05"
TESTER_AGREEMENT = "I understand this is an early test."


@dataclass(frozen=True)
class Point:
    text: str
    icon: str | None = None  # price, renew, cancel, card, lock, clock, term, refund, unlink
    head: str | None = None  # the cancel sheet's one- or two-word headline


@dataclass(frozen=True)
class ConsentText:
    points: list[Point] = field(default_factory=list)
    agreement: str = ""

    @property
    def lines(self) -> list[str]:
        """What is sent back and kept: one line per point, its headline first when it has one."""
        return [f"{p.head}: {p.text}" if p.head else p.text for p in self.points]


def zone(name: str | None) -> tzinfo:
    """The device's time zone for dates; UTC when it sent none or one we don't know."""
    if not name:
        return UTC
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return UTC


def money(cents: int) -> str:
    """4217 → "$42.17", 123456 → "$1,234.56" (as apps/web lib/format.ts formatCents)."""
    sign = "−" if cents < 0 else ""
    cents = abs(cents)
    return f"{sign}${cents // 100:,}.{cents % 100:02d}"


def day(at: datetime, tz: tzinfo) -> str:
    """A moment → "Oct 9, 2027" on the device's calendar (as formatDate)."""
    if at.tzinfo is None:
        at = at.replace(tzinfo=UTC)
    local = at.astimezone(tz)
    return f"{SHORT[local.month - 1]} {local.day}, {local.year}"


def _price(plans: dict[str, Any], plan: str, interval: str) -> int:
    return int(plans["plans"][plan]["price_cents"][interval])


def _label(plans: dict[str, Any], plan: str) -> str:
    return str(plans["founding"]["label"] if plan == "founding" else plans["plans"][plan]["label"])


def agreement(plan: str, interval: str | None) -> str:
    """The box people tick."""
    if plan == "founding":
        return "I understand this is one payment for the whole term, and it doesn't renew."
    if interval == "yearly":
        return (
            "I understand my plan renews every year until I cancel, cancelling refunds nothing, "
            "and deleting my account early charges the months used at the monthly price."
        )
    return "I understand my plan renews every month until I cancel."


def _refund_point(plans: dict[str, Any], plan: str, interval: str) -> Point:
    """Leaving (owner decisions, October 17 and 22, 2026): a yearly plan deleted early pays the
    monthly price for the months used, this one included."""
    if interval == "yearly":
        monthly = money(_price(plans, plan, "monthly"))
        return Point(
            f"Delete your account early: the months used, this one included, cost the monthly "
            f"price ({monthly}); the rest of the year comes back, less Stripe's fee.",
            "refund",
        )
    return Point(
        "Delete your account: we keep this month; any credit comes back, less Stripe's fee.",
        "refund",
    )


def _pay_with() -> list[Point]:
    return [Point(text, icon) for text, icon in PAY_WITH]


def _switch_point(plans: dict[str, Any]) -> Point:
    days = int(plans["changes"]["downgrade_after_days"])
    return Point(
        f"Switch up any time for the difference. Switch down from {days} days in; the rest "
        "becomes credit.",
        "renew",
    )


def _unlink_point(plans: dict[str, Any], plan: str) -> Point:
    """A plan that doesn't link, for someone holding a bank connection (hard constraint 3)."""
    return Point(
        f"{_label(plans, plan)} doesn't link banks: yours are disconnected now. Accounts and "
        "entries stay.",
        "unlink",
    )


def purchase(
    plans: dict[str, Any],
    plan: str,
    interval: str | None,
    *,
    trial_ends_at: datetime | None,
    now: datetime,
    tz: tzinfo,
    disconnects_banks: bool = False,
) -> ConsentText:
    """ "Before you subscribe": what a new plan costs, how it renews, cancels and refunds.
    `disconnects_banks`: the person holds a bank connection and this plan doesn't link, so it
    goes when the plan starts (invariant 98), said in the switch-down sheet's own words."""
    if plan == "founding":
        founding = plans["founding"]
        return ConsentText(
            [
                Point(
                    f"{money(int(founding['one_time_cents']))} today, once. No renewal.", "price"
                ),
                Point(f"{int(founding['term_years'])} years of Connected, every feature.", "term"),
                Point("Pick a plan before it ends, or download within 7 days.", "cancel"),
                Point(
                    "Delete your account: we keep this month and refund the rest, less Stripe's "
                    "fee.",
                    "refund",
                ),
                *_pay_with(),
            ],
            agreement(plan, None),
        )
    assert interval in ("monthly", "yearly")
    per = "year" if interval == "yearly" else "month"
    price = money(_price(plans, plan, interval))
    if trial_ends_at is not None and trial_ends_at.tzinfo is None:
        trial_ends_at = trial_ends_at.replace(tzinfo=UTC)
    # During a trial the card is saved now and first charged when the trial ends (the
    # checkout passes the same end).
    trial = (
        day(trial_ends_at, tz)
        if trial_ends_at is not None and trial_ends_at - now >= ANCHOR_MIN
        else None
    )
    points = [
        Point(
            f"Free until {trial}, then {price} every {per}."
            if trial
            else f"{price} today, then every {per}.",
            "price",
        ),
        Point(f"Renews automatically each {per} until you cancel.", "renew"),
    ]
    if disconnects_banks:
        points.append(_unlink_point(plans, plan))
    if interval == "yearly":
        twelve = money(12 * _price(plans, plan, "monthly"))
        points += [
            Point(
                f"Yearly costs less than 12 monthly payments ({twelve}) only if you stay the year.",
                "term",
            ),
            Point(
                "Cancel any time in Me → Plan. It runs to the end of the paid year; nothing is "
                "refunded.",
                "cancel",
            ),
        ]
    else:
        points.append(Point("Cancel any time in Me → Plan. It runs to the month's end.", "cancel"))
    points += [_switch_point(plans), _refund_point(plans, plan, interval), *_pay_with()]
    return ConsentText(points, agreement(plan, interval))


def change(
    plans: dict[str, Any],
    plan: str,
    interval: str,
    *,
    kind: str,
    due_now_cents: int,
    credit_after_cents: int,
    disconnects_banks: bool,
    current_plan: str,
    current_interval: str | None = None,
    new_part_cents: int = 0,
    old_part_cents: int = 0,
    next_charge: datetime | None = None,
    tz: tzinfo = UTC,
    ends_cover_for: str | None = None,
) -> ConsentText:
    """ "Change your plan" (October 17, 2026), since December 6, 2026 as the same rows as the
    switch's email and invoice: Was, Now, Today (with Stripe's two halves when it gave them),
    Then, Renews. `ends_cover_for`: the partner this plan covers, when the new plan doesn't
    (invariant 69)."""
    per = "year" if interval == "yearly" else "month"
    price = money(_price(plans, plan, interval))
    name = _label(plans, plan)
    old = _label(plans, current_plan)
    days = int(plans["changes"]["downgrade_after_days"])
    then = f"{price} a {per}" + (f", next on {day(next_charge, tz)}" if next_charge else "")
    points = [
        Point(f"{old} · {current_interval}" if current_interval else old, "term", head="Was"),
        Point(f"{name} · {interval}, starts now", "term", head="Now"),
    ]
    if kind == "up":
        if new_part_cents > 0 and old_part_cents > 0 and next_charge is not None:
            today = (
                f"{money(due_now_cents)}: {name} to {day(next_charge, tz)} is "
                f"{money(new_part_cents)}, less {money(old_part_cents)} unused {old}."
            )
        else:
            today = f"{money(due_now_cents)}: {name} less what's left of {old}."
        points += [
            Point(today, "price", head="Today"),
            Point(then, "renew", head="Then"),
            Point(f"Every {per} until you cancel.", "renew", head="Renews"),
            Point(f"Switching down again opens in {days} days.", "clock", head="Later"),
        ]
    else:
        points += [
            Point(
                f"Nothing charged. {money(credit_after_cents)} credit pays your next bills."
                if credit_after_cents > 0
                else "Nothing charged.",
                "price",
                head="Today",
            ),
            Point(
                then + (", less your credit" if credit_after_cents > 0 else ""),
                "renew",
                head="Then",
            ),
            Point(f"Every {per} until you cancel.", "renew", head="Renews"),
        ]
    if disconnects_banks:
        unlink = _unlink_point(plans, plan)
        points.append(Point(unlink.text, unlink.icon, head="Banks"))
    if ends_cover_for:
        grace = int(plans["trials"]["grace_days"])
        points.append(
            Point(
                f"{name} doesn't cover your household: {ends_cover_for} has {grace} days to "
                "choose a plan, and we'll email them.",
                "unlink",
                head="Household",
            )
        )
    refund = _refund_point(plans, plan, interval)
    points.append(Point(refund.text, refund.icon, head="If you leave"))
    return ConsentText(points, agreement(plan, interval))


def cancel(
    plans: dict[str, Any],
    plan: str,
    *,
    renews_at: datetime | None,
    refund_if_deleted_cents: int,
    tz: tzinfo,
    covered_by: str | None = None,
    has_banks: bool = False,
) -> ConsentText:
    """ "If you cancel" (owner, October 18, 2026): a headline per point, then a short line.
    `has_banks`: a bank is linked, so the sheet says when it disconnects (R4-1, owner, November
    29, 2026; CONSENT_VERSION 2026-11-29).
    `covered_by`: the partner whose plan covers this person's household, which then covers them
    (October 29, 2026), so there is no grace period and nothing is deleted."""
    until = day(renews_at, tz) if renews_at is not None else "the paid period ends"
    points = [
        Point(f"{_label(plans, plan)} runs until {until}.", head="Stays on"),
    ]
    if has_banks and not covered_by:
        points.append(Point(f"Linked banks stay until {until}, then disconnect.", head="Banks"))
    points.append(Point("Nothing more is billed after that.", head="No charges"))
    if covered_by:
        points.append(
            Point(f"Then {covered_by}'s plan covers you in your household.", head="Still covered")
        )
    else:
        points += [
            Point(
                "Then subscribe again or download your data.",
                head=f"{int(plans['trials']['grace_days'])}-day grace",
            ),
            Point("Account and data go; leftover credit is refunded.", head="Then deleted"),
        ]
    # Where money goes, said before it ever moves (owner, November 24, 2026).
    points.append(
        Point(
            "Cancelling doesn't refund what you've already paid. Any refund we do make goes "
            "back to the card you paid with, Apple Pay included.",
            head="Money back",
        )
    )
    # Only when deleting would pay something back (none during a trial or on a monthly plan).
    if refund_if_deleted_cents > 0:
        points.append(
            Point(
                f"Delete your account instead: {money(refund_if_deleted_cents)} back.",
                head="Want money back?",
            )
        )
    return ConsentText(points, CANCEL_AGREEMENT)


def tester_terms(*, days: int, grace_days: int) -> ConsentText:
    """What a tester reads and ticks before their pass starts (plans.yaml `tester_passes`)."""
    return ConsentText(
        points=[
            Point("This is an early test of Qash.", "term", "Early test"),
            Point(f"Free for {days} days. No card needed.", "price", "Free"),
            Point("Your money data stays on your device.", "lock", "Private"),
            Point("Linked banks are read-only. Qash never moves money.", "unlink", "Read-only"),
            Point("Things may change or break. Please tell us.", "clock", "Feedback"),
            Point(
                f"When it ends, you have {grace_days} days to download your data.", "cancel", "Ends"
            ),
            Point("Then the account closes and linked banks disconnect.", "unlink", "Closes"),
        ],
        agreement=TESTER_AGREEMENT,
    )
