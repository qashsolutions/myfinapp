"""Store orders against the bank (December 8, 2026; docs/spec.md "Store orders").

Orders come from the Qash Orders extension; charges and refunds are the bank's own rows. Every
threshold is the caller's from config/insights.yaml `orders`.

by_category   each order's total over its items' categories: one item takes the whole total;
              items all priced share it by price (floor of total x price / sum, the leftover
              cents to the first highest-priced item); anything else (no items, an unpriced
              item among several, an item with no category) is unsorted.
no_order      card charges no order explains: only on accounts that paid a matched order,
              dated from the first order + match_days through read_through, not an order's own
              charge. In date then id order each charge takes room from the nearest order
              placed 0..match_days before it with room left >= the charge (a split shipment);
              an order's room is its total less its own matched charge.
refund_watch  an order with a return started or refunded, matched to a charge: a money-in row on
              the same account, dated on or after the order, no more than its total, settles it
              (the earliest, each refund once, orders by return_seen_on then id); unsettled and
              seen at least refund_days ago, it is waiting.
months        the last `months` calendar months through as_of's (oldest first), each order's
              total by the month it was placed; usual = the mean of the earlier months the
              orders cover whole (the first order on or before the month's 1st; round_div);
              same_days = last month's orders through as_of's day (or its last day); change =
              this month - same_days, only when last month is covered whole, else null.
repeats       items bought at least repeat_min times in the repeat_days ending as_of, matched by
              name (spaces collapsed, ASCII letters upper-cased); the latest name, the count, what
              the priced ones cost, the first and last price, and rose when the last is at least
              price_rise_bps above the first. Most bought first, then most spent, then name.
"""

from __future__ import annotations

from .dates import add_days, add_months, days_in_month, days_until, month_bounds, parse_date
from .errors import RuleError
from .money import _int, ratio_bps, round_div
from .text import collapse_spaces, trim_spaces

_CONFIG = ("match_days", "refund_days", "repeat_min", "repeat_days", "price_rise_bps")


def _config(raw: object) -> dict:
    if not isinstance(raw, dict):
        raise RuleError("invalid_config")
    out = {}
    for key in _CONFIG:
        value = _int(raw.get(key), "invalid_config")
        if value < 0 or (key in ("repeat_min", "repeat_days") and value < 1):
            raise RuleError("invalid_config")
        out[key] = value
    return out


def _list(raw: object, code: str) -> list:
    if not isinstance(raw, list):
        raise RuleError(code)
    return raw


def _obj(raw: object, code: str) -> dict:
    if not isinstance(raw, dict):
        raise RuleError(code)
    return raw


def _positive(raw: object) -> int:
    cents = _int(raw, "invalid_amount")
    if cents <= 0:
        raise RuleError("invalid_amount")
    return cents


def _text_or_none(raw: object, code: str) -> str | None:
    if raw is None:
        return None
    if not isinstance(raw, str) or not raw:
        raise RuleError(code)
    return raw


def _id(raw: object, code: str) -> str:
    if not isinstance(raw, str) or not raw:
        raise RuleError(code)
    return raw


