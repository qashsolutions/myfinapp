"""What if (docs/spec.md "What if", "Calculation rules" whatif.debt and whatif.goal; October 28,
2026). One lever moved, the same plan run twice: before and after. An illustration from the
person's own numbers, never advice.
"""

from __future__ import annotations

from . import bills, money
from .dates import add_months, parse_date
from .errors import RuleError
from .money import _int

MAX_MONTHS = 1200  # a hundred years: a jar further out than this has no date at that pace


def _side(plan: dict) -> dict:
    return {
        "months": plan["months"],
        "debt_free_month": plan["debt_free_month"],
        "interest_cents": plan["total_interest_cents"],
    }


def debt(
    debts: object, extra_cents: object, add_cents: object, as_of: str, order: object = None
) -> dict:
    """bills.payoff_plan with today's extra, then with `add_cents` more each month, both in the
    person's `order` (null = avalanche, as the payoff plan)."""
    add = _int(add_cents, "invalid_amount")
    if add < 0:
        raise RuleError("invalid_amount")
    before = bills.payoff_plan(debts, extra_cents, as_of, order)
    after = bills.payoff_plan(debts, _int(extra_cents, "invalid_amount") + add, as_of, order)
    both = not before["stalled"] and not after["stalled"]
    if after["stalled"]:
        status = "stalled"
    elif before["stalled"] or after["months"] < before["months"]:
        status = "sooner"
    else:
        status = "same"
    return {
        "before": _side(before),
        "after": _side(after),
        "months_sooner": before["months"] - after["months"] if both else None,
        "interest_saved_cents": (
            before["total_interest_cents"] - after["total_interest_cents"] if both else None
        ),
        "status": status,
    }


def lump_sum(
    debts: object, extra_cents: object, lump_cents: object, as_of: str, order: object = None
) -> dict:
    """One payment of `lump_cents` today down the payoff plan's order, then the plan run with the
    new balances (docs/spec.md, `whatif.lump_sum`, November 16, 2026). A debt the payment clears
    keeps its minimum in the monthly budget, so what the person pays each month rolls on."""
    lump = _int(lump_cents, "invalid_amount")
    if lump < 0:
        raise RuleError("invalid_amount")
    kind = "avalanche" if order is None else order
    if kind not in bills.ORDERS:
        raise RuleError("invalid_order")
    if kind == "avalanche":
        ordered = bills.avalanche_order(debts)["order"]
    else:
        ordered = bills.snowball_order(debts)
    left = lump
    applied = []
    new_balance: dict[str, int] = {}
    for d in ordered:
        pay = min(d["balance_cents"], left)
        new_balance[d["id"]] = d["balance_cents"] - pay
        left -= pay
        if pay > 0:
            applied.append({"id": d["id"], "cents": pay})
    reduced = [{**d, "balance_cents": new_balance[d["id"]]} for d in debts]
    before = bills.payoff_plan(debts, extra_cents, as_of, order)
    after = bills.payoff_plan(reduced, extra_cents, as_of, order)
    both = not before["stalled"] and not after["stalled"]
    if after["stalled"]:
        status = "stalled"
    elif before["stalled"] or after["months"] < before["months"]:
        status = "sooner"
    else:
        status = "same"
    return {
        "applied": applied,
        "unused_cents": left,
        "before": _side(before),
        "after": _side(after),
        "months_sooner": before["months"] - after["months"] if both else None,
        "interest_saved_cents": (
            before["total_interest_cents"] - after["total_interest_cents"] if both else None
        ),
        "status": status,
    }


