---
paths:
  - "services/rules/**"
  - "packages/rules/**"
---

# Rules engine (services/rules is the source of truth; packages/rules is the TypeScript port)

Full history: `docs/history/claude-md-2026-12-15.md` "Rules conventions".

- **Integer cents** (`*_cents`), percentages in basis points (`*_bps`, 10000 = 100%). All rounding through `money.round_div` (half-even). Display formatting is the web app's job.
- **Dates** are ISO `YYYY-MM-DD` at the boundary, no times or zones; the caller passes the person's local date as `as_of`. Python uses `isoformat()`, never `strftime`.
- **Pure functions:** no I/O, no clock, no third-party runtime dependencies. Bad input raises `RuleError(code)` with a stable snake_case code.
- **Registry contract:** `RULES["<module>.<rule>"](**input) -> output`, the same keys in `stackd_rules/registry.py` and `packages/rules/src/registry.ts`; CI fails on any divergence.
- **Adding or changing a rule, in one PR, in this order:**
  1. The formula in `docs/spec.md`.
  2. Golden cases with hand-derived expected values (`tests/golden/<rule>/<case>.input.json` + `.expected.json`; never generated from the code under test).
  3. Python.
  4. TypeScript.
  5. A `RULES_VERSION` bump in all three places (`stackd_rules/__init__.py`, `pyproject.toml`, `packages/rules/src/version.ts`) if any output changed.
- **Both engines behave the same** (invariant 10): text compares by code point (`text.ts` `compareText`, never `localeCompare`); whitespace is the one `SPACE_CLASS`; calendar days through `dates.ts` `utcMs`; money in the port never touches floats (BigInt `roundDiv`, `money.mul`); integers past 2^53 − 1 answer `too_large`.
- **Thresholds and ordering live in versioned config** (`config/insights.yaml`, `next_move.yaml`, `keywords.yaml`, `moments.yaml`, `helped.yaml`); edit the YAML, then run its `scripts/build_*.py`, which writes the JSON here and in `packages/rules/src/`. A new threshold needs the owner's sign-off.
