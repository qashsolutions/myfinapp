import type { Account, Entry } from "../../src/data/db.ts";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { monthTotals } from "../../src/engine/bridge.ts";
import { settleCardIn } from "../../src/features/entries/transferRules.ts";
import { applyCheck, loadCheckRows } from "../../src/features/money/check.ts";
import { toRuleEntry } from "../../src/features/money/ruleEntries.ts";

const card: Account = {
  id: "card",
  label: "Marriott Bonvoy",
  type: "credit_card",
  last4: "5485",
  institution: null,
  currency: "USD",
  created_at: "2026-10-01T00:00:00Z",
};

function row(
  id: string,
  date: string,
  cents: number,
  direction: "in" | "out",
  text: string,
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: text,
    clean_description: text,
    raw_description: text,
    category_id: null,
    account_id: "card",
    source: "import",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
    ...extra,
  };
}

/** Money in on a card is paying off debt, never income or saving (invariant 143). */
describe("money in on a credit card (December 15, 2026)", () => {
  it("is a payment by its words, a refund from a store the card paid, else a payment we ask about", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.add(card);
    await db.entries.bulkAdd([
      row("buy", "2026-11-20", 8000, "out", "TARGET STORE", { category_id: "cat-shopping" }),
      row("pay", "2026-12-10", 34200, "in", "AUTOMATIC PAYMENT - THANK YOU"),
      row("back", "2026-12-11", 2500, "in", "TARGET STORE"),
      row("odd", "2026-12-12", 10000, "in", "MOBILE PYMT 8841", { category_id: "cat-paycheck" }),
      row("mine", "2026-12-13", 500, "in", "CASH BACK", {
        reviewed_at: "2026-12-13T00:00:00Z",
        category_id: "cat-other-income",
      }),
      row("chk", "2026-12-12", 400000, "in", "ACME PAYROLL", {
        account_id: "acct-cash",
        category_id: "cat-paycheck",
      }),
    ]);
    await settleCardIn(db);
    const get = async (id: string) => (await db.entries.get(id)) as Entry;
    expect(await get("pay")).toMatchObject({
      card_in: "payment",
      is_transfer: true,
      category_id: null,
    });
    expect(await get("back")).toMatchObject({
      card_in: "refund",
      is_transfer: false,
      category_id: "cat-shopping",
    });
    // Even with an income category from the table: never income.
    expect(await get("odd")).toMatchObject({
      card_in: "ask",
      is_transfer: true,
      category_id: null,
    });
    // What the person ticked or sorted stands; a checking account is never touched.
    expect((await get("mine")).card_in).toBeUndefined();
    expect((await get("chk")).card_in).toBeUndefined();

    // In counts the paycheck only; the payment and the asked row are out of it, the refund nets.
    const lookups = new Map((await db.categories.toArray()).map((c) => [c.id, c]));
    const all = (await db.entries.toArray()).filter((e) => e.id !== "mine");
    const t = await monthTotals(
      "2026-12-01",
      all.map((e) => toRuleEntry(e, lookups)),
    );
    expect(t.in_cents).toBe(400000);

    // Asked once in Check: "A refund" makes it money back, never income.
    const rows = await loadCheckRows(db, await db.entries.toArray());
    const ask = rows.find((r) => r.kind === "card_in");
    if (!ask) throw new Error("no card_in row");
    expect(ask.entry.id).toBe("odd");
    expect(ask.choices).toEqual(["paid_card", "refund_back"]);
    await applyCheck(db, ask, "refund_back");
    expect(await get("odd")).toMatchObject({
      card_in: "refund",
      is_transfer: false,
      category_id: "cat-other",
    });
    // Settled once: a later run never changes it back.
    await settleCardIn(db);
    expect((await get("odd")).card_in).toBe("refund");
  });
});
