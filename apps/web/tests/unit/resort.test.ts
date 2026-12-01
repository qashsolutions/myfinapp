import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import {
  KEYWORDS_STAMP,
  RESORTED_WITH,
  resortUnsorted,
} from "../../src/features/entries/resort.ts";

/**
 * Sorting what's still unsorted when the keyword table grows (owner, November 29, 2026): rows
 * that arrived before a merchant was added stayed unsorted for good. Once per table, on this
 * device: the person's rules, then the table; never a row they sorted, never a transfer.
 */
function row(id: string, description: string, over: Partial<Entry> = {}): Entry {
  return {
    id,
    date: "2026-11-10",
    amount_cents: 1250,
    direction: "out",
    merchant: description,
    clean_description: description,
    raw_description: description,
    category_id: null,
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-11-10T00:00:00Z",
    updated_at: "2026-11-10T00:00:00Z",
    ...over,
  };
}

it("sorts unsorted imported and linked rows once per table; never the person's own", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    row("lidl", "LIDL #0217"),
    row("mine", "WEGMANS #93", { category_id: "cat-fun" }),
    row("unknown", "MAMA LIN NOODLES"),
    row("moved", "WEGMANS #93", { is_transfer: true }),
    row("typed", "LIDL #0217", { source: "manual" }),
  ]);
  expect(await resortUnsorted(db)).toEqual(["lidl"]);
  expect((await db.entries.get("lidl"))?.category_id).toBe("cat-groceries");
  expect((await db.entries.get("mine"))?.category_id).toBe("cat-fun");
  expect((await db.entries.get("unknown"))?.category_id).toBeNull();
  expect((await db.entries.get("moved"))?.category_id).toBeNull();
  expect((await db.entries.get("typed"))?.category_id).toBeNull(); // typed by hand: theirs
  expect((await db.settings.get(RESORTED_WITH))?.value).toBe(KEYWORDS_STAMP);
  // Once per table: a row the person clears again stays cleared.
  await db.entries.update("lidl", { category_id: null });
  expect(await resortUnsorted(db)).toEqual([]);
  // A new table sorts again.
  await db.settings.put({ key: RESORTED_WITH, value: "older", updated_at: "x" });
  expect(await resortUnsorted(db)).toEqual(["lidl"]);
});

/**
 * Found linking a real bank in production (November 30, 2026): Zelle to a person was asked about
 * as "moved to savings?", payments to cards that aren't linked sat unsorted, a card's credit
 * balance refund wasn't paired with the deposit it became, and money to a brokerage counted as
 * spending. A new table fixes rows already here too, once, never what the person decided.
 */
