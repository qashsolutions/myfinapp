# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Qash: a privacy-first personal-finance PWA (internal names `finapp`, `@stackd/*`, `stackd_rules`, `STACKD_*`). Live at `app.qash.solutions` (site `qash.solutions`), sales open, Plaid linking live on Connected. Company: Qash Solutions Inc.

More detail lives elsewhere; read it when the task touches it:
- `docs/spec.md`: the source of truth for features, formulas and the build plan. The spec wins over mockups.
- `docs/invariants.md`: the rules that must always hold, each with its tests, and how a fix is done.
- `docs/history/claude-md-2026-12-15.md`: the full previous guide, with every dated owner decision, chunk and path. Search it with `git grep` before asking "was this decided?".
- `docs/decisions/` (ADRs), `docs/security/` (keep true to what is built), `docs/ops/aws-hosting.md`.
- Path-scoped rules in `.claude/rules/` load with the files they cover: `web.md` (apps/web, packages/ui), `rules-engine.md` (services/rules, packages/rules), `api.md` (services/api).

## Hard constraints (a PR that breaks one must fail CI)

1. **Deterministic.** Same inputs + same `RULES_VERSION` → same output. No randomness, no clock in rules; every rule takes `as_of`.
2. **No AI in the code.** No LLM or ML calls, no learned or statistical models (`tools/check_ai_denylist.py`). One exception: on-device Tesseract OCR for receipt photos, only when tapped, reviewed before use.
3. **Read-only linking, Connected plan only.** Plaid; never bank passwords, never money movement.
4. **PWA first**, offline for viewing and logging; Capacitor shells wrap the same build.
5. **Store-ready:** in-app deletion in two taps, public deletion page, full export, privacy and terms links.
6. **Plain language.** Education, never financial advice; never suggest a goal or a priority order for the person.
7. **Local-first.** Statements, receipts and transactions live only in IndexedDB on the device. The server holds account, passkeys, plan, group % progress, a minimal alert schedule and ciphertext backups. Outbound hosts only from `tools/network_allowlist.txt`.

## The owner's money model (December 15, 2026)

Every number follows one top-down hierarchy, and every child adds up exactly to its parent, to the cent (invariant 147):

1. **Period:** a pay period (e.g. Dec 1–15), a month (its whole pay periods), or a roll-up of months up to all history.
2. **Income for the period:** the pay that actually counts in it. Money can be moved to the period it pays for (`Entry.count_on`, "Counts for" in the editor; paid Nov 28 for Dec 1–15). Expected pay is only for planning and projections.
3. **Your four**, as shares of that income, against the person's own targets (`settings` `four.targets`, editable under Adjust):
   - **Fixed / Needs:** at most 60%. Under 50% green, 50–60% amber, over 60% red.
   - **Rainy-day savings:** 10%.
   - **Investing:** 15%.
   - **Guilt-free:** what's left; red only below $0.
   - Savings and Investing are amber below target and green at or above.
   - A month over the cap names the entries that pushed it over.
4. **Categories** inside each part.
5. **Single transactions.** Each belongs to exactly one period and one category.

The one calculation is `features/four/periodView.ts` (`buildPeriodView`, `reconcile`); every screen and chart reads it, never a calculation of its own.

Money rules that are easy to get wrong:
- **Transfers** between own accounts are never spending or income.
- **Card spending counts once.** A purchase counts on the card; paying the card from checking is a transfer (invariants 105, 143, 146). A payment to a card Qash doesn't hold is Debt payoff, and so is one dated before the card's first row. What a held card owed before its first row counts as Paying off cards (Fixed), only the part of a payment above new spending, until $0 (invariant 148).
- **Refunds** net against their category, never income. Uncategorized money in that isn't pay is asked about.
- **Investing above usual is a plus**, never "spend less".
- **Kept** = In − Spent; Spent = Out − Saved.
- **Only a whole month is history** (invariant 51).
- **Regular spending is not a bill** (invariant 52).

## Screens, charts and words (owner, December 15, 2026)

- **One screen, one idea.** Period → Buckets → Categories → Transactions; tap down, a clear back button up.
- **Views:** this pay period, this month, the next 2/3/4 months (projection), all history. The same layout for every view.
- **Charts:** every table has a switch to Sankey, pie or bar, reading the same numbers as the table.
  - Sankey: Income → Buckets → Categories (→ Jars).
  - Pie: the bucket split for the period.
  - Bar: each bucket over time, plan vs actual.
- **Jars (target, not built yet):** today jars are Goals outside the four. The target is that the person names a jar, sets a goal and picks which bucket feeds it, and unused fun money can roll into it.
- **Words, grade 5:**
  - One word first, then one short line of 7–8 words, then the picture.
  - Headlines carry a number: "You have $420 left for fun." "Bills used 56% of your pay." "Your Visa is paid off!"
  - No jargon: say "money in", "money out", "left over", never "allocation" or "variance".
  - At most 3 sentences of 8 words per block (`tests/unit/plain-words.test.ts`).
