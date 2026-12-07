"""Insights from the user's own history (fast-follow 8; docs/spec.md "Rules added for money in &
out, imports and the forecast"). Every number is arithmetic over entries, bills and the
forecast the device already has: no model, no network. Thresholds come from config
(config/next_move.yaml), passed in so these stay pure.

safe_to_spend   the forecast's lowest balance through the next pay period, minus the buffer
vs_usual        categories running above the same days of recent months
lumpy_bills     quarterly / yearly bills ahead, with a monthly amount to set aside
seasonal        months that ran high last year, coming up again
"""

from __future__ import annotations

from datetime import date

from . import dates, money, recurring
from .errors import RuleError
from .fingerprint import clean_description
from .money import _int
from .text import trim_spaces

LUMPY = ("quarterly", "yearly")


def _threshold(thresholds: object, key: str) -> int:
    if not isinstance(thresholds, dict):
        raise RuleError("invalid_thresholds")
    value = thresholds.get(key)
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise RuleError("invalid_thresholds")
    return value


def _month_key(day: date) -> str:
    return day.isoformat()[:7]  # strftime("%Y") skips the zero pad before 1000 on glibc


def _month_start(day: date) -> date:
    return day.replace(day=1)


# --- safe to spend ------------------------------------------------------------------------


def _paydays(raw: object, today: date) -> list[date]:
    """The paydays after today, once each, earliest first."""
    if not isinstance(raw, list):
        raise RuleError("invalid_paydays")
    return sorted({d for d in (dates.parse_date(p) for p in raw) if d > today})


def safe_to_spend(
    days: list, buffer_cents: int, as_of: str, until: str, paydays: object = None
) -> dict:
    """Room to spend beyond the usual daily spending the forecast already counts.

    The window runs from today through the day before the payday after next when two paydays
    are known (the next whole pay period, October 29, 2026: a payday two days away never makes
    the whole balance spendable in two days), the day before the next payday when one is
    known, else through `until`. `paydays` left out or null keeps the `until` window.
    """
    today = dates.parse_date(as_of)
    last = dates.parse_date(until)
    buffer = _int(buffer_cents)
    payday: date | None = None
    kind = "until"
    if paydays is not None:
        ahead = _paydays(paydays, today)
        if len(ahead) >= 2:
            payday, kind = ahead[1], "pay_period"
        elif ahead:
            payday, kind = ahead[0], "payday"
        if payday is not None:
            last = dates.add_days(payday, -1)
    if not isinstance(days, list):
        raise RuleError("invalid_days")
    window: list[tuple[date, int]] = []
    for raw in days:
        if not isinstance(raw, dict):
            raise RuleError("invalid_days")
        day = dates.parse_date(raw.get("date"))
        balance = _int(raw.get("balance_cents"))
        if today <= day <= last:
            window.append((day, balance))
    if not window:
        raise RuleError("invalid_range")
    window.sort()
    lowest_day, lowest = window[0]
    for day, balance in window:
        if balance < lowest:
            lowest_day, lowest = day, balance
    safe = max(0, lowest - buffer)
    return {
        "safe_cents": safe,
        "per_day_cents": money.round_div(safe, len(window)),
        "until": window[-1][0].isoformat(),
        "days": len(window),
        "lowest_cents": lowest,
        "lowest_date": lowest_day.isoformat(),
        "payday": payday.isoformat() if payday is not None else None,
        "window": kind,
    }


# --- more than usual ----------------------------------------------------------------------


def _spend_rows(entries: object) -> list[dict]:
    """Net spend per entry: out counts, a refund (money in, expense category) subtracts."""
    if not isinstance(entries, list):
        raise RuleError("invalid_entries")
    rows = []
    for raw in entries:
        if not isinstance(raw, dict):
            raise RuleError("invalid_entry")
        day = dates.parse_date(raw.get("date"))
        cents = _int(raw.get("amount_cents"))
        if cents < 0:
            raise RuleError("invalid_amount")
        direction = raw.get("direction")
        if direction not in ("in", "out"):
            raise RuleError("invalid_direction")
        if not isinstance(raw.get("is_transfer"), bool):
            raise RuleError("invalid_entry")
        kind = raw.get("category_kind")
        if kind not in ("expense", "income", None):
            raise RuleError("invalid_category")
        category = raw.get("category_id")
        if category is not None and not isinstance(category, str):
            raise RuleError("invalid_category")
        net = 0
        if not raw["is_transfer"] and kind == "expense":
            net = cents if direction == "out" else -cents
        rows.append({"date": day, "net": net, "category_id": category})
    return rows


