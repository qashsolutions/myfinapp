"""Budgeting (docs/spec.md "Budgeting" and "Calculation rules").

50/30/20 targets   needs 50%, wants 30%, save + pay down 20% of take-home; the rounding
                   remainder goes to save.
Bucket spent       sum of this month's entries whose category maps to the bucket; entries
                   dated after as_of are excluded; transfers are excluded; a refund (money in
                   with an expense category) nets against its category.
Zero-based         left to assign = take-home − sum(planned lines); negative = over-assigned.
Kept this month    take-home − total spent month-to-date, floored at 0.
Monthly take-home  from a paycheck amount and its frequency, rounded half-even once.
Pace               the highest level of its plan each line's spending reached this month.
Suggest            a budget from the person's own whole months: each category's monthly
                   average rounded to the dollar, the saving target from their split, and up
                   to a few trims on the biggest wants that would close the gap to it.

Entries and lines are passed in with their category's bucket, so the rule stays pure.
"""

from __future__ import annotations

import re

from . import dates, money
from .errors import RuleError
from .money import _int

BUCKETS = ("need", "want", "save")
METHODS = ("50_30_20", "zero_based")
FREQUENCIES = {"weekly": (52, 12), "biweekly": (26, 12), "semimonthly": (2, 1), "monthly": (1, 1)}
WEIGHTS_BPS = [5000, 3000, 2000]


def targets_50_30_20(take_home_cents: int) -> dict[str, int]:
    total = _int(take_home_cents)
    if total < 0:
        raise RuleError("invalid_amount")
    need, want, save = money.allocate(total, WEIGHTS_BPS, remainder_to=2)
    return {"need": need, "want": want, "save": save}


def targets_split(take_home_cents: int, split_bps: dict) -> dict[str, int]:
    """The person's own needs / wants / save split (owner, October 20, 2026: 50/30/20 is the
    suggestion, not a rule). Each share 0–10000 bps, all three summing to 10000; the rounding
    remainder goes to save, as in 50/30/20."""
    total = _int(take_home_cents)
    if total < 0:
        raise RuleError("invalid_amount")
    weights = _split(split_bps)
    need, want, save = money.allocate(total, weights, remainder_to=2)
    return {"need": need, "want": want, "save": save}


def _split(split_bps: object) -> list[int]:
    if not isinstance(split_bps, dict) or set(split_bps) != set(BUCKETS):
        raise RuleError("invalid_split")
    weights = [split_bps[b] for b in BUCKETS]
    if any(isinstance(w, bool) or not isinstance(w, int) or not 0 <= w <= 10000 for w in weights):
        raise RuleError("invalid_split")
    if sum(weights) != 10000:
        raise RuleError("invalid_split")
    return weights


def monthly_take_home(amount_cents: int, frequency: str) -> int:
    """Per-paycheck amount × paychecks per year ÷ 12, half-even."""
    amount = _int(amount_cents)
    if amount < 0:
        raise RuleError("invalid_amount")
    if not isinstance(frequency, str) or frequency not in FREQUENCIES:
        raise RuleError("invalid_frequency")
    per_year, per = FREQUENCIES[frequency]
    return money.round_div(amount * per_year, per)


def _bucket(value: object) -> str | None:
    if value is None:
        return None
    if value not in BUCKETS:
        raise RuleError("invalid_bucket")
    return value  # type: ignore[return-value]


def _entries(raw: object, start, end, as_of) -> list[dict]:
    if not isinstance(raw, list):
        raise RuleError("invalid_entries")
    rows = []
    for e in raw:
        if not isinstance(e, dict):
            raise RuleError("invalid_entry")
        day = dates.parse_date(e.get("date"))
        cents = _int(e.get("amount_cents"))
        if cents < 0:
            raise RuleError("invalid_amount")
        if e.get("direction") not in ("in", "out"):
            raise RuleError("invalid_direction")
        if not isinstance(e.get("is_transfer"), bool):
            raise RuleError("invalid_entry")
        category = e.get("category_id")
        if category is not None and not isinstance(category, str):
            raise RuleError("invalid_category")
        bucket = _bucket(e.get("bucket"))
        if day < start or day > end or day > as_of or e["is_transfer"]:
            continue
        rows.append(
            {"cents": cents, "direction": e["direction"], "category_id": category, "bucket": bucket}
        )
    return rows


