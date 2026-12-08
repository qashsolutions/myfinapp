"""insights.yaml -> insights.json, for the Python rules (stdlib json) and the TS port.

Run: uv run python scripts/build_insights.py
"""

from __future__ import annotations

import json
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
YAML = HERE.parent / "stackd_rules" / "config" / "insights.yaml"
TARGETS = [
    HERE.parent / "stackd_rules" / "config" / "insights.json",
    HERE.parent.parent.parent / "packages" / "rules" / "src" / "insights.json",
]


def compile_config() -> dict:
    data = yaml.safe_load(YAML.read_text(encoding="utf-8"))
    return {
        "version": int(data["version"]),
        "thresholds": {str(k): int(v) for k, v in data["thresholds"].items()},
        "budget_alerts": {
            "levels_bps": [int(v) for v in data["budget_alerts"]["levels_bps"]],
        },
        "month_review": {
            "show_days": int(data["month_review"]["show_days"]),
            "debt_add_cents": int(data["month_review"]["debt_add_cents"]),
            "one_change_order": [str(k) for k in data["month_review"]["one_change_order"]],
        },
        "suggest_budget": {str(k): int(v) for k, v in data["suggest_budget"].items()},
        "regular_spending": {
            "intervals": [str(k) for k in data["regular_spending"]["intervals"]],
            "categories": [str(k) for k in data["regular_spending"]["categories"]],
        },
        "streaks": {str(k): int(v) for k, v in data["streaks"].items()},
        "path": {str(k): int(v) for k, v in data["path"].items()},
        "milestones": {
            "streak_weeks": [int(v) for v in data["milestones"]["streak_weeks"]],
            "on_time_payments": [int(v) for v in data["milestones"]["on_time_payments"]],
            "jars_cents": [int(v) for v in data["milestones"]["jars_cents"]],
        },
        "age_of_money": {"window": int(data["age_of_money"]["window"])},
        "your_money": {
            "watch_order": [str(k) for k in data["your_money"]["watch_order"]],
            "watch_max": int(data["your_money"]["watch_max"]),
            "well_max": int(data["your_money"]["well_max"]),
        },
        "paycheck": {str(k): int(v) for k, v in data["paycheck"].items()},
        "orders": {str(k): int(v) for k, v in data["orders"].items()},
    }


def render() -> str:
    return json.dumps(compile_config(), indent=2) + "\n"


if __name__ == "__main__":
    text = render()
    for target in TARGETS:
        target.write_text(text, encoding="utf-8")
        print(f"wrote {target}")
