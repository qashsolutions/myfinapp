"""A person's permission to read a bank (December 6, 2026; docs/security/linking.md).

Built to the authorized-third-party duties of the CFPB's 2024 Personal Financial Data Rights
rule (Section 1033), which is enjoined and being rewritten: before linking, the person sees who
reads, from where, what, why, for how long and how to stop, and ticks a box; that text is kept
with its version (`version()`); the permission lasts `linking.authorization_days` (plans.yaml),
and past it reads stop until the person renews. One place for the words and the dates, so the
screen, the kept record and the server's checks never differ.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from app.rules_server.entitlements import load_plans
from app.services.consent_text import ConsentText, Point

# Bump whenever a line below changes: an app holding an older version gets 409
# consent_outdated and loads the words again.
LINK_CONSENT_BASE = "2026-12-06.2"  # loans (and investments, once on) in Reads


def version() -> str:
    """The words' version: a link ticked before investments were read is asked again."""
    from app.linking.plaid import investments_on

    return LINK_CONSENT_BASE + ("i" if investments_on() else "")


def days() -> int:
    return int(load_plans()["linking"]["authorization_days"])


def notice_days() -> int:
    return int(load_plans()["linking"]["renew_notice_days"])


def _term() -> str:
    n = days()
    return "one year" if n == 365 else f"{n} days"


def ends_at(authorized_at: datetime) -> datetime:
    return authorized_at + timedelta(days=days())


def expired(authorized_at: datetime, now: datetime) -> bool:
    return now >= ends_at(authorized_at)


def renew_due(authorized_at: datetime, now: datetime) -> bool:
    """Inside the last `renew_notice_days`, or past the end: the app offers Keep reading."""
    return now >= ends_at(authorized_at) - timedelta(days=notice_days())


def _reads() -> str:
    from app.linking.plaid import investments_on

    line = (
        "Transactions and balances. For cards and loans: balance, due date, payment and rate; "
        "card limits too."
    )
    return line + (" For investments: account values." if investments_on() else "")


def text(institution: str | None = None) -> ConsentText:
    """A new link (institution None: the person picks at Plaid), or renewing one bank."""
    term = _term()
    points = [
        Point("Qash Solutions Inc., through Plaid.", "lock", head="Who reads"),
        Point(
            f"{institution}: the accounts you shared."
            if institution
            else "The bank or card you pick. Only the accounts you choose.",
            "card",
            head="From",
        ),
        Point(_reads(), "term", head="Reads"),
        Point(
            "To show your budget, spending, bills and cards in Qash. Nothing else.",
            "price",
            head="Why",
        ),
        Point(
            "Move money, see your bank password or account numbers, sell your data, or show ads.",
            "lock",
            head="Never",
        ),
        Point(
            f"{term.capitalize()} from today. Before it ends, we ask if you want to keep it.",
            "clock",
            head="Lasts",
        ),
        Point(
            "Disconnect in Qash any time, or at my.plaid.com. Reading stops at once.",
            "unlink",
            head="Stop",
        ),
        Point(
            "Your entries stay on your device. Our server keeps no transactions.",
            "refund",
            head="Kept",
        ),
    ]
    agreement = (
        f"I allow Qash to read {institution} for another {term.removeprefix('one ')}."
        if institution
        else f"I allow Qash to read the accounts I choose for {term}."
    )
    return ConsentText(points, agreement)
