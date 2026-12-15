import { screen } from "@testing-library/react";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const calls = vi.hoisted(() => ({ n: 0 }));
vi.mock("../../src/features/review/unsorted.ts", async (real) => {
  const mod = await real<typeof import("../../src/features/review/unsorted.ts")>();
  return {
    ...mod,
    unsortedOf: (...args: Parameters<typeof mod.unsortedOf>) => {
      calls.n += 1;
      return mod.unsortedOf(...args);
    },
  };
});

/**
 * An effect keyed on an object made fresh on every render ran on every render and set state each
 * time, so Watch out recomputed for ever and Where it went froze Chrome (December 15, 2026).
 */
describe("Watch out settles", () => {
  it("reads the month's unsorted share a few times, not on every render", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add({
      id: "e1",
      date: new Date().toISOString().slice(0, 10),
      amount_cents: 5000,
      direction: "out",
      merchant: "Shop",
      clean_description: "SHOP",
      raw_description: null,
      category_id: null,
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/your-money");
    await screen.findByRole("group", { name: "Watch out" }, { timeout: 5000 });
    const settled = calls.n;
    await new Promise((r) => setTimeout(r, 1000));
    expect(calls.n - settled).toBeLessThan(3);
  });
});
