---
paths:
  - "apps/web/**"
  - "packages/ui/**"
  - "packages/tokens/**"
---

# Web app rules (apps/web, packages/ui)

Full history: `docs/history/claude-md-2026-12-15.md` "Web app conventions".

- **Every number from the engine.** Amounts through `engine/bridge.parseAmount`, never `Number()`; dates through the `dates.*` wrappers and `@stackd/rules/dates` (`utcMs`), never `Date.UTC`; sort with `lib/order.ts` (`compareText`, `byLabel`), never `localeCompare`. A new rule gets a wrapper in `bridge.ts`; stored results go in `computed_results` with `engine.rulesVersion`.
- **Money data never leaves the device.** `data/db.ts` holds it; `data/api.ts` carries only account, plan, group % and the alert schedule. A new device table is a new Dexie version with its fields typed beside it; a synced table joins `SYNCED_TABLES`; every delete calls `recordDeletion`. A new server-talking flow joins `tests/unit/leak-sweep.test.tsx`.
- **Spans read by the counting day.** Anything that sums a period reads `countedBetween` (it honours `Entry.count_on` / `count_month`), never `entriesBetween`. Effects never depend on an object made fresh each render (invariant 144).
- **Design system.** Text sizes only the seven `--fs-*` tokens, colours only `--c-*` (`tests/unit/design-system.test.ts`); nothing branches on the look. Build from `@stackd/ui`. Charts draw one SVG unit per pixel (`lib/useBoxWidth.ts`).
- **Every card leads with one word** (`<Word>` from `app/layout/Word.tsx`), then one line, then the picture. Copy for moments, pushes and nudges lives in `services/rules/stackd_rules/config/moments.yaml`, never in a component.
- **Every screen** starts with `<ScreenHeader title=… />`, passes axe (add the route to `tests/unit/a11y.test.tsx`), and gets a search entry or a `NOT_SEARCHABLE` reason (`features/search/searchIndex.ts`; `tests/unit/search.test.tsx`). Cards that act as links or live regions are `div`s with a role, never `section` / `aside`.
- **Layout.** Phone first. `TabBar` below 900px, `SideRail` from 900px; `.two-pane` from 900px stacks below it. One tree, never a desktop fork. Simple layout is CSS only. Tests set the width with `setViewportWidth(px)`.
- **Never a dead button.** Tests click it and expect the `role="alert"` message, never `toBeDisabled()` for a missing field.
- **API calls** only through `data/api.ts`, failures read with `failureOf()` and shown with `failureText`. Add the endpoint on the server, then `pnpm api:schema`, then use it. Sensitive actions call `await useStepUp().confirm(…)` first; never call WebAuthn directly.
- **Plan limits come from the server** (`useEntitlements()`, `useGoalCaps()`, `PlanLimit`), never a number in a component. A downgrade never deletes or hides.
- **Platform.** Only `lib/platform.ts` looks at Capacitor; native-only code lives in `src/native/*`. The service worker and install prompt exist only in a production build.
- **Tests:** Vitest + jsdom + Testing Library; render with `tests/render.tsx`, fake the server with `tests/fakeApi.ts` (`installFakeApi({ session: readySession() })`); the `u1` database is wiped before each test. Pin the clock with `vi.useFakeTimers({ toFake: ["Date"] })`.