def by_category(orders: object) -> dict:
    totals: dict[str, int] = {}
    unsorted = 0
    total = 0
    rows = _list(orders, "invalid_orders")
    for raw in rows:
        order = _obj(raw, "invalid_orders")
        amount = _positive(order.get("total_cents"))
        total += amount
        items = []
        for it in _list(order.get("items"), "invalid_items"):
            it = _obj(it, "invalid_items")
            cents = it.get("cents")
            items.append(
                {
                    "cents": None if cents is None else _positive(cents),
                    "category_id": _text_or_none(it.get("category_id"), "invalid_items"),
                }
            )
        if len(items) == 1:
            shares = [amount]
        elif items and all(i["cents"] is not None for i in items):
            whole = sum(i["cents"] for i in items)
            shares = [amount * i["cents"] // whole for i in items]
            top = max(range(len(items)), key=lambda k: (items[k]["cents"], -k))
            shares[top] += amount - sum(shares)
        else:
            unsorted += amount
            continue
        for item, share in zip(items, shares, strict=True):
            if item["category_id"] is None:
                unsorted += share
            else:
                totals[item["category_id"]] = totals.get(item["category_id"], 0) + share
    cats = sorted(totals.items(), key=lambda kv: (-kv[1], kv[0]))
    return {
        "orders": len(rows),
        "total_cents": total,
        "categories": [{"category_id": k, "cents": v} for k, v in cats],
        "unsorted_cents": unsorted,
    }


def _charge(raw: object, code: str) -> dict:
    r = _obj(raw, code)
    return {
        "id": _id(r.get("id"), code),
        "date": parse_date(r.get("date")),
        "account_id": _id(r.get("account_id"), code),
        "amount_cents": _positive(r.get("amount_cents")),
    }


def no_order(orders: object, charges: object, read_through: str, config: object) -> dict:
    cfg = _config(config)
    last = parse_date(read_through)
    rows = []
    for raw in _list(orders, "invalid_orders"):
        o = _obj(raw, "invalid_orders")
        rows.append(
            {
                "id": _id(o.get("id"), "invalid_orders"),
                "ordered_on": parse_date(o.get("ordered_on")),
                "total_cents": _positive(o.get("total_cents")),
                "charge_id": _text_or_none(o.get("charge_id"), "invalid_orders"),
            }
        )
    bank = [_charge(c, "invalid_charges") for c in _list(charges, "invalid_charges")]
    by_id = {c["id"]: c for c in bank}
    own = {o["charge_id"] for o in rows if o["charge_id"] is not None}
    accounts = {by_id[i]["account_id"] for i in own if i in by_id}
    if not rows or not accounts:
        return {"checked": 0, "unexplained": []}
    start = add_days(min(o["ordered_on"] for o in rows), cfg["match_days"])
    room = {}
    for o in rows:
        paid = by_id[o["charge_id"]]["amount_cents"] if o["charge_id"] in by_id else 0
        room[o["id"]] = max(0, o["total_cents"] - paid)
    todo = sorted(
        (
            c
            for c in bank
            if c["account_id"] in accounts and start <= c["date"] <= last and c["id"] not in own
        ),
        key=lambda c: (c["date"], c["id"]),
    )
    unexplained = []
    for c in todo:
        fits = [
            o
            for o in rows
            if 0 <= days_until(o["ordered_on"], c["date"]) <= cfg["match_days"]
            and room[o["id"]] >= c["amount_cents"]
        ]
        if fits:
            best = min(fits, key=lambda o: (days_until(o["ordered_on"], c["date"]), o["id"]))
            room[best["id"]] -= c["amount_cents"]
        else:
            unexplained.append(c["id"])
    return {"checked": len(todo), "unexplained": unexplained}


_RETURNS = ("started", "refunded")


def refund_watch(as_of: str, orders: object, refunds: object, config: object) -> dict:
    cfg = _config(config)
    today = parse_date(as_of)
    rows = []
    for raw in _list(orders, "invalid_orders"):
        o = _obj(raw, "invalid_orders")
        if o.get("return_status") not in _RETURNS:
            raise RuleError("invalid_orders")
        rows.append(
            {
                "id": _id(o.get("id"), "invalid_orders"),
                "ordered_on": parse_date(o.get("ordered_on")),
                "total_cents": _positive(o.get("total_cents")),
                "account_id": _id(o.get("account_id"), "invalid_orders"),
                "seen_on": parse_date(o.get("return_seen_on")),
            }
        )
    money_in = [_charge(r, "invalid_refunds") for r in _list(refunds, "invalid_refunds")]
    used: set[str] = set()
    settled = []
    waiting = []
    for o in sorted(rows, key=lambda o: (o["seen_on"], o["id"])):
        fits = [
            r
            for r in money_in
            if r["id"] not in used
            and r["account_id"] == o["account_id"]
            and r["date"] >= o["ordered_on"]
            and r["amount_cents"] <= o["total_cents"]
        ]
        if fits:
            r = min(fits, key=lambda r: (r["date"], r["id"]))
            used.add(r["id"])
            settled.append({"order_id": o["id"], "refund_id": r["id"]})
            continue
        days = days_until(o["seen_on"], today)
        if days >= cfg["refund_days"]:
            waiting.append({"order_id": o["id"], "days": days})
    return {"settled": settled, "waiting": waiting}


def _key(name: str) -> str:
    return "".join(chr(ord(c) - 32) if "a" <= c <= "z" else c for c in name)


def repeats(as_of: str, items: object, config: object) -> dict:
    cfg = _config(config)
    today = parse_date(as_of)
    first_day = add_days(today, 1 - cfg["repeat_days"])
    rows = []
    for raw in _list(items, "invalid_items"):
        it = _obj(raw, "invalid_items")
        name = it.get("name")
        if not isinstance(name, str) or not trim_spaces(name):
            raise RuleError("invalid_items")
        cents = it.get("cents")
        day = parse_date(it.get("ordered_on"))
        rows.append(
            {
                "name": collapse_spaces(trim_spaces(name)),
                "day": day,
                "cents": None if cents is None else _positive(cents),
            }
        )
    rows = sorted(
        (r for r in rows if first_day <= r["day"] <= today), key=lambda r: r["day"]
    )  # stable: ties keep input order
    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(_key(r["name"]), []).append(r)
    out = []
    for key, buys in groups.items():
        if len(buys) < cfg["repeat_min"]:
            continue
        priced = [b["cents"] for b in buys if b["cents"] is not None]
        first = priced[0] if priced else None
        last = priced[-1] if priced else None
        rise = None
        if len(priced) >= 2 and last > first:
            rise = ratio_bps(last - first, first)
        out.append(
            {
                "key": key,
                "name": buys[-1]["name"],
                "count": len(buys),
                "spent_cents": sum(priced),
                "priced": len(priced),
                "first_cents": first,
                "last_cents": last,
                "last_on": buys[-1]["day"].isoformat(),
                "rise_bps": rise,
                "rose": rise is not None and rise >= cfg["price_rise_bps"],
            }
        )
    out.sort(key=lambda g: (-g["count"], -g["spent_cents"], g["key"]))
    for g in out:
        del g["key"]
    return {"repeats": out}


def months(as_of: str, orders: object, months: object) -> dict:
    today = parse_date(as_of)
    count = _int(months, "invalid_months")
    if not 1 <= count <= 24:
        raise RuleError("invalid_months")
    rows = []
    for raw in _list(orders, "invalid_orders"):
        o = _obj(raw, "invalid_orders")
        day = parse_date(o.get("ordered_on"))
        cents = _positive(o.get("total_cents"))
        if day <= today:
            rows.append((day, cents))
    first = min((d for d, _ in rows), default=None)
    this_start = month_bounds(today)[0]
    starts = [add_months(this_start, k - count + 1) for k in range(count)]
    steps = []
    for start in starts:
        key = start.isoformat()[:7]
        mine = [c for d, c in rows if d.isoformat()[:7] == key]
        steps.append({"month": key, "cents": sum(mine), "count": len(mine)})
    whole = [
        s for s, start in zip(steps[:-1], starts[:-1], strict=True) if first and first <= start
    ]
    usual = round_div(sum(s["cents"] for s in whole), len(whole)) if whole else None
    last_start = add_months(this_start, -1)
    last_end = add_days(last_start, min(today.day, days_in_month(last_start)) - 1)
    same = sum(c for d, c in rows if last_start <= d <= last_end)
    covered = first is not None and first <= last_start
    now = steps[-1]
    return {
        "steps": steps,
        "this_month_cents": now["cents"],
        "this_month_count": now["count"],
        "usual_cents": usual,
        "whole_months": len(whole),
        "same_days_cents": same if covered else None,
        "change_cents": now["cents"] - same if covered else None,
        "covered_from": first.isoformat() if first else None,
    }
