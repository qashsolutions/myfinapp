import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { settleCardPayoffs } from "../../src/features/entries/transferRules.ts";

/**
 * A payment to a card that wasn't linked counts as Debt payoff: its purchases aren't here. Once
 * the card is linked and its purchases arrive, a payment in the months the card now covers is a
 * transfer, so the money counts once (M8, December 15, 2026). Payments before the card's first
 * row still pay for spending Qash never saw, so they stay Debt payoff.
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
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    ...over,
  };
}

const payment = (id: string, date: string, over: Partial<Entry> = {}) =>
  row(id, date, 80000, {
    merchant: "Card payment",
    clean_description: "CREDIT CARD 1234 PAYMENT",
    category_id: "cat-debt-payoff",
    ...over,
  });

describe("payments to a card linked later count once", () => {
  it("covered months become transfers; earlier ones, the person's own calls and their undo stand", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      payment("pay-sep", "2026-09-15"),
      payment("pay-oct", "2026-10-15"),
      payment("pay-ticked", "2026-10-20", { reviewed_at: "2026-10-21T00:00:00Z" }),
      payment("pay-other-card", "2026-10-22", { clean_description: "CREDIT CARD 9999 PAYMENT" }),
    ]);
    expect(await settleCardPayoffs(db)).toEqual([]); // no card linked yet

    await db.accounts.add({
      id: "acct-card",
      label: "Visa",
      type: "credit_card",
      last4: "1234",
      institution: null,
      currency: "USD",
      created_at: "2026-11-01T00:00:00Z",
    });
    await db.entries.add(
      row("groceries", "2026-10-03", 80000, {
        account_id: "acct-card",
        category_id: "cat-groceries",
      }),
    );
    expect(await settleCardPayoffs(db)).toEqual(["pay-oct"]);
    expect(await db.entries.get("pay-oct")).toMatchObject({ is_transfer: true, category_id: null });
    expect(await db.entries.get("pay-sep")).toMatchObject({
      is_transfer: false,
      category_id: "cat-debt-payoff",
    });
    expect((await db.entries.get("pay-ticked"))?.is_transfer).toBe(false);
    expect((await db.entries.get("pay-other-card"))?.is_transfer).toBe(false);

    // The person undoes it: it stays undone.
    await db.entries.update("pay-oct", { is_transfer: false, category_id: "cat-debt-payoff" });
    expect(await settleCardPayoffs(db)).toEqual([]);
    expect((await db.entries.get("pay-oct"))?.is_transfer).toBe(false);
  });
});