def _covered_from(history_from: object) -> date | None:
    """The first day the person's data covers (October 29, 2026): a month is history only when
    this is on or before its 1st. Null: every month with entries counts."""
    return None if history_from is None else dates.parse_date(history_from)


def _covered(start: date, since: date | None) -> bool:
    return since is None or since <= start


def vs_usual(
    as_of: str, entries: list, thresholds: dict, months: int, history_from: object = None
) -> dict:
    today = dates.parse_date(as_of)
    since = _covered_from(history_from)
    floor_cents = _threshold(thresholds, "usual_increase_cents")
    floor_bps = _threshold(thresholds, "usual_increase_bps")
    lookback = _int(months)
    if lookback < 1:
        raise RuleError("invalid_months")
    rows = _spend_rows(entries)
    this_month = _month_start(today)
    current: dict[str, int] = {}
    for r in rows:
        if this_month <= r["date"] <= today and r["category_id"] is not None and r["net"]:
            current[r["category_id"]] = current.get(r["category_id"], 0) + r["net"]
    used = 0
    past: dict[str, int] = {}
    for back in range(1, lookback + 1):
        start = dates.add_months(this_month, -back)
        end = start.replace(day=min(today.day, dates.days_in_month(start)))
        month_end = start.replace(day=dates.days_in_month(start))
        if not any(start <= r["date"] <= month_end for r in rows):
            continue  # a month with no entries at all is missing data, not zero spend
        if not _covered(start, since):
            continue  # a month the data only partly covers is not "usual" (October 29, 2026)
        used += 1
        for r in rows:
            if start <= r["date"] <= end and r["category_id"] is not None and r["net"]:
                past[r["category_id"]] = past.get(r["category_id"], 0) + r["net"]
    flagged = []
    if used:
        for category, now in current.items():
            usual = money.round_div(past.get(category, 0), used)
            increase = now - usual
            if increase >= floor_cents and now * 10000 >= usual * (10000 + floor_bps):
                flagged.append(
                    {
                        "category_id": category,
                        "current_cents": now,
                        "usual_cents": usual,
                        "increase_cents": increase,
                    }
                )
    flagged.sort(key=lambda f: (-f["increase_cents"], f["category_id"]))
    return {"months_used": used, "flagged": flagged}


# --- bigger months ahead ------------------------------------------------------------------


def lumpy_bills(as_of: str, series: list, thresholds: dict, months: int) -> dict:
    today = dates.parse_date(as_of)
    big_cents = _threshold(thresholds, "lumpy_month_cents")
    horizon = _int(months)
    if horizon < 1:
        raise RuleError("invalid_months")
    if not isinstance(series, list):
        raise RuleError("invalid_series")
    first_month = _month_start(today)
    last_month = dates.add_months(first_month, horizon - 1)
    last_day = last_month.replace(day=dates.days_in_month(last_month))
    bills = []
    totals: dict[str, int] = {}
    for raw in series:
        if not isinstance(raw, dict):
            raise RuleError("invalid_series")
        interval = raw.get("interval")
        if not recurring.is_interval(interval):
            raise RuleError("invalid_interval")
        if raw.get("kind") not in ("bill", "income"):
            raise RuleError("invalid_series")
        cents = _int(raw.get("expected_cents"))
        if cents < 0:
            raise RuleError("invalid_amount")
        payee = recurring.clean_description(raw.get("payee"))
        due = dates.parse_date(raw.get("next_date"))
        if raw["kind"] != "bill" or not recurring.far_apart(interval):
            continue
        while due < today:
            due = recurring.step(due, interval)
        months_to_save = (due.year - today.year) * 12 + due.month - today.month + 1
        bills.append(
            {
                "payee": payee,
                "interval": interval,
                "due_date": due.isoformat(),
                "amount_cents": cents,
                "months_to_save": months_to_save,
                "per_month_cents": money.round_div(cents, months_to_save),
            }
        )
        occurrence = due
        while occurrence <= last_day:
            key = _month_key(occurrence)
            totals[key] = totals.get(key, 0) + cents
            occurrence = recurring.step(occurrence, interval)
    bills.sort(key=lambda b: (b["due_date"], b["payee"]))
    return {
        "bills": bills,
        "months": [
            {"month": key, "total_cents": totals[key], "big": totals[key] >= big_cents}
            for key in sorted(totals)
        ],
    }