def _lines(raw: object) -> list[dict]:
    if not isinstance(raw, list):
        raise RuleError("invalid_lines")
    out = []
    seen: set[str] = set()
    for line in raw:
        if not isinstance(line, dict) or not isinstance(line.get("category_id"), str):
            raise RuleError("invalid_line")
        planned = _int(line.get("planned_cents"))
        if planned < 0:
            raise RuleError("invalid_amount")
        if line["category_id"] in seen:
            raise RuleError("duplicate_line")
        seen.add(line["category_id"])
        out.append(
            {
                "category_id": line["category_id"],
                "bucket": _bucket(line.get("bucket")),
                "planned_cents": planned,
            }
        )
    return out


def summary(
    as_of: str,
    method: str,
    take_home_cents: int,
    lines: list,
    entries: list,
    split_bps: dict | None = None,
) -> dict:
    """Planned vs spent per bucket and per category for the month that contains as_of.

    The bucket method ("50_30_20") plans by `split_bps` when given (the person's own split),
    else 50/30/20."""
    if method not in METHODS:
        raise RuleError("invalid_method")
    take_home = _int(take_home_cents)
    if take_home < 0:
        raise RuleError("invalid_amount")
    day = dates.parse_date(as_of)
    start, end = dates.month_bounds(day)
    planned_lines = _lines(lines)
    rows = _entries(entries, start, end, day)

    spent_by_category: dict[str, int] = {}
    bucket_of: dict[str, str | None] = {
        line["category_id"]: line["bucket"] for line in planned_lines
    }
    uncategorized = 0
    for r in rows:
        signed = r["cents"] if r["direction"] == "out" else -r["cents"]
        if r["direction"] == "in" and r["bucket"] is None:
            continue  # income, not spending
        if r["category_id"] is None:
            uncategorized += signed
            continue
        spent_by_category[r["category_id"]] = spent_by_category.get(r["category_id"], 0) + signed
        bucket_of.setdefault(r["category_id"], r["bucket"])

    if method == "50_30_20":
        targets = (
            targets_50_30_20(take_home)
            if split_bps is None
            else targets_split(take_home, split_bps)
        )
        planned_by_bucket = dict(targets)
        left_to_assign = None
    else:
        planned_by_bucket = {b: 0 for b in BUCKETS}
        for line in planned_lines:
            if line["bucket"] is not None:
                planned_by_bucket[line["bucket"]] += line["planned_cents"]
        left_to_assign = take_home - sum(line["planned_cents"] for line in planned_lines)

    spent_by_bucket = {b: 0 for b in BUCKETS}
    for category, cents in spent_by_category.items():
        bucket = bucket_of.get(category)
        if bucket is not None:
            spent_by_bucket[bucket] += cents
    planned_lookup = {line["category_id"]: line["planned_cents"] for line in planned_lines}
    category_ids = sorted(
        set(spent_by_category) | set(planned_lookup),
        key=lambda c: (-spent_by_category.get(c, 0), c),
    )
    total_spent = sum(spent_by_category.values()) + uncategorized
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "method": method,
        "take_home_cents": take_home,
        "buckets": [
            {
                "bucket": b,
                "planned_cents": planned_by_bucket[b],
                "spent_cents": spent_by_bucket[b],
                "left_cents": planned_by_bucket[b] - spent_by_bucket[b],
            }
            for b in BUCKETS
        ],
        "categories": [
            {
                "category_id": c,
                "bucket": bucket_of.get(c),
                "planned_cents": planned_lookup.get(c) if method == "zero_based" else None,
                "spent_cents": spent_by_category.get(c, 0),
            }
            for c in category_ids
        ],
        "uncategorized_cents": uncategorized,
        "total_spent_cents": total_spent,
        "left_to_assign_cents": left_to_assign,
        "kept_cents": max(0, take_home - total_spent),
    }


