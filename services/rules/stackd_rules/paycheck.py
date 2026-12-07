"""A paycheck from the bank's own deposits (December 7, 2026; docs/spec.md "Paycheck").

summary   one employer's deposits on or before as_of, by date (ties keep input order).
          latest = the last; usual = the median of up to usual_count paychecks before it (an
          even count averages the middle two, half-even); change = latest - usual; changed is
          "up" / "down" when |change| > change_cents or |change| x 10000 > usual x change_bps,
          else null; missed when the expected next payday is more than late_days before as_of
          and no paycheck came on or after it; recent = the last recent_count, oldest first.
"""

from __future__ import annotations

from .dates import days_until, parse_date
from .errors import RuleError
from .money import _int, round_div

_CONFIG = ("change_cents", "change_bps", "late_days", "usual_count", "recent_count")


def _config(raw: object) -> dict:
    if not isinstance(raw, dict):
        raise RuleError("invalid_config")
    out = {}
    for key in _CONFIG:
        value = _int(raw.get(key), "invalid_config")
        if value < 0 or (key.endswith("_count") and value < 1):
            raise RuleError("invalid_config")
        out[key] = value
    return out


def _paycheck(raw: object) -> dict:
    if not isinstance(raw, dict):
        raise RuleError("invalid_paychecks")
    cents = _int(raw.get("amount_cents"), "invalid_amount")
    if cents <= 0:
        raise RuleError("invalid_amount")
    return {"date": parse_date(raw.get("date")), "amount_cents": cents}


def _median(values: list[int]) -> int:
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return round_div(ordered[mid - 1] + ordered[mid], 2)


def summary(as_of: str, paychecks: object, next_date: object, config: object) -> dict:
    today = parse_date(as_of)
    cfg = _config(config)
    if not isinstance(paychecks, list):
        raise RuleError("invalid_paychecks")
    rows = [p for p in (_paycheck(p) for p in paychecks) if p["date"] <= today]
    rows = sorted(rows, key=lambda p: p["date"])  # stable: ties keep input order
    expected = None if next_date is None else parse_date(next_date)

    latest = rows[-1] if rows else None
    before = [p["amount_cents"] for p in rows[:-1]][-cfg["usual_count"] :]
    usual = _median(before) if before else None
    change = None if latest is None or usual is None else latest["amount_cents"] - usual
    changed = None
    if change:
        big = abs(change) > cfg["change_cents"] or abs(change) * 10000 > usual * cfg["change_bps"]
        if big:
            changed = "up" if change > 0 else "down"

    days_late = None
    if expected is not None and not (latest is not None and latest["date"] >= expected):
        late = days_until(expected, today)
        if late > cfg["late_days"]:
            days_late = late

    def out(p: dict) -> dict:
        return {"date": p["date"].isoformat(), "amount_cents": p["amount_cents"]}

    return {
        "count": len(rows),
        "latest": out(latest) if latest else None,
        "usual_cents": usual,
        "change_cents": change,
        "changed": changed,
        "missed": days_late is not None,
        "days_late": days_late,
        "recent": [out(p) for p in rows[-cfg["recent_count"] :]],
    }
