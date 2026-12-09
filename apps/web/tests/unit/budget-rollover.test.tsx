/**
 * Budget rollover (owner, December 5, 2026): a zero-based line carries what's left of a month
 * into the next (`budget.rollover`); Budget offers it for last month's leftovers, shows the
 * carry on the line, and the words and the Budget alert read plan + carry.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { ROLLOVER_SETTING } from "../../src/features/budget/rollover.ts";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

function dining(id: string, date: string, cents: number): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: "Bistro Nine",
    clean_description: "BISTRO NINE",
    raw_description: null,
    category_id: "cat-dining",
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T10:00:00.000Z`,
    updated_at: `${date}T10:00:00.000Z`,
  } as Entry;
}

async function seed(octoberSpent: number) {
  const db = openDb("u1");
  await seedDefaults(db);
  // September: 300.00 planned, 260.00 spent → 40.00 left. October: 300.00 planned.
  await createBudget(db, "2026-09", "zero_based", 400000, [
    { category_id: "cat-dining", planned_cents: 30000 },
  ]);
  await createBudget(db, "2026-10", "zero_based", 400000, [
    { category_id: "cat-dining", planned_cents: 30000 },
  ]);
  await db.entries.bulkAdd([
    dining("sep", "2026-09-12", 26000),
    dining("oct", "2026-10-05", octoberSpent),
  ]);
  return db;
}

describe("Budget rollover", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers last month's leftover, and once carried the line's plan is plan + carry", async () => {
    const user = userEvent.setup();
    const db = await seed(10000);
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const offer = await screen.findByRole("region", { name: "Carry over what's left" });
    expect(offer).toHaveTextContent("Dining · $40.00 left");
    await user.click(within(offer).getByRole("button", { name: "Carry it" }));
    // Turned on from September, so September's 40.00 joins October: 100.00 of 340.00.
    const lines = await screen.findByRole("region", { name: "Planned by category" });
    await waitFor(() => expect(lines).toHaveTextContent("Plan $300.00 + $40.00 carried"));
    // Spent $100.00, and $240.00 left of 300 + 40 (a table since December 8, 2026).
    const dining = within(lines)
      .getByRole("button", { name: "Move money to or from Dining" })
      .closest("tr") as HTMLElement;
    expect(dining).toHaveTextContent("$100.00$240.00");
    expect(
      within(lines).getByRole("switch", { name: /Carry what's left of Dining/ }),
    ).toBeChecked();
    expect((await db.settings.get(ROLLOVER_SETTING))?.value).toEqual({ "cat-dining": "2026-09" });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Carry over what's left" })).toBeNull(),
    );
  });

  it("the Budget alert reads plan + carry: 320 of 340 is close, not over", {
    timeout: 20000,
  }, async () => {
    const db = await seed(32000);
    await db.settings.put({
      key: ROLLOVER_SETTING,
      value: { "cat-dining": "2026-09" },
      updated_at: "2026-10-01T00:00:00Z",
    });
    const api = installFakeApi({ session: readySession() });
    // The alert schedule syncs from the shell on any screen; a light one keeps this quick.
    renderApp("/me");
    await screen.findByRole("navigation", { name: "Primary" });
    const items = () =>
      (
        api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
          ?.body as { items: Array<Record<string, unknown>> } | undefined
      )?.items.filter((i) => i.type === "budget_pace") ?? [];
    // 32000 × 10000 ≥ 34000 × 9000 (close), but < 34000 × 10000 (not yet the whole plan).
    // The schedule waits for the carry (a month total per month): give it room under load.
    await waitFor(() => expect(items()).toHaveLength(1), { timeout: 10000 });
    expect(String(items()[0]?.dedupe_key)).toMatch(/^budget:2026-10:[a-p]{16}:9000$/);
  });
});
