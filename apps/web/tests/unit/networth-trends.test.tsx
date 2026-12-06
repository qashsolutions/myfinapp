/**
 * Account rows in Net worth (owner, December 5, 2026, after Monarch's accounts): each account's
 * last two months as a line (the same networth.history rebuild), its change over 4 weeks, and
 * when it last heard anything. Values worked out by hand.
 */
import { screen, waitFor } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { trendDates } from "../../src/features/networth/accountTrends.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

function row(id: string, date: string, cents: number, direction: "in" | "out"): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: direction === "in" ? "cat-paycheck" : "cat-groceries",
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

describe("Net worth account rows", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("steps back a week at a time for nine points", () => {
    expect(trendDates("2026-10-28")).toEqual([
      "2026-09-02",
      "2026-09-09",
      "2026-09-16",
      "2026-09-23",
      "2026-09-30",
      "2026-10-07",
      "2026-10-14",
      "2026-10-21",
      "2026-10-28",
    ]);
  });

  it("shows the line, the 4-week change and the day it last updated", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // 1,000.00 on Sep 1; +500 on Oct 10; −200 on Oct 25. Sep 30: 1,000; Oct 28: 1,300 → +300.
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-09-01",
      balance_cents: 100000,
      source: "user",
      created_at: "2026-09-01T00:00:00Z",
    });
    await db.entries.bulkAdd([
      row("pay", "2026-10-10", 50000, "in"),
      row("shop", "2026-10-25", 20000, "out"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/net-worth");
    await waitFor(() => expect(screen.getByText(/▲ \$300\.00 in 4 weeks/)).toBeTruthy());
    expect(screen.getByRole("img", { name: /, the last two months$/ })).toBeTruthy();
    expect(screen.getByText(/Updated .*Oct 25/)).toBeTruthy();
  });
});
