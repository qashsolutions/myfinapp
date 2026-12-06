/**
 * Age of money (owner, December 5, 2026, after YNAB): how long money waited before it was spent,
 * from insights.age_of_money. Values worked out by hand.
 */
import { screen, waitFor } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

function row(
  id: string,
  date: string,
  cents: number,
  direction: "in" | "out",
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: direction === "in" ? "cat-paycheck" : "cat-rent",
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
    ...extra,
  } as Entry;
}

describe("Age of money", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says how many days money waited, leaving transfers out", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // Pay 3,000 on Oct 1; 1,500 out on Oct 11 (10 days) and 500 on Oct 21 (20 days):
    // (150000 × 10 + 50000 × 20) ÷ 200000 = 12.5 → 12 (half to even). A transfer out is left out.
    // Nothing before Sep 28, so no reading 30 days ago: Building.
    await db.entries.bulkAdd([
      row("pay", "2026-10-01", 300000, "in"),
      row("rent", "2026-10-11", 150000, "out"),
      row("food", "2026-10-21", 50000, "out"),
      row("move", "2026-10-25", 90000, "out", { is_transfer: true }),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/insights");
    const card = await screen.findByRole("link", { name: "Age of money" });
    await waitFor(() => expect(card).toHaveTextContent("Your money is 12 days old"));
    expect(card).toHaveTextContent("Building");
    expect(screen.getByRole("link", { name: /Grow it/ }).getAttribute("href")).toBe(
      "/what-if?lever=payday",
    );
  });
});