def _months_to(remaining: int, per_month: int) -> int | None:
    if remaining == 0:
        return 0
    if per_month == 0:
        return None
    months = -(-remaining // per_month)  # ceiling
    return months if months <= MAX_MONTHS else None


def _finish(as_of: str, months: int | None) -> str | None:
    if months is None:
        return None
    first = parse_date(as_of).replace(day=1)
    return add_months(first, months).isoformat()[:7]


def goal(remaining_cents: object, per_month_cents: object, add_cents: object, as_of: str) -> dict:
    """Months to fill a jar at today's pace and with `add_cents` more a month."""
    parse_date(as_of)
    remaining = _int(remaining_cents, "invalid_amount")
    per_month = _int(per_month_cents, "invalid_amount")
    add = _int(add_cents, "invalid_amount")
    if remaining < 0 or per_month < 0 or add < 0:
        raise RuleError("invalid_amount")
    now = _months_to(remaining, per_month)
    new = _months_to(remaining, per_month + add)
    if new is None:
        status = "never"
    elif now is None or new < now:
        status = "sooner"
    else:
        status = "same"
    return {
        "months_now": now,
        "months_new": new,
        "finish_now": _finish(as_of, now),
        "finish_new": _finish(as_of, new),
        "months_sooner": now - new if now is not None and new is not None else None,
        "status": status,
    }


# A plan of your own (docs/spec.md "Calculation rules", whatif.plan; owner, December 2, 2026): the
# website's Build your own puts several changes together and this runs them, month by month.
FREED = ("spend_less", "raise", "cancel")  # money freed each month
KINDS = (*FREED, "debt_extra", "save_more", "lump")
MAX_PLAN_MONTHS = bills.MAX_MONTHS  # how far the picture goes, and how long debts may run


def _change(raw: object) -> dict:
    if not isinstance(raw, dict) or raw.get("kind") not in KINDS:
        raise RuleError("invalid_change")
    amount = _int(raw.get("amount_cents"), "invalid_amount")
    if amount < 0:
        raise RuleError("invalid_amount")
    from_savings = raw.get("from_savings", False)
    if from_savings is None:
        from_savings = False
    if not isinstance(from_savings, bool):
        raise RuleError("invalid_change")
    return {"kind": raw["kind"], "amount_cents": amount, "from_savings": from_savings}


def _fits(value: int) -> int:
    if value > money.MAX_SAFE:
        raise RuleError("too_large")
    return value


def _run(
    order: list[dict],
    extra: int,
    savings: int,
    save: int,
    rate: int,
    months: int,
    changes: list[dict],
    to_savings: bool,
    as_of: str,
) -> dict:
    freed = sum(c["amount_cents"] for c in changes if c["kind"] in FREED)
    debt_extra = sum(c["amount_cents"] for c in changes if c["kind"] == "debt_extra")
    save_more = sum(c["amount_cents"] for c in changes if c["kind"] == "save_more")
    balances = {d["id"]: d["balance_cents"] for d in order}
    # One-time payments first, in the order given, down the payoff order.
    for c in changes:
        if c["kind"] != "lump":
            continue
        left = c["amount_cents"]
        if c["from_savings"]:
            if left > savings:
                raise RuleError("not_enough_savings")
            savings -= left
        for d in order:
            pay = min(balances[d["id"]], left)
            balances[d["id"]] -= pay
            left -= pay
        savings = _fits(savings + left)  # past what is owed, it stays saved
    budget = _fits(
        sum(d["min_payment_cents"] for d in order)
        + extra
        + debt_extra
        + (0 if to_savings else freed)
    )
    monthly_in = _fits(save + save_more + (freed if to_savings else 0))
    paid: dict[str, int] = {d["id"]: 0 for d in order if balances[d["id"]] == 0}
    interest = 0
    stalled = False
    done_at: int | None = 0 if len(paid) == len(order) else None
    points = [{"month": 0, "debt_cents": sum(balances.values()), "savings_cents": savings}]
    month = 0
    while month < months or (done_at is None and not stalled):
        month += 1
        rolled = 0
        if done_at is not None:
            rolled = budget  # every debt paid: the whole budget keeps going, into savings
        elif not stalled:
            if month > MAX_PLAN_MONTHS:
                stalled = True
            else:
                remaining = budget
                for d in order:
                    if d["id"] in paid:
                        continue
                    accrued = bills._accrue(balances[d["id"]], d["apr_bps"])
                    if accrued is None:
                        stalled = True
                        break
                    interest += accrued
                    balances[d["id"]] += accrued
                    pay = min(d["min_payment_cents"], balances[d["id"]], remaining)
                    balances[d["id"]] -= pay
                    remaining -= pay
                if not stalled:
                    for d in order:
                        if d["id"] in paid or remaining <= 0:
                            continue
                        pay = min(balances[d["id"]], remaining)
                        balances[d["id"]] -= pay
                        remaining -= pay
                    for d in order:
                        if d["id"] not in paid and balances[d["id"]] == 0:
                            paid[d["id"]] = month
                    if len(paid) == len(order):
                        done_at = month
                        rolled = remaining  # what the budget didn't need this month
                    elif sum(balances.values()) > money.MAX_SAFE:
                        stalled = True
        if month > months:
            continue  # past the picture: only the debts run on, to find their end
        growth = money.round_div(savings * rate, 120000)
        savings = _fits(savings + growth + monthly_in + rolled)
        points.append(
            {
                "month": month,
                "debt_cents": None if stalled else sum(balances.values()),
                "savings_cents": savings,
            }
        )
    finished = not stalled and done_at is not None and bool(order)
    return {
        "stalled": stalled,
        "months_to_debt_free": done_at if finished else None,
        "debt_free_month": bills._month_label(as_of, done_at) if finished else None,
        "interest_cents": None if stalled else interest,
        "savings_cents": points[-1]["savings_cents"],
        "points": points,
    }


def plan(
    debts: object,
    extra_cents: object,
    savings_cents: object,
    save_cents: object,
    return_bps: object,
    months: object,
    changes: object,
    as_of: str,
    order: object = None,
    freed_to: object = None,
) -> dict:
    """The person's own plan run twice: as things are, and with every change (docs/spec.md
    "Calculation rules", whatif.plan). An illustration, never advice."""
    parse_date(as_of)
    extra = _int(extra_cents, "invalid_amount")
    savings = _int(savings_cents, "invalid_amount")
    save = _int(save_cents, "invalid_amount")
    if extra < 0 or savings < 0 or save < 0:
        raise RuleError("invalid_amount")
    rate = _int(return_bps, "invalid_rate")
    if not 0 <= rate <= 50000:
        raise RuleError("invalid_rate")
    span = _int(months, "invalid_months")
    if not 1 <= span <= MAX_PLAN_MONTHS:
        raise RuleError("invalid_months")
    if not isinstance(changes, list):
        raise RuleError("invalid_change")
    moves = [_change(c) for c in changes]
    kind = "avalanche" if order is None else order
    if kind not in bills.ORDERS:
        raise RuleError("invalid_order")
    route = "debts" if freed_to is None else freed_to
    if route not in ("debts", "savings"):
        raise RuleError("invalid_route")
    rows = (
        bills.avalanche_order(debts)["order"]
        if kind == "avalanche"
        else bills.snowball_order(debts)
    )
    args = (rows, extra, savings, save, rate, span)
    before = _run(*args, [], route == "savings", as_of)
    after = _run(*args, moves, route == "savings", as_of)
    both = before["months_to_debt_free"] is not None and after["months_to_debt_free"] is not None
    if not rows:
        status = "no_debt"
    elif after["stalled"]:
        status = "stalled"
    elif before["stalled"] or after["months_to_debt_free"] < before["months_to_debt_free"]:
        status = "sooner"
    else:
        status = "same"
    return {
        "before": before,
        "after": after,
        "months_sooner": (
            before["months_to_debt_free"] - after["months_to_debt_free"] if both else None
        ),
        "interest_saved_cents": (
            before["interest_cents"] - after["interest_cents"] if both else None
        ),
        "savings_more_cents": after["savings_cents"] - before["savings_cents"],
        "status": status,
    }
