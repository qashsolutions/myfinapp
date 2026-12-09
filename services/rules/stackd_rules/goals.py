"""Goals: save, pay off, spend less, habit (docs/spec.md "Goals & challenges", "Calculation rules").

Save progress        (sum(deposits) − sum(withdrawals)) ÷ target; a withdrawal is money moved to
                     another jar (fast-follow 3). Display is capped at 100%; the true value is kept.
Payoff progress      (start balance − latest balance) ÷ start balance; a balance going up can
                     lower progress.
Spend-less progress  baseline − period spend in the category, against the amount to save.
Habit progress       days checked in ÷ streak length; one check-in per calendar day.
Weekly pace          (target − current) ÷ ceil(days left ÷ 7); past the deadline → overdue.
Spend-less baseline  the user's estimate in month 1, then the mean of the last 3 months.

Events are passed in; nothing is read. All amounts are integer cents.
"""

from __future__ import annotations

from datetime import date

from . import dates, money
from .errors import RuleError
from .money import _int

KINDS = ("save", "payoff", "spend_less", "habit")
EVENT_TYPES = ("deposit", "withdrawal", "balance_update", "checkin")


def _events(raw: object) -> list[dict]:
    if not isinstance(raw, list):
        raise RuleError("invalid_events")
    out = []
    for i, e in enumerate(raw):
        if not isinstance(e, dict) or e.get("type") not in EVENT_TYPES:
            raise RuleError("invalid_event")
        day = dates.parse_date(e.get("date"))
        amount = e.get("amount_cents")
        if e["type"] == "checkin":
            if amount is not None:
                raise RuleError("invalid_event")
        else:
            amount = _int(amount)
            if amount < 0:
                raise RuleError("invalid_amount")
        out.append({"type": e["type"], "date": day, "amount_cents": amount, "order": i})
    return out


