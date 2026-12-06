/**
 * A screen's background save never leaves an unhandled rejection when the database closes under
 * it (November 29, 2026). CI failed now and then with "DatabaseClosedError: Database has been
 * closed" after every test passed, always after First look's tests: Budget's summary was saved
 * in a `.then` with no catch, and the next test's setup (or, in the app, signing out or deleting
 * the account) closed the database while the save was out. Every effect that writes to or reads
 * from the database in the background now ends in `ignoreClosed`, like the backup sync.
 *
 * Each case holds the engine's answer, closes the database while the screen is still showing,
 * then lets the answer through, so the save meets the closed database on purpose.
 */

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { closeDb, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";

const held: { db: StackdDb | null } = { db: null };
vi.mock("../../src/data/DbProvider.tsx", () => ({
  useDb: () => ({ db: held.db }),
  DbProvider: ({ children }: { children: ReactNode }) => children,
}));

/** The engine calls these screens save after: each waits for `release`. */
const gate = { asked: 0, release: () => {}, open: Promise.resolve() };
function closeGate() {
  gate.asked = 0;
  gate.open = new Promise<void>((r) => {
    gate.release = r;
  });
}
vi.mock("../../src/engine/bridge.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/engine/bridge.ts")>();
  const held =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      gate.asked += 1;
      const out = await fn(...a);
      await gate.open;
      return out;
    };
  return {
    ...real,
    budgetSummary: held(real.budgetSummary),
    netWorthSummary: held(real.netWorthSummary),
  };
});

const { useBudget } = await import("../../src/features/budget/useBudget.ts");
const { useNetWorth } = await import("../../src/features/networth/useNetWorth.ts");

async function ticks(n: number) {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
}

/** Wait for the engine to be asked, close the database (sign-out), answer, collect escapes. */
async function closeWhileSaving(): Promise<unknown[]> {
  const escaped: unknown[] = [];
  const onRejection = (reason: unknown) => escaped.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    // Up to 5 seconds, not a count of turns: on a busy CI runner Net worth's reads took more
    // than 200 turns to reach the engine and the test failed with nothing wrong (December 6, 2026).
    const until = Date.now() + 5000;
    while (gate.asked === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
    expect(gate.asked).toBeGreaterThan(0);
    closeDb("u1");
    gate.release();
    await ticks(40);
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  return escaped;
}

beforeEach(async () => {
  closeGate();
  const db = openDb("u1");
  await seedDefaults(db);
  held.db = db;
});

describe("a background save when the database closes", () => {
  it("Budget's summary", async () => {
    await held.db?.budgets.put({
      id: "b1",
      month: "2026-11",
      method: "50_30_20",
      take_home_cents: 400000,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    });
    const view = renderHook(() => useBudget("2026-11-15", false));
    expect(await closeWhileSaving()).toEqual([]);
    view.unmount();
  });

  it("Net worth's total and snapshot", async () => {
    const view = renderHook(() => useNetWorth("2026-11-15"));
    expect(await closeWhileSaving()).toEqual([]);
    view.unmount();
  });
});