- **Colour is never the only signal.** Pair it with a word or icon (Good / Close to limit / Over).
- **Suggest, then take their own value**, in every picker. **Never a dead button:** a finishing button stays tappable and says what's missing.
- **Phone first and responsive on every device;** use the whole width on a computer.

## How to work

- **Fixing a defect** (`docs/invariants.md` "Working to these rules"):
  1. Name the invariant it broke.
  2. Write a failing test first and see it fail on the old code.
  3. Check every sibling path.
  4. Add an invariant for a new kind of defect.
- **Check before building.** Search the concept and its synonyms (`git grep`, `rg`) before calling a feature missing. One rule lives in one place: no parallel old path. Delete what a feature replaces in the same PR.
- **Changing a published promise** (terms, privacy, pricing) stops for the owner. So does a new threshold: never invent one.
- **Branches:** work on a branch, never on `main`. Commit titles start with the chunk id (e.g. `G.27 …`) and state the "done when" and how it was verified.
- **Pushing:** push as `qashsolutions` (check `gh api user --jq .login` first; another account is logged in on this Mac). The commit email is `214873019+qashsolutions@users.noreply.github.com`.
- **Staging:** never `git add -A` or `git add .`; stage explicit paths and check the PR's file count. No force push.
- **Public repo:** no personal names, emails or real bank data (amounts, masked ids, merchants) in code, tests, docs, commits or PRs. Docs name the role "the Director of Qash Solutions Inc." and role addresses only.
- **Secrets:** never read or print them (`.env`, `ops-private/`, Lightsail container env). A hook blocks `grep -r`; use `git grep` or `rg`.
- **Merging and deploys:** merge your own PR once every required check is green; never with a failing or pending check. A deploy follows every green push to `main` (`deploy.yml`); confirm it by reading `https://app.qash.solutions/version.json`.
- **Words to avoid:** never write "counsel" (say "a one-time legal review before launch"), "coming soon" for linking, or "never leaves your device" for every plan. Data lives on "this device".
- **Scope:** a new idea goes to the spec's parking lot unless the owner says build it.

## Where things live

| Path | What |
|---|---|
| `apps/web/` | The PWA: React 19, Vite, Dexie (`src/data/db.ts`), one folder per feature in `src/features/`, money math through `src/engine/bridge.ts` (a Web Worker running `@stackd/rules`) |
| `packages/rules/` | `@stackd/rules`, the TypeScript port of the rules that runs on the device |
| `services/rules/` | `stackd_rules`, the Python source of truth for every formula, with golden tests; `config/*.yaml` hold thresholds, keywords and messages (`moments.yaml`) |
| `services/api/` | FastAPI + SQLAlchemy + Alembic: auth (email code + passkeys), billing (Stripe), Plaid linking, groups, splits, backups, alerts |
| `packages/ui/`, `packages/tokens/` | Shared components (`sk-` classes) and design tokens (`--c-*` colours, `--fs-*` sizes) |
| `packages/api-client/` | Generated OpenAPI types (`pnpm api:schema`) |
| `apps/site/` | The Astro website; `apps/mobile/` Capacitor shells; `apps/extension/` Qash Orders |
| `tools/` | CI guards: AI denylist, network allowlist, contrast |

## Commands

```bash
pnpm install
pnpm lint                     # biome ci; judge by exit code: pnpm exec biome ci . --diagnostic-level=error >/dev/null && echo OK
pnpm typecheck / pnpm test / pnpm build
pnpm deadcode                 # knip; CI fails on any finding. Keep on purpose with /** @public */
pnpm guards                   # AI denylist, network allowlist, contrast
pnpm dev                      # PWA dev server at :5173 (proxies /api to :8000)
pnpm -C apps/web test -- <name>            # one web test file
pnpm -C apps/web e2e                       # Playwright journeys (needs local Postgres + MinIO and services/api settings)
pnpm -C packages/rules test -- -t "<rule>" # one rule's golden cases in the TS port
pnpm api:schema               # after an API change: OpenAPI → packages/api-client types

cd services/rules && uv run pytest         # golden cases + meta checks; uv run python scripts/build_*.py after editing config/*.yaml
cd services/api && uv sync && uv run pytest
cd services/api && uv run uvicorn app.main:app --reload --port 8000
```

- **Toolchain:** Node 24, pnpm 11 (approve install scripts with `pnpm approve-builds <pkg>`, never `--all`), uv, TypeScript 7. System Python is 3.9: always `uv run`.
- **Local services:** no Docker on this Mac; Homebrew `postgresql@16` and `minio` stand in.
- **Mobile:** no Xcode or Android Studio.

## CI (GitHub Actions; the repository is public, so runners are free)

- **Required checks:** `every CI check passed`, `every security check passed`, `guards`. A branch must be up to date with `main` (`gh pr update-branch`).
- **Before pushing:** run the local checks (lint, typecheck, the affected tests, guards).
- **Bundle small related changes** into one PR.
- **On a failure:** re-run only the failed job (`gh run rerun <id> --failed`).
- **The `e2e` job** runs Playwright on every PR that touches web or Python.
- **When Actions refuses to start jobs** over billing, stop: nothing merges or deploys until the owner fixes it.