describe("a new table also settles likely transfers already on this device", () => {
  async function seeded() {
    const db = openDb("u1");
    await seedDefaults(db);
    const at = "2026-10-01T00:00:00Z";
    await db.accounts.bulkAdd([
      {
        id: "acct-chk",
        label: "Checking",
        type: "checking",
        last4: "1111",
        institution: null,
        currency: "USD",
        created_at: at,
      },
      {
        id: "acct-card",
        label: "Card",
        type: "credit_card",
        last4: "2222",
        institution: null,
        currency: "USD",
        created_at: at,
      },
    ]);
    return db;
  }

  it("Zelle to a person is no longer a likely transfer", async () => {
    const db = await seeded();
    await db.entries.add(
      row("zelle", "Zelle payment to Sam ••4321", { account_id: "acct-chk", transfer_hint: true }),
    );
    await resortUnsorted(db);
    const z = await db.entries.get("zelle");
    expect(z?.transfer_hint).toBeUndefined();
    expect(z?.is_transfer).toBe(false);
  });

  it("a payment to a card that isn't linked is Debt payoff, not a savings question", async () => {
    const db = await seeded();
    await db.entries.bulkAdd([
      row("citi", "CITI AUTOPAY PAYMENT ••1234 WEB ID: EXAMPLECO", {
        account_id: "acct-chk",
        transfer_hint: true,
        amount_cents: 35000,
      }),
      row("store", "Example Store Card", { account_id: "acct-chk", amount_cents: 24040 }),
    ]);
    await resortUnsorted(db);
    const citi = await db.entries.get("citi");
    expect(citi?.category_id).toBe("cat-debt-payoff");
    expect(citi?.transfer_hint).toBeUndefined();
    expect((await db.entries.get("store"))?.category_id).toBe("cat-debt-payoff");
  });

  it("a card's credit balance refund pairs with the deposit it became", async () => {
    const db = await seeded();
    await db.entries.bulkAdd([
      row("refund", "CREDIT BALANCE REFUND", {
        account_id: "acct-card",
        date: "2026-10-04",
        amount_cents: 250000,
      }),
      row("deposit", "EXAMPLE BANK PAYMENT PPD ID: ••1234", {
        account_id: "acct-chk",
        date: "2026-10-06",
        direction: "in",
        amount_cents: 250000,
      }),
    ]);
    await resortUnsorted(db);
    const refund = await db.entries.get("refund");
    const deposit = await db.entries.get("deposit");
    expect(refund?.is_transfer).toBe(true);
    expect(deposit?.is_transfer).toBe(true);
    expect(refund?.transfer_pair_id).toBe("deposit");
    expect(deposit?.transfer_pair_id).toBe("refund");
  });

  it("a card payment the bank cut short pairs with checking's side, never income", async () => {
    // "AUTOMATIC PAYMENT - THANK" (November 30, 2026): offered as income every 3 months.
    const db = await seeded();
    await db.entries.bulkAdd([
      row("thank", "AUTOMATIC PAYMENT - THANK", {
        account_id: "acct-card",
        direction: "in",
        date: "2026-10-10",
        amount_cents: 15000,
      }),
      row("autopay", "EXAMPLE CREDIT CRD AUTOPAY PPD ID: ••4321", {
        account_id: "acct-chk",
        date: "2026-10-13",
        amount_cents: 15000,
      }),
      row("alone", "AUTOMATIC PAYMENT - THANK", {
        account_id: "acct-card",
        direction: "in",
        date: "2026-07-10",
        amount_cents: 15000,
      }),
    ]);
    await resortUnsorted(db);
    expect(await db.entries.get("thank")).toMatchObject({
      is_transfer: true,
      transfer_pair_id: "autopay",
    });
    expect(await db.entries.get("autopay")).toMatchObject({ is_transfer: true });
    // No other side recorded: still a transfer, never income
    expect((await db.entries.get("alone"))?.is_transfer).toBe(true);
  });

  it("money to a brokerage is Investing: saved, not spent", async () => {
    const db = await seeded();
    await db.entries.add(row("fid", "Fidelity", { account_id: "acct-chk", amount_cents: 30000 }));
    await resortUnsorted(db);
    const fid = await db.entries.get("fid");
    expect(fid?.transfer_hint).toBeUndefined();
    expect(fid?.category_id).toBe("cat-investing");
  });

  it("a brokerage row asked about under the old table becomes Investing", async () => {
    const db = await seeded();
    await db.entries.add(
      row("fid", "Fidelity", { account_id: "acct-chk", amount_cents: 30000, transfer_hint: true }),
    );
    await resortUnsorted(db);
    const fid = await db.entries.get("fid");
    expect(fid?.transfer_hint).toBeUndefined();
    expect(fid?.category_id).toBe("cat-investing");
  });

  it("never touches a row the person decided", async () => {
    const db = await seeded();
    await db.entries.bulkAdd([
      row("kept", "Zelle payment to Sam ••4321", {
        account_id: "acct-chk",
        transfer_hint: true,
        category_id: "cat-fun",
      }),
      row("marked", "Fidelity", { account_id: "acct-chk", is_transfer: true }),
    ]);
    await resortUnsorted(db);
    expect((await db.entries.get("kept"))?.category_id).toBe("cat-fun");
    expect((await db.entries.get("kept"))?.transfer_hint).toBe(true);
    expect((await db.entries.get("marked"))?.transfer_hint).toBeUndefined();
  });
});
