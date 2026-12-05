/**
 * Your year (owner, December 5, 2026): the year so far, one word first on each card and one thing
 * to do about it. Expected values are worked out by hand below.
 */
import { screen, waitFor, within } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

function row(
  id: string,
  date: string,
  cents: number,
  direction: "in" | "out",
  category: string,
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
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

describe("Your year", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says what was kept, the best month, where it went and one change to try", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // January–October: pay 3,000.00 and rent 1,500.00 each month; dining 200.00 a month but
    // 50.00 in March. In 30,000; out 16,850; kept 13,150 = 4383 bps (44%). March kept the most:
    // 3,000 − 1,550 = 1,450. Rent 15,000 of 16,850 spent = 8902 bps (89%). Dining 1,850 over 10
    // months = 185.00 a month: What if's largest suggestion under it is 100.00 → 1,200.00 a year.
    const rows: Entry[] = [];
    for (let m = 1; m <= 10; m++) {
      const mm = String(m).padStart(2, "0");
      rows.push(row(`pay-${mm}`, `2026-${mm}-01`, 300000, "in", "cat-paycheck"));
      rows.push(row(`rent-${mm}`, `2026-${mm}-02`, 150000, "out", "cat-rent"));
      rows.push(row(`dine-${mm}`, `2026-${mm}-10`, m === 3 ? 5000 : 20000, "out", "cat-dining"));
    }
    await db.entries.bulkAdd(rows);
    installFakeApi({ session: readySession() });
    renderApp("/year-review");

    const kept = await screen.findByRole("region", { name: "Kept this year" });
    await waitFor(() => expect(kept).toHaveTextContent("$13,150.00 kept · 44% of what came in"));
    const best = screen.getByRole("region", { name: "Best month" });
    expect(within(best).getByText("March")).toBeTruthy();
    expect(best).toHaveTextContent("$1,450.00 more in than out");
    expect(within(best).getByRole("link", { name: "Open that month" }).getAttribute("href")).toBe(
      "/money?month=2026-03",
    );
    const where = screen.getByRole("region", { name: "Where it went" });
    expect(where).toHaveTextContent("$15,000.00 this year · 89% of spending");
    expect(within(where).getByRole("link", { name: "Watch Dining next year" })).toBeTruthy();
    const change = screen.getByRole("region", { name: "One change for next year" });
    expect(change).toHaveTextContent("$100.00 less a month on Dining · $1,200.00 a year");
    expect(
      within(change).getByRole("link", { name: "Try it in What if" }).getAttribute("href"),
    ).toBe("/what-if?lever=spend&category=cat-dining&amount=10000");
  });
});
