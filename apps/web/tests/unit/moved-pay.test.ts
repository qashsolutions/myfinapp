import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { myMonthSummary } from "../../src/features/household/householdSync.ts";

/**
 * Pay that lands Nov 28 and that the person moved to Dec 1 counts in December everywhere, never
 * in neither month (M5, December 15, 2026: readers that fetched by the real date lost it).
 */
const pay: Entry = {
  id: "pay-1",
  date: "2026-11-28",
  count_on: "2026-12-01",
  amount_cents: 200000,
  direction: "in",
  merchant: "Acme Payroll",
  clean_description: "ACME PAYROLL",
  raw_description: null,
  category_id: "cat-paycheck",
  account_id: "acct-cash",
  source: "manual",
  receipt_id: null,
  import_id: null,
  is_transfer: false,
  transfer_pair_id: null,
  split_parent_id: null,
  is_recurring: false,
  created_at: "2026-11-28T00:00:00Z",
  updated_at: "2026-11-28T00:00:00Z",
};

describe("moved pay counts where the person put it", () => {
  it("December's totals have it and November's don't", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add(pay);
    expect((await myMonthSummary(db, "u1", "2026-12-15")).in_cents).toBe(200000);
    expect((await myMonthSummary(db, "u1", "2026-11-30")).in_cents).toBe(0);
  });
});
