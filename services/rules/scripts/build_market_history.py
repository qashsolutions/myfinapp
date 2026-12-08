"""market_history.csv -> market_history.json: past US market years for growth.history, here and
in the TS port. Refuses a gap, a repeated year, or a return of -100% or worse.

Run: uv run python scripts/build_market_history.py
"""

from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
CSV = HERE.parent / "stackd_rules" / "config" / "market_history.csv"
TARGETS = [
    HERE.parent / "stackd_rules" / "config" / "market_history.json",
    HERE.parent.parent.parent / "packages" / "rules" / "src" / "market_history.json",
]
FIELDS = ["year", "stocks_bps", "inflation_bps", "real_bps"]


class HistoryError(ValueError):
    pass


def compile_rows(text: str) -> dict:
    lines = [ln for ln in text.splitlines() if ln.strip() and not ln.startswith("#")]
    if lines[0].split(",") != FIELDS:
        raise HistoryError(f"the header must be {','.join(FIELDS)}")
    years = []
    for ln in lines[1:]:
        parts = ln.split(",")
        if len(parts) != len(FIELDS):
            raise HistoryError(f"bad row: {ln!r}")
        row = dict(zip(FIELDS, (int(p) for p in parts), strict=True))
        if years and row["year"] != years[-1]["year"] + 1:
            raise HistoryError(f"years must follow one another: {row['year']}")
        if any(row[f] <= -10000 for f in FIELDS[1:]):
            raise HistoryError(f"{row['year']}: a return of -100% or worse")
        years.append(row)
    if not years:
        raise HistoryError("no years")
    return {"first": years[0]["year"], "last": years[-1]["year"], "years": years}


def render() -> str:
    return json.dumps(compile_rows(CSV.read_text(encoding="utf-8")), indent=1) + "\n"


if __name__ == "__main__":
    text = render()
    for target in TARGETS:
        target.write_text(text, encoding="utf-8")
        print(f"wrote {target}")