# --- seasonal spikes ----------------------------------------------------------------------


def seasonal(as_of: str, entries: list, thresholds: dict, history_from: object = None) -> dict:
    today = dates.parse_date(as_of)
    since = _covered_from(history_from)
    floor_cents = _threshold(thresholds, "seasonal_increase_cents")
    floor_bps = _threshold(thresholds, "seasonal_increase_bps")
    rows = _spend_rows(entries)
    this_month = _month_start(today)
    by_month: dict[str, int] = {}
    with_entries: set[str] = set()
    for r in rows:
        key = _month_key(r["date"])
        with_entries.add(key)
        by_month[key] = by_month.get(key, 0) + r["net"]

    def counts(month: date) -> bool:
        return _month_key(month) in with_entries and _covered(month, since)

    history = [
        _month_key(dates.add_months(this_month, -back))
        for back in range(1, 13)
        if counts(dates.add_months(this_month, -back))
    ]
    flagged = []
    if len(history) >= 6:
        usual = money.round_div(sum(by_month.get(key, 0) for key in history), len(history))
        for ahead in (1, 2):
            month = dates.add_months(this_month, ahead)
            last_year = _month_key(dates.add_months(month, -12))
            if not counts(dates.add_months(month, -12)):
                continue
            spent = by_month.get(last_year, 0)
            increase = spent - usual
            if increase >= floor_cents and spent * 10000 >= usual * (10000 + floor_bps):
                flagged.append(
                    {
                        "month": _month_key(month),
                        "last_year_month": last_year,
                        "last_year_cents": spent,
                        "usual_cents": usual,
                        "increase_cents": increase,
                    }
                )
    return {"months_of_history": len(history), "flagged": flagged}


def _top_row(raw: object) -> dict:
    if not isinstance(raw, dict) or not isinstance(raw.get("id"), str):
        raise RuleError("invalid_entry")
    cents = _int(raw.get("amount_cents"), "invalid_amount")
    if cents < 0:
        raise RuleError("invalid_amount")
    if raw.get("direction") not in ("in", "out") or not isinstance(raw.get("is_transfer"), bool):
        raise RuleError("invalid_entry")
    payee = raw.get("payee")
    if payee is not None and not isinstance(payee, str):
        raise RuleError("invalid_description")
    return {
        "id": raw["id"],
        "date": dates.parse_date(raw.get("date")),
        "cents": cents,
        "out": raw["direction"] == "out" and not raw["is_transfer"],
        "payee": payee,
        "key": clean_description(payee) if payee is not None else "",
    }


def top_spending(start: str, end: str, entries: list, limit: int) -> dict:
    """The biggest single amounts out and the merchants paid most often between two dates."""
    first, last = dates.parse_date(start), dates.parse_date(end)
    if last < first:
        raise RuleError("invalid_range")
    n = _int(limit, "invalid_limit")
    if not 1 <= n <= 20:
        raise RuleError("invalid_limit")
    if not isinstance(entries, list):
        raise RuleError("invalid_entries")
    rows = [r for r in (_top_row(e) for e in entries) if r["out"] and first <= r["date"] <= last]
    by_size = sorted(rows, key=lambda r: r["id"])
    by_size.sort(key=lambda r: r["date"], reverse=True)
    by_size.sort(key=lambda r: r["cents"], reverse=True)
    largest = [
        {
            "id": r["id"],
            "date": r["date"].isoformat(),
            "amount_cents": r["cents"],
            "payee": r["payee"],
        }
        for r in by_size[:n]
    ]
    groups: dict[str, list[dict]] = {}
    for r in rows:
        if r["key"]:
            groups.setdefault(r["key"], []).append(r)
    merchants = []
    for key, items in groups.items():
        # the latest date; on the same day the smallest id (max keeps the first of equals)
        latest = max(sorted(items, key=lambda r: r["id"]), key=lambda r: r["date"])
        merchants.append(
            {
                "key": key,
                "name": trim_spaces(latest["payee"]),
                "count": len(items),
                "total_cents": sum(r["cents"] for r in items),
                "last_date": latest["date"].isoformat(),
            }
        )
    merchants.sort(key=lambda m: (-m["count"], -m["total_cents"], m["key"]))
    return {"largest": largest, "merchants": merchants[:n], "count": len(rows)}


