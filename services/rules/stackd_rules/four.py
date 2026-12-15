"""Your four: the one calculation (December 15, 2026; docs/spec.md "The one calculation";
invariant 147).

view       a period's money in -> four parts (Fixed, Savings, Investing, Guilt-free) plus Not
           sorted -> each part's categories -> each category's entries. The parts come from the
           period totals' `by_category` only (`cashflow.period_totals`), each category placed by
           the caller's `part`; the entries (null when only the totals are known) are grouped
           again per category, signed as the totals sign them, so `reconcile` can say where the
           two differ. Income = In less money in to sort (no category, not a transfer, not on a
           card, not pay); each part's share = ratio_bps(cents, income), null when income <= 0;
           its tone by the person's own range; its headline share in tenths of a percent.
reconcile  every parent whose children don't add up to the cent.
"""

from __future__ import annotations

from .dates import parse_date
from .errors import RuleError
from .money import _int, ratio_bps

PARTS = ("fixed", "savings", "investing", "guilt", "unsorted")
TARGET_PARTS = ("fixed", "savings", "investing", "guilt")


def _obj(raw: object, code: str) -> dict:
    if not isinstance(raw, dict):
        raise RuleError(code)
    return raw


def _list(raw: object, code: str) -> list:
    if not isinstance(raw, list):
        raise RuleError(code)
    return raw


def _id_or_none(raw: object, code: str) -> str | None:
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise RuleError(code)
    return raw


def _targets(raw: object) -> dict:
    r = _obj(raw, "invalid_targets")
    out = {}
    for part in TARGET_PARTS:
        rng = _obj(r.get(part), "invalid_targets")
        low = _int(rng.get("low"), "invalid_targets")
        high = _int(rng.get("high"), "invalid_targets")
        if low < 0 or low > high:
            raise RuleError("invalid_targets")
        out[part] = {"low": low, "high": high}
    return out


def _parts_of(raw: object) -> dict:
    out: dict[str, str] = {}
    for c in _list(raw, "invalid_categories"):
        c = _obj(c, "invalid_categories")
        cid = c.get("id")
        if not isinstance(cid, str):
            raise RuleError("invalid_categories")
        part = c.get("part")
        if part not in PARTS:
            raise RuleError("invalid_part")
        out[cid] = part
    return out


def _bool(raw: object) -> bool:
    if raw is None:
        return False
    if not isinstance(raw, bool):
        raise RuleError("invalid_entries")
    return raw


def _tone(part: str, share: int | None, rng: dict | None, fun_left: int | None) -> str:
    """The owner's colours (December 15, 2026): Fixed below its range good, inside it (both ends)
    warn, above it bad; Savings and Investing below their low warn, else good; Guilt-free bad
    only when the money left for fun is below 0; Not sorted, or no share, plain."""
    if part == "guilt":
        return "bad" if fun_left is not None and fun_left < 0 else "plain"
    if part == "unsorted" or share is None or rng is None:
        return "plain"
    if part == "fixed":
        if share < rng["low"]:
            return "good"
        return "warn" if share <= rng["high"] else "bad"
    return "warn" if share < rng["low"] else "good"


def _tenths(part: str, bps: int | None, rng: dict | None) -> int | None:
    """A share in tenths of a percent as the person reads it: the nearer tenth (a half goes up),
    unless that puts it on the other side of one of the person's boundaries, then the other
    neighbour, so 6001 bps reads 60.1 and 4999 reads 49.9 under 50-60."""
    if bps is None:
        return None
    if bps < 0:
        return -_tenths(part, -bps, rng)
    low = bps // 10
    high = low + 1
    near = high if bps - low * 10 >= 5 else low
    if _tone(part, near * 10, rng, None) == _tone(part, bps, rng, None):
        return near
    return high if near == low else low