_MONTH = re.compile(r"[0-9]{4}-[0-9]{2}")
MAX_LEVEL_BPS = 100000


def _levels(raw: object) -> list[int]:
    if not isinstance(raw, list) or not raw:
        raise RuleError("invalid_levels")
    levels: list[int] = []
    for v in raw:
        if isinstance(v, bool) or not isinstance(v, int) or not 0 < v <= MAX_LEVEL_BPS:
            raise RuleError("invalid_levels")
        if levels and v <= levels[-1]:
            raise RuleError("invalid_levels")
        levels.append(v)
    return levels


def pace(month: str, as_of: str, lines: list, levels_bps: list) -> dict:
    """A budget alert in the moment (docs/spec.md "Budgeting"): for each line with something
    planned, the highest level of its plan this month's spending has reached (spent × 10000 ≥
    planned × level, exact), and the days left in the month with today counted. Lines under
    every level are left out; lines keep their input order."""
    if not isinstance(month, str) or not _MONTH.fullmatch(month):
        raise RuleError("invalid_date")
    day = dates.parse_date(as_of)
    if day.isoformat()[:7] != month:
        raise RuleError("invalid_date")
    levels = _levels(levels_bps)
    if not isinstance(lines, list):
        raise RuleError("invalid_lines")
    _, end = dates.month_bounds(day)
    seen: set[str] = set()
    items = []
    for line in lines:
        if not isinstance(line, dict) or not isinstance(line.get("category_id"), str):
            raise RuleError("invalid_line")
        planned = _int(line.get("planned_cents"))
        spent = _int(line.get("spent_cents"))
        if planned < 0:
            raise RuleError("invalid_amount")
        if line["category_id"] in seen:
            raise RuleError("duplicate_line")
        seen.add(line["category_id"])
        if planned == 0:
            continue
        crossed = [lv for lv in levels if spent * 10000 >= planned * lv]
        if not crossed:
            continue
        items.append(
            {
                "category_id": line["category_id"],
                "level_bps": crossed[-1],
                "spent_bps": money.ratio_bps(spent, planned),
            }
        )
    return {"month": month, "days_left": (end - day).days + 1, "items": items}


def _suggest_config(raw: object) -> tuple[int, int, int]:
    if not isinstance(raw, dict):
        raise RuleError("invalid_config")
    trim_max = raw.get("trim_max_bps")
    step = raw.get("step_cents")
    most = raw.get("max_trims")
    for v in (trim_max, step, most):
        if isinstance(v, bool) or not isinstance(v, int):
            raise RuleError("invalid_config")
    if not 0 <= trim_max <= 10000 or step <= 0 or most < 0:
        raise RuleError("invalid_config")
    return trim_max, step, most