# --- one change (the month review, October 28, 2026) --------------------------------------


def _order(order: object) -> list[str]:
    if (
        not isinstance(order, list)
        or not order
        or not all(isinstance(k, str) for k in order)
        or len(set(order)) != len(order)
    ):
        raise RuleError("invalid_order")
    return order


def one_change(candidates: object, order: object) -> dict:
    """The month review's one change: the candidate worth the most a year.

    Each candidate is {kind, amounts_cents, months}: yearly = round_div(sum(amounts) x 12, months).
    Yearly <= 0 is skipped; the largest wins, ties by the kind's place in `order`, then the
    earlier candidate. Returns {"pick": {index, kind, yearly_cents}} or {"pick": None}.
    """
    kinds = _order(order)
    if not isinstance(candidates, list):
        raise RuleError("invalid_candidates")
    best: tuple[int, int, int] | None = None  # (-yearly, rank, index): smallest wins
    pick = None
    for index, raw in enumerate(candidates):
        if not isinstance(raw, dict):
            raise RuleError("invalid_candidates")
        kind = raw.get("kind")
        if not isinstance(kind, str) or kind not in kinds:
            raise RuleError("invalid_kind")
        amounts = raw.get("amounts_cents")
        if not isinstance(amounts, list) or not amounts:
            raise RuleError("invalid_amount")
        total = sum(_int(a, "invalid_amount") for a in amounts)
        months = raw.get("months")
        if isinstance(months, bool) or not isinstance(months, int) or months < 1:
            raise RuleError("invalid_months")
        yearly = money.round_div(total * 12, _int(months, "invalid_months"))
        if yearly <= 0:
            continue
        key = (-yearly, kinds.index(kind), index)
        if best is None or key < best:
            best = key
            pick = {"index": index, "kind": kind, "yearly_cents": yearly}
    return {"pick": pick}


def age_of_money(as_of: str, entries: list, window: int) -> dict:
    """Age of money (docs/spec.md "Calculation rules"): how long money waited between coming in
    and going out. Money in is a lot; money out takes from the oldest lots first; over the last
    `window` money-out rows, the cents-weighted age of the cents a lot covered."""
    today = dates.parse_date(as_of)
    window = _int(window)
    if window < 1 or window > 1000:
        raise RuleError("invalid_window")
    if not isinstance(entries, list):
        raise RuleError("invalid_entry")
    rows = []
    for i, e in enumerate(entries):
        if not isinstance(e, dict) or e.get("direction") not in ("in", "out"):
            raise RuleError("invalid_entry")
        cents = _int(e.get("amount_cents"))
        if cents < 0:
            raise RuleError("invalid_entry")
        day = dates.parse_date(e.get("date"))
        if day > today:
            continue
        rows.append((day, 0 if e["direction"] == "in" else 1, i, cents))
    rows.sort()
    lots: list[list] = []
    outs = []
    for day, kind, _, cents in rows:
        if kind == 0:
            if cents > 0:
                lots.append([day, cents])
            continue
        need = cents
        weighted = 0
        covered = 0
        while need > 0 and lots:
            lot = lots[0]
            take = min(need, lot[1])
            weighted += take * (day - lot[0]).days
            covered += take
            need -= take
            lot[1] -= take
            if lot[1] == 0:
                lots.pop(0)
        outs.append((cents, covered, weighted))
    last = outs[-window:]
    covered = sum(o[1] for o in last)
    weighted = sum(o[2] for o in last)
    return {
        "days": money.round_div(weighted, covered) if covered > 0 else None,
        "outflows": len(last),
        "uncovered_cents": sum(o[0] - o[1] for o in last),
    }
