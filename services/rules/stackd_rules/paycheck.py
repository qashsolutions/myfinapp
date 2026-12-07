"""A paycheck from the bank's own deposits (December 7, 2026; docs/spec.md "Paycheck").

summary   one employer's deposits on or before as_of, by date (ties keep input order).
          latest = the last; usual = the median of up to usual_count paychecks before it (an
          even count averages the middle two, half-even); change = latest - usual; changed is
          "up" / "down" when |change| > change_cents or |change| x 10000 > usual x change_bps,
          else null; missed when the expected next payday is more than late_days before as_of
          and no paycheck came on or after it; recent = the last recent_count, oldest first.
"""

from __future__ import annotations

from .dates import add_days, days_until, parse_date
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


_NORMAL = {"weekly": (7, 4), "biweekly": (14, 2)}


def _counts(change: int, base: int, cfg: dict) -> bool:
    size = abs(change)
    return size > cfg["change_cents"] or size * 10000 > base * cfg["change_bps"]


def _stub_ytd(raw: object) -> dict | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise RuleError("invalid_stub")
    gross = raw.get("ytd_gross_cents")
    net = raw.get("ytd_net_cents")
    if gross is None or net is None:
        return None
    gross = _int(gross, "invalid_amount")
    net = _int(net, "invalid_amount")
    if gross <= 0 or net < 0 or net > gross:
        raise RuleError("invalid_amount")
    lines = raw.get("lines")
    if not isinstance(lines, list):
        raise RuleError("invalid_line")
    totals = {g: 0 for g in GROUPS}
    for line in lines:
        if not isinstance(line, dict) or line.get("group") not in GROUPS:
            raise RuleError("invalid_line")
        ytd = line.get("ytd_cents")
        if ytd is None:
            continue
        ytd = _int(ytd, "invalid_amount")
        if ytd < 0:
            raise RuleError("invalid_amount")
        totals[line["group"]] += ytd
    groups = [{"group": "take_home", "cents": net, "bps": ratio_bps(net, gross)}]
    groups += [
        {"group": g, "cents": totals[g], "bps": ratio_bps(totals[g], gross)}
        for g in GROUPS
        if totals[g]
    ]
    return {
        "pay_date": parse_date(raw.get("pay_date")),
        "gross_cents": gross,
        "net_cents": net,
        "groups": groups,
    }


def year(
    as_of: str,
    paychecks: object,
    stub: object,
    interval: object,
    next_payday: object,
    config: object,
) -> dict:
    """The year so far and what's worth knowing (P.4).

    take_home  paychecks dated in as_of's year, on or before it: their count and sum.
    from_stub  the stub's year-to-date columns when its pay date is in that year (gross, net,
               each group's year-to-date and its share of gross), else null.
    extra      every 2 weeks or weekly: the first month (YYYY-MM) of the next 366 days, from
               the next payday, with more paydays than usual (3, or 5), and how many; else null.
    raise      the last paycheck that rose (the summary's test) over the one before and that
               every later paycheck stays near (none counts as a change from it): its date and
               the rise; null when none.
    """
    today = parse_date(as_of)
    cfg = _config(config)
    if interval not in PER_YEAR:
        raise RuleError("invalid_interval")
    if not isinstance(paychecks, list):
        raise RuleError("invalid_paychecks")
    rows = sorted(
        (p for p in (_paycheck(p) for p in paychecks) if p["date"] <= today),
        key=lambda p: p["date"],
    )
    mine = [p for p in rows if p["date"].year == today.year]

    ytd = _stub_ytd(stub)
    if ytd is not None and (ytd["pay_date"].year != today.year or ytd["pay_date"] > today):
        ytd = None
    if ytd is not None:
        ytd["pay_date"] = ytd["pay_date"].isoformat()

    extra = None
    if interval in _NORMAL and next_payday is not None:
        step, normal = _NORMAL[interval]
        day = parse_date(next_payday)
        end = add_days(today, 366)
        counts: dict[str, int] = {}
        order: list[str] = []
        while day <= end:
            key = day.isoformat()[:7]
            if key not in counts:
                counts[key] = 0
                order.append(key)
            counts[key] += 1
            day = add_days(day, step)
        for key in order:
            if counts[key] > normal:
                extra = {"month": key, "paydays": counts[key]}
                break

    rise = None
    for i in range(len(rows) - 1, 0, -1):
        now, before = rows[i]["amount_cents"], rows[i - 1]["amount_cents"]
        up = now - before
        if up > 0 and _counts(up, before, cfg):
            later = rows[i + 1 :]
            if all(not _counts(p["amount_cents"] - now, now, cfg) for p in later):
                rise = {"since": rows[i]["date"].isoformat(), "change_cents": up}
            break

    return {
        "year": today.year,
        "count": len(mine),
        "take_home_cents": sum(p["amount_cents"] for p in mine),
        "from_stub": ytd,
        "extra": extra,
        "raise": rise,
    }