def view(
    start: str,
    end: str,
    totals: dict,
    categories: list,
    targets: dict,
    entries: list | None = None,
    pay_rows: list | None = None,
    jar_cents: int | None = None,
    periods: list | None = None,
) -> dict:
    first = parse_date(start)
    last = parse_date(end)
    if last < first:
        raise RuleError("invalid_range")
    t = _obj(totals, "invalid_totals")
    in_cents = _int(t.get("in_cents"), "invalid_totals")
    out_cents = _int(t.get("out_cents"), "invalid_totals")
    saved_cents = _int(t.get("saved_cents"), "invalid_totals")
    kept_cents = _int(t.get("kept_cents"), "invalid_totals")
    by_category = []
    for r in _list(t.get("by_category"), "invalid_totals"):
        r = _obj(r, "invalid_totals")
        by_category.append(
            (
                _id_or_none(r.get("category_id"), "invalid_totals"),
                _int(r.get("out_cents"), "invalid_totals"),
            )
        )
    part_of = _parts_of(categories)
    goals = _targets(targets)
    jar = 0 if jar_cents is None else _int(jar_cents, "invalid_amount")

    pay: set[tuple[str, int]] = set()
    for r in _list([] if pay_rows is None else pay_rows, "invalid_pay_rows"):
        r = _obj(r, "invalid_pay_rows")
        pay.add(
            (parse_date(r.get("date")).isoformat(), _int(r.get("amount_cents"), "invalid_amount"))
        )

    slices = None
    if periods is not None:
        slices = []
        for p in _list(periods, "invalid_periods"):
            p = _obj(p, "invalid_periods")
            slices.append(
                {
                    "start": parse_date(p.get("start")).isoformat(),
                    "end": parse_date(p.get("end")).isoformat(),
                    "in_cents": _int(p.get("in_cents"), "invalid_periods"),
                    "out_cents": _int(p.get("out_cents"), "invalid_periods"),
                }
            )

    # Each category's entries, signed as the totals sign them: out adds, a refund (money in with
    # a spending category) takes away; transfers and income are never spending.
    by_entries: dict[str | None, list] = {}
    moved = 0
    unsorted_in = 0
    unsorted_in_ids: list[str] = []
    for e in _list([] if entries is None else entries, "invalid_entries"):
        e = _obj(e, "invalid_entries")
        eid = e.get("id")
        if not isinstance(eid, str):
            raise RuleError("invalid_entries")
        day = parse_date(e.get("date"))
        count_date = e.get("count_date")
        counts_on = day if count_date is None else parse_date(count_date)
        cents = _int(e.get("amount_cents"), "invalid_amount")
        direction = e.get("direction")
        if direction not in ("in", "out"):
            raise RuleError("invalid_direction")
        category_id = _id_or_none(e.get("category_id"), "invalid_entries")
        account_type = _id_or_none(e.get("account_type"), "invalid_entries")
        if not first <= counts_on <= last:
            continue
        if _bool(e.get("is_transfer")):
            if direction == "in" and account_type == "savings":
                moved += cents
            continue
        if direction == "in" and e.get("category_kind") != "expense":
            is_pay = count_date is not None or (day.isoformat(), cents) in pay
            if not category_id and account_type != "credit_card" and not is_pay:
                unsorted_in += cents
                unsorted_in_ids.append(eid)
            continue
        row = by_entries.setdefault(category_id, [0, []])
        row[0] += cents if direction == "out" else -cents
        row[1].append(eid)

    lines: dict[str, list] = {p: [] for p in PARTS}
    seen = set()
    for cid, cents in by_category:
        seen.add(cid)
        found = by_entries.get(cid)
        lines[part_of.get(cid, "unsorted") if cid is not None else "unsorted"].append(
            {
                "id": cid,
                "cents": cents,
                "entry_cents": None if entries is None else (found[0] if found else 0),
                "entry_ids": list(found[1]) if found else [],
            }
        )
    # A category with entries the totals left out still shows, so the check can name it.
    if entries is not None:
        for cid, (cents, ids) in by_entries.items():
            if cid in seen:
                continue
            lines[part_of.get(cid, "unsorted") if cid is not None else "unsorted"].append(
                {"id": cid, "cents": 0, "entry_cents": cents, "entry_ids": list(ids)}
            )

    income = in_cents - unsorted_in
    base = income if income > 0 else None
    part_cents = {p: sum(c["cents"] for c in lines[p]) for p in PARTS}
    fun_left = None if base is None else income - sum(part_cents.values())
    parts = []
    for p in PARTS:
        cats = sorted(lines[p], key=lambda c: (-c["cents"], c["id"] or ""))
        share = None if base is None else ratio_bps(part_cents[p], base)
        rng = goals.get(p)
        parts.append(
            {
                "id": p,
                "cents": part_cents[p],
                "share_bps": share,
                "share_tenths": _tenths(p, share, rng),
                "tone": _tone(p, share, rng, fun_left),
                "categories": cats,
            }
        )
    out = {
        "start": first.isoformat(),
        "end": last.isoformat(),
        "in_cents": in_cents,
        "income_cents": income,
        "unsorted_in_cents": unsorted_in,
        "unsorted_in_ids": unsorted_in_ids,
        "out_cents": out_cents,
        "left_cents": in_cents - out_cents,
        "saved_cents": saved_cents,
        "kept_cents": kept_cents,
        "refund_cents": -sum(c for _, c in by_category if c < 0),
        "moved_to_savings_cents": moved,
        "jar_cents": jar,
        "fun_left_cents": fun_left,
        "parts": parts,
        "periods": slices,
    }
    out["mismatches"] = reconcile(out)
    return out


