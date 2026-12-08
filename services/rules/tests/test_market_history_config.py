"""Past markets (December 7, 2026): both generated copies are current, the years follow one
another from 1928, and a bad table is refused before it can reach growth.history."""

import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location(
    "build_market_history", ROOT / "scripts" / "build_market_history.py"
)
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def test_generated_copies_are_current() -> None:
    for target in build.TARGETS:
        assert target.read_text() == build.render(), f"{target} is stale: run the build script"


def test_the_table() -> None:
    out = build.compile_rows(build.CSV.read_text(encoding="utf-8"))
    assert out["first"] == 1928
    years = [y["year"] for y in out["years"]]
    assert years == list(range(1928, out["last"] + 1))
    # spot checks against the source sheet: 1931's crash and 1933's rebound
    by_year = {y["year"]: y for y in out["years"]}
    assert by_year[1931]["stocks_bps"] == -4384
    assert by_year[1933]["stocks_bps"] == 4998


@pytest.mark.parametrize(
    "text",
    [
        "year,stocks_bps,inflation_bps,real_bps\n2000,1,1,1\n2002,1,1,1\n",
        "year,stocks_bps,inflation_bps,real_bps\n2000,-10000,1,1\n",
        "year,stocks,inflation,real\n2000,1,1,1\n",
        "year,stocks_bps,inflation_bps,real_bps\n2000,1,1\n",
    ],
)
def test_bad_tables_are_refused(text: str) -> None:
    with pytest.raises(build.HistoryError):
        build.compile_rows(text)