def _weekly_pace(remaining: int, days_left: int | None) -> tuple[int | None, int | None]:
    """(weeks_left, cents or days per week) for what is still to do; None without a deadline."""
    if days_left is None:
        return None, None
    weeks = max(1, -(-days_left // 7))  # ceil, never 0
    return weeks, money.round_div(remaining, weeks)


def progress(goal: dict, events: list, as_of: str) -> dict:
    if not isinstance(goal, dict) or goal.get("kind") not in KINDS:
        raise RuleError("invalid_goal")
    kind = goal["kind"]
    today = dates.parse_date(as_of)
    start = dates.parse_date(goal.get("start_date"))
    end: date | None = (
        dates.parse_date(goal["end_date"]) if goal.get("end_date") is not None else None
    )
    if end is not None and end < start:
        raise RuleError("invalid_goal")
    rows = _events(events)

    if kind == "habit":
        target = _int(goal.get("target_days"))
        if target <= 0:
            raise RuleError("invalid_goal")
        if end is None:
            end = dates.add_days(start, target - 1)
        checked = {e["date"] for e in rows if e["type"] == "checkin" and start <= e["date"] <= end}
        current = len(checked)
    else:
        target = _int(goal.get("target_cents"))
        if target <= 0:
            raise RuleError("invalid_goal")
        if kind == "save":
            current = sum(e["amount_cents"] for e in rows if e["type"] == "deposit") - sum(
                e["amount_cents"] for e in rows if e["type"] == "withdrawal"
            )
        elif kind == "payoff":
            updates = sorted(
                (e for e in rows if e["type"] == "balance_update"),
                key=lambda e: (e["date"], e["order"]),
            )
            latest = updates[-1]["amount_cents"] if updates else target
            current = target - latest
        else:  # spend_less
            baseline = _int(goal.get("baseline_cents"))
            spent = _int(goal.get("period_spend_cents"))
            current = baseline - spent

    days_left = dates.days_until(today, end) if end is not None else None
    reached = current >= target
    remaining = max(0, target - current)
    weeks_left, pace = _weekly_pace(remaining, days_left)
    progress_bps = money.ratio_bps(current, target)
    return {
        "kind": kind,
        "current": current,
        "target": target,
        "remaining": remaining,
        "progress_bps": progress_bps,
        "display_bps": max(0, min(10000, progress_bps or 0)),
        "days_left": days_left,
        "weeks_left": weeks_left,
        "weekly_pace": pace if not reached else 0,
        "status": "reached"
        if reached
        else ("overdue" if days_left is not None and days_left < 0 else "active"),
        "end_date": end.isoformat() if end is not None else None,
    }


def spend_less_baseline(estimate_cents: int, previous_months_cents: list) -> int:
    """Month 1 uses the user's estimate; from then on, the mean of the last three months."""
    estimate = _int(estimate_cents)
    if estimate < 0:
        raise RuleError("invalid_amount")
    if not isinstance(previous_months_cents, list):
        raise RuleError("invalid_history")
    history = [_int(v) for v in previous_months_cents]
    if any(v < 0 for v in history):
        raise RuleError("invalid_amount")
    if not history:
        return estimate
    recent = history[-3:]
    return money.round_div(sum(recent), len(recent))


# Your goals: Ahead / On track / Behind (December 9, 2026; docs/spec.md "Your goals").
BAND_KINDS = ("period", "two_periods", "cents")


def _pace_out(
    status: str,
    end: date | None,
    expected: int | None = None,
    actual: int | None = None,
    gap: int | None = None,
    band: int | None = None,
) -> dict:
    return {
        "status": status,
        "expected": expected,
        "actual": actual,
        "gap": gap,
        "band": band,
        "finish_date": end.isoformat() if end is not None else None,
    }


def _band(raw: object) -> tuple[str, int | None]:
    if not isinstance(raw, dict) or raw.get("kind") not in BAND_KINDS:
        raise RuleError("invalid_band")
    if raw["kind"] != "cents":
        return raw["kind"], None
    cents = _int(raw.get("cents"), "invalid_band")
    if cents <= 0:
        raise RuleError("invalid_band")
    return "cents", cents


def pace_status(goal: object, as_of: str, band: object) -> dict:
    """Ahead, on track or behind a goal's own plan.

    Expected by now: with an end date, base + (target − base) × e ÷ T, where T is every day of
    the goal (its start, or the restart, through the end) and e the whole days already passed
    (0..T); with a fixed amount each period and no date, base + per period × periods passed,
    at most the target. base is what was done before a restart (0 without one). Spend-less
    compares spending with the allowance (baseline − amount to save) spread the same way.
    gap = actual − expected (spend-less: allowance by now − spent); behind when gap ≤ −B,
    ahead when gap ≥ B (never for a habit), else on track. B is one period (the plan's fixed
    amount each period, else the weekly pace at the start: round_div(target − base, ceil(T ÷ 7));
    a habit's period is one day), two periods, or the person's own cents, at least 1 and at
    most the target.
    """
    if not isinstance(goal, dict) or goal.get("kind") not in KINDS:
        raise RuleError("invalid_goal")
    kind = goal["kind"]
    today = dates.parse_date(as_of)
    start = dates.parse_date(goal.get("start_date"))
    end: date | None = (
        dates.parse_date(goal["end_date"]) if goal.get("end_date") is not None else None
    )
    if end is not None and end < start:
        raise RuleError("invalid_goal")
    band_kind, band_cents = _band(band)
    paused = goal.get("paused", False)
    if paused is None:
        paused = False
    if not isinstance(paused, bool):
        raise RuleError("invalid_goal")
    current = _int(goal.get("current"))
    restarted = (
        dates.parse_date(goal["restarted_at"]) if goal.get("restarted_at") is not None else None
    )
    base = 0
    if restarted is not None:
        if restarted < start or restarted > today:
            raise RuleError("invalid_goal")
        base = _int(goal.get("restart_base"), "invalid_goal")
        if base < 0:
            raise RuleError("invalid_goal")
    per_period = (
        _int(goal["per_period"], "invalid_amount") if goal.get("per_period") is not None else None
    )
    if per_period is not None and per_period < 0:
        raise RuleError("invalid_amount")
    elapsed_periods = (
        _int(goal["periods_elapsed"], "invalid_goal")
        if goal.get("periods_elapsed") is not None
        else None
    )
    if elapsed_periods is not None and elapsed_periods < 0:
        raise RuleError("invalid_goal")
    baseline = 0
    if kind == "spend_less":
        baseline = _int(goal.get("baseline_cents"), "invalid_amount")
        if baseline < 0:
            raise RuleError("invalid_amount")

    target_raw = goal.get("target")
    target = _int(target_raw) if target_raw is not None else None
    if target is not None and target <= 0:
        raise RuleError("invalid_goal")
    if kind == "habit" and end is None and target is not None:
        end = dates.add_days(start, target - 1)
    if paused:
        return _pace_out("paused", end)
    if target is None:
        return _pace_out("ongoing", end)
    if kind == "spend_less":
        if end is None:
            return _pace_out("ongoing", end)
        if today > end:
            return _pace_out("reached" if current >= target else "overdue", end)
    else:
        if current >= target:
            return _pace_out("reached", end)
        if end is not None and today > end:
            return _pace_out("overdue", end)
    begin = restarted if restarted is not None else start
    if today < begin:
        return _pace_out("start", end)
    passed = dates.days_until(begin, today)
    if kind != "spend_less" and current <= 0 and passed == 0:
        return _pace_out("start", end)

    if end is not None:
        total = dates.days_until(begin, end) + 1
        e = min(passed, total)
        weeks = max(1, -(-total // 7))
        if kind == "spend_less":
            allowance = max(0, baseline - target)
            expected = money.round_div(allowance * e, total)
            actual = baseline - current
            gap = expected - actual
            period = money.round_div(target, weeks)
        else:
            left = max(0, target - base)
            expected = base + money.round_div(left * e, total)
            actual = current
            gap = current - expected
            period = money.round_div(left, weeks)
    elif per_period and elapsed_periods is not None:
        expected = min(target, base + per_period * elapsed_periods)
        actual = current
        gap = current - expected
        period = per_period
    else:
        return _pace_out("ongoing", end)
    if per_period:
        period = per_period
    if kind == "habit":
        period = 1
    if band_kind == "two_periods":
        width = period * 2
    elif band_kind == "cents" and kind != "habit" and band_cents is not None:
        width = band_cents
    else:
        width = period
    width = max(1, min(width, target))
    if gap <= -width:
        status = "behind"
    elif gap >= width and kind != "habit":
        status = "ahead"
    else:
        status = "on_track"
    return _pace_out(status, end, expected, actual, gap, width)
