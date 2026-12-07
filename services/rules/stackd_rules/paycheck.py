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
from .money import _int, ratio_bps, round_div
from .text import collapse_spaces, trim_spaces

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


# A pay stub (P.2): gross pay and what comes out, each line in one group.
GROUPS = ("taxes", "retirement", "health", "other")
PER_YEAR = {"weekly": 52, "biweekly": 26, "semimonthly": 24, "monthly": 12}


def _line(raw: object) -> dict:
    if not isinstance(raw, dict):
        raise RuleError("invalid_line")
    label = raw.get("label")
    group = raw.get("group")
    if not isinstance(label, str) or not trim_spaces(label) or group not in GROUPS:
        raise RuleError("invalid_line")
    cents = _int(raw.get("cents"), "invalid_amount")
    if cents < 0:
        raise RuleError("invalid_amount")
    return {"label": collapse_spaces(trim_spaces(label)), "group": group, "cents": cents}


def _lines(raw: object) -> list[dict]:
    if not isinstance(raw, list):
        raise RuleError("invalid_line")
    return [_line(r) for r in raw]


def stub(gross_cents: object, lines: object) -> dict:
    """net = gross - every line; each group's total and its share of gross in bps (half-even),
    take-home first, then taxes, retirement, health, other, empty groups left out."""
    gross = _int(gross_cents, "invalid_amount")
    if gross <= 0:
        raise RuleError("invalid_amount")
    rows = _lines(lines)
    deducted = sum(r["cents"] for r in rows)
    net = gross - deducted
    if net < 0:
        raise RuleError("deductions_exceed_gross")
    groups = [{"group": "take_home", "cents": net, "bps": ratio_bps(net, gross)}]
    for g in GROUPS:
        total = sum(r["cents"] for r in rows if r["group"] == g)
        if total:
            groups.append({"group": g, "cents": total, "bps": ratio_bps(total, gross)})
    return {"gross_cents": gross, "deducted_cents": deducted, "net_cents": net, "groups": groups}


def _key(label: str) -> str:
    return "".join(chr(ord(c) - 32) if "a" <= c <= "z" else c for c in label)


def compare(
    before_gross_cents: object,
    before_lines: object,
    after_gross_cents: object,
    after_lines: object,
    interval: object,
) -> dict:
    """Two stubs of one employer: each line matched by its label (spaces collapsed, ASCII
    letters upper-cased; repeats summed), the change per line, biggest first (ties by label in
    code-point order); top = the first, with yearly_cents = its change x paychecks a year."""
    if interval not in PER_YEAR:
        raise RuleError("invalid_interval")
    before_gross = _int(before_gross_cents, "invalid_amount")
    after_gross = _int(after_gross_cents, "invalid_amount")
    if before_gross <= 0 or after_gross <= 0:
        raise RuleError("invalid_amount")

    def totals(rows: list[dict]) -> dict:
        out: dict[str, dict] = {}
        for r in rows:
            k = _key(r["label"])
            if k not in out:
                out[k] = {"label": r["label"], "group": r["group"], "cents": 0}
            out[k]["cents"] += r["cents"]
        return out

    b = totals(_lines(before_lines))
    a = totals(_lines(after_lines))
    moved = []
    for k in sorted(set(b) | set(a)):
        was = b[k]["cents"] if k in b else 0
        now = a[k]["cents"] if k in a else 0
        if was != now:
            src = a.get(k) or b[k]
            moved.append(
                {
                    "label": src["label"],
                    "group": src["group"],
                    "before_cents": was,
                    "after_cents": now,
                    "change_cents": now - was,
                }
            )
    moved.sort(key=lambda m: -abs(m["change_cents"]))  # stable: ties keep label order
    top = moved[0] if moved else None
    return {
        "gross_change_cents": after_gross - before_gross,
        "moved": moved,
        "top": top,
        "yearly_cents": top["change_cents"] * PER_YEAR[interval] if top else None,
    }