def reconcile(view: dict) -> list[dict]:
    """Every parent whose children don't add up, in a fixed order (invariant 147)."""
    v = _obj(view, "invalid_view")

    def num(raw: object) -> int:
        return _int(raw, "invalid_view")

    out: list[dict] = []

    def check(what: str, parent: int, children: int) -> None:
        if parent != children:
            out.append({"what": what, "parent": parent, "children": children})

    in_cents = num(v.get("in_cents"))
    out_cents = num(v.get("out_cents"))
    left = num(v.get("left_cents"))
    saved = num(v.get("saved_cents"))
    parts = []
    for p in _list(v.get("parts"), "invalid_view"):
        p = _obj(p, "invalid_view")
        pid = p.get("id")
        if pid not in PARTS:
            raise RuleError("invalid_part")
        cats = []
        for c in _list(p.get("categories"), "invalid_view"):
            c = _obj(c, "invalid_view")
            entry = c.get("entry_cents")
            cats.append(
                (
                    _id_or_none(c.get("id"), "invalid_view"),
                    num(c.get("cents")),
                    None if entry is None else num(entry),
                )
            )
        parts.append((pid, num(p.get("cents")), cats))

    def part(pid: str) -> int:
        return next((c for i, c, _ in parts if i == pid), 0)

    check(
        "In = income + money in to sort",
        in_cents,
        num(v.get("income_cents")) + num(v.get("unsorted_in_cents")),
    )
    check("In = Out + Left", in_cents, out_cents + left)
    check("Kept = Left + Saved", num(v.get("kept_cents")), left + saved)
    check("Saved = Savings + Investing", saved, part("savings") + part("investing"))
    check("Out = four parts + Not sorted", out_cents, sum(c for _, c, _ in parts))
    for pid, cents, cats in parts:
        check(f"{pid} = its categories", cents, sum(c for _, c, _ in cats))
        for cid, c, entry in cats:
            if entry is not None:
                check(f"{'none' if cid is None else cid} = its entries", c, entry)
    periods = v.get("periods")
    if periods is not None:
        rows = [_obj(p, "invalid_view") for p in _list(periods, "invalid_view")]
        if rows:
            check("month In = its pay periods", in_cents, sum(num(p.get("in_cents")) for p in rows))
            check(
                "month Out = its pay periods", out_cents, sum(num(p.get("out_cents")) for p in rows)
            )
    return out