def suggest(
    categories: list, take_home_cents: int, config: dict, split_bps: dict | None = None
) -> dict:
    """A suggested budget (owner, December 2, 2026: "suggesting, recommending and not just
    pulling data"). Each expense category's average over the whole months given (every list the
    same length, one number per month) is planned rounded half-even to the dollar. The saving
    target is the split's save share of take-home (`targets_split`, 50/30/20 by default).
    Saving as planned = the save lines plus whatever is left unplanned; `short_cents` is how far
    that falls below the target, never negative. Trims: the wants with something planned, the
    biggest first (ties by id, code-point order), at most `max_trims`, each cut by at most
    `trim_max_bps` of its plan rounded half-even to `step_cents`, and by no more than what is
    still short rounded up to a step; a cut of 0 is skipped. Lines keep their input order."""
    total = _int(take_home_cents)
    if total <= 0:
        raise RuleError("invalid_amount")
    trim_max, step, most = _suggest_config(config)
    weights = [5000, 3000, 2000] if split_bps is None else _split(split_bps)
    save_target = money.allocate(total, weights, remainder_to=2)[2]
    if not isinstance(categories, list):
        raise RuleError("invalid_lines")
    months: int | None = None
    seen: set[str] = set()
    lines = []
    sums = {"need": 0, "want": 0, "save": 0}
    for raw in categories:
        if not isinstance(raw, dict) or not isinstance(raw.get("category_id"), str):
            raise RuleError("invalid_line")
        bucket = _bucket(raw.get("bucket"))
        if bucket is None:
            raise RuleError("invalid_bucket")
        cents = raw.get("months_cents")
        if not isinstance(cents, list) or not cents:
            raise RuleError("invalid_months")
        values = [_int(c) for c in cents]
        if any(v < 0 for v in values):
            raise RuleError("invalid_amount")
        if months is None:
            months = len(values)
        elif len(values) != months:
            raise RuleError("invalid_months")
        if raw["category_id"] in seen:
            raise RuleError("duplicate_line")
        seen.add(raw["category_id"])
        avg = money.round_div(sum(values), len(values))
        planned = money.round_div(avg, 100) * 100
        sums[bucket] += planned
        lines.append(
            {
                "category_id": raw["category_id"],
                "bucket": bucket,
                "avg_cents": avg,
                "planned_cents": planned,
            }
        )
    planned_total = sums["need"] + sums["want"] + sums["save"]
    left = total - planned_total
    short = max(0, save_target - (sums["save"] + max(0, left)))
    remaining = short
    trims = []
    wants = sorted(
        (ln for ln in lines if ln["bucket"] == "want" and ln["planned_cents"] > 0),
        key=lambda ln: (-ln["planned_cents"], ln["category_id"]),
    )
    for ln in wants:
        if remaining <= 0 or len(trims) >= most:
            break
        cap = money.round_div(ln["planned_cents"] * trim_max, 10000 * step) * step
        need = -(-remaining // step) * step
        cut = min(cap, need, ln["planned_cents"])
        if cut <= 0:
            continue
        trims.append(
            {
                "category_id": ln["category_id"],
                "from_cents": ln["planned_cents"],
                "to_cents": ln["planned_cents"] - cut,
                "cut_cents": cut,
                "yearly_cents": cut * 12,
            }
        )
        remaining = max(0, remaining - cut)
    return {
        "months": months or 0,
        "lines": [
            {k: ln[k] for k in ("category_id", "avg_cents", "planned_cents")} for ln in lines
        ],
        "needs_cents": sums["need"],
        "wants_cents": sums["want"],
        "save_cents": sums["save"],
        "left_cents": left,
        "save_target_cents": save_target,
        "short_cents": short,
        "trims": trims,
        "short_after_cents": remaining,
    }


def _month_index(value: object) -> int:
    if not isinstance(value, str) or not _MONTH.fullmatch(value):
        raise RuleError("invalid_date")
    year, month = int(value[:4]), int(value[5:])
    if not 1 <= month <= 12 or year < 1:
        raise RuleError("invalid_date")
    return year * 12 + month - 1


def rollover(months: list) -> dict:
    """Budget rollover (docs/spec.md "Calculation rules"): one line's months in order, from the
    month rollover was turned on. What's left of a month carries into the next; an overspent
    month carries nothing, so the next starts at its own plan."""
    if not isinstance(months, list):
        raise RuleError("invalid_months")
    out = []
    carried = 0
    previous: int | None = None
    left = 0
    for item in months:
        if not isinstance(item, dict):
            raise RuleError("invalid_months")
        index = _month_index(item.get("month"))
        planned = _int(item.get("planned_cents"))
        spent = _int(item.get("spent_cents"))
        if planned < 0:
            raise RuleError("invalid_amount")
        if previous is not None and index != previous + 1:
            raise RuleError("months_not_consecutive")
        if previous is not None:
            carried = max(0, left)
        previous = index
        available = planned + carried
        left = available - spent
        out.append(
            {
                "month": item["month"],
                "carried_in_cents": carried,
                "available_cents": available,
                "left_cents": left,
            }
        )
    return {"months": out, "carry_out_cents": max(0, left) if out else 0}
