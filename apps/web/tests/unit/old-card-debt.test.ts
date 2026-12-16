import { type Category, type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import { periodTotals } from "../../src/engine/bridge.ts";
import { settleOldCardDebt } from "../../src/features/entries/transferRules.ts";
import { buildPeriodView, partOf, reconcile } from "../../src/features/four/periodView.ts";
import { toRuleEntry } from "../../src/features/money/ruleEntries.ts";

/**
 * Old card debt (owner, December 15, 2026; invariant 148): what a card owed before its first row
 * here counts as Paying off cards in Fixed, only for the part of a payment above new spending,
 * until it is $0. Purchases still count once, on the card; the rest of a payment is a transfer.
 */
function row(id: string, date: string, cents: number, over: Partial<Entry> = {}): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: null,
    account_id: "acct-card",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

const categories = new Map<string, Category>(DEFAULT_CATEGORIES.map((c) => [c.id, c]));

async function november(entries: Entry[]) {
  const totals = await periodTotals(
    "2026-11-01",
    "2026-11-30",
    entries.map((e) => toRuleEntry(e, categories)),
  );
  return buildPeriodView({ totals, entries, categories });
}

async function setUp() {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.add({
    id: "acct-card",
    label: "Visa",
    type: "credit_card",
    last4: "1234",
    institution: null,
    currency: "USD",
    created_at: "2026-11-01T00:00:00Z",
  });
  // The bank says it owes $4,000 at the end of Dec 1.
  await db.balance_anchors.add({
    id: "a1",
    account_id: "acct-card",
    as_of: "2026-12-01",
    balance_cents: -400000,
    source: "linked",
    created_at: "2026-12-01T00:00:00Z",
  });
  await db.entries.bulkAdd([
    row("pay", "2026-11-01", 500000, {
      direction: "in",
      account_id: "acct-cash",
      category_id: "cat-paycheck",
    }),
    row("groceries", "2026-11-05", 50000, { category_id: "cat-groceries" }),
    // $1,500 paid in from checking: $500 for new spending, $1,000 off the old $5,000.
    row("card-in", "2026-11-20", 150000, { direction: "in", is_transfer: true }),
    row("checking-out", "2026-11-20", 150000, { account_id: "acct-cash", is_transfer: true }),
  ]);
  return db;
}

describe("old card debt counts as Paying off cards until $0", () => {
  it("counts only the part above new spending, in Fixed, and the period still adds up", async () => {
    const db = await setUp();
    expect(await settleOldCardDebt(db)).toEqual(["card-in"]);
    expect((await db.entries.get("card-in"))?.old_debt_cents).toBe(100000);
    expect(await settleOldCardDebt(db)).toEqual([]); // the same answer twice: nothing changes

    const view = await november(await db.entries.toArray());
    expect(view.outCents).toBe(150000); // groceries $500 + Paying off cards $1,000
    const fixed = partOf(view, "fixed");
    expect(fixed.cents).toBe(150000);
    expect(fixed.categories.find((c) => c.id === "cat-card-payoff")).toMatchObject({
      cents: 100000,
      entryIds: ["card-in"],
    });
    expect(reconcile(view)).toEqual([]);
  });

  it("counts nothing when payments only cover new spending", async () => {
    const db = await setUp();
    await db.entries.update("groceries", { amount_cents: 150000 });
    await db.balance_anchors.update("a1", { balance_cents: -500000 });
    expect(await settleOldCardDebt(db)).toEqual([]);
    const view = await november(await db.entries.toArray());
    expect(view.outCents).toBe(150000); // the groceries alone; the payment is a transfer
  });

  it("follows the person: a payment they say isn't one stops counting", async () => {
    const db = await setUp();
    await settleOldCardDebt(db);
    await db.entries.update("card-in", { is_transfer: false, category_id: "cat-groceries" });
    expect(await settleOldCardDebt(db)).toEqual(["card-in"]);
    expect((await db.entries.get("card-in"))?.old_debt_cents).toBeUndefined();
  });

  it("is hidden from pickers but named in totals", () => {
    expect(categories.get("cat-card-payoff")).toMatchObject({
      name: "Paying off cards",
      bucket: "need",
      hidden: true,
    });
  });
});

describe("Paying off cards opens to its payments", () => {
  it("a category search finds the payment the totals counted there", async () => {
    const { entryMatches } = await import("../../src/features/search/dataSearch.ts");
    const pay = row("card-in", "2026-11-20", 150000, {
      direction: "in",
      is_transfer: true,
      old_debt_cents: 100000,
    });
    const spec = { words: [], cents: null, category: "cat-card-payoff" };
    expect(entryMatches(pay, spec)).toBe(true);
    expect(entryMatches({ ...pay, old_debt_cents: undefined }, spec)).toBe(false);
  });
});
