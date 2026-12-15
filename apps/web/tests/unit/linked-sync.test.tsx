import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Account, type Entry, openDb, type StackdDb } from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import { engine, merchantKey } from "../../src/engine/bridge.ts";
import { billingState } from "../../src/features/billing/billing.ts";
import { renameEntry } from "../../src/features/entries/entryActions.ts";
import {
  alwaysTransfer,
  markCardPaymentsIn,
  markOwnCardPayments,
  readTransferKeys,
  undoAlwaysTransfer,
} from "../../src/features/entries/transferRules.ts";
import {
  attachAccounts,
  linkErrorText,
  unlinkAccounts,
} from "../../src/features/linking/linking.ts";
import {
  applySync,
  cursorKey,
  describeReport,
  LAST_SYNC_KEY,
  type SyncOut,
  type SyncTxn,
  syncConnection,
} from "../../src/features/linking/sync.ts";
import { installFakeApi, privateBilling, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const NOW = new Date("2026-10-12T15:00:00Z");

const CHECKING: Account = {
  id: "acct-chk",
  label: "Checking",
  type: "checking",
  last4: "0000",
  institution: "First Platypus Bank",
  currency: "USD",
  created_at: "2026-09-01T00:00:00Z",
  linked: { connection_id: "bc1", account_id: "acc-chk" },
};
const CARD: Account = {
  ...CHECKING,
  id: "acct-cc",
  label: "Card",
  type: "credit_card",
  last4: "3333",
  linked: { connection_id: "bc1", account_id: "acc-cc" },
};

function txn(over: Partial<SyncTxn> = {}): SyncTxn {
  return {
    transaction_id: "t1",
    account_id: "acc-chk",
    date: "2026-10-10",
    direction: "out",
    amount_cents: 645,
    description: "STARBUCKS STORE 1234567890",
    pending: false,
    pending_transaction_id: null,
    ...over,
  };
}

function page(over: Partial<SyncOut> = {}): SyncOut {
  return {
    added: [],
    modified: [],
    removed: [],
    balances: [],
    next_cursor: "cur-1",
    has_more: false,
    ...over,
  };
}

function uploaded(over: Partial<Entry> = {}): Entry {
  return {
    id: "up-1",
    date: "2026-10-10",
    amount_cents: 645,
    direction: "out",
    merchant: "Coffee",
    clean_description: "COFFEE",
    raw_description: "COFFEE SHOP",
    category_id: "cat-dining",
    account_id: "acct-chk",
    source: "import",
    receipt_id: null,
    import_id: "imp-1",
    fingerprint: "fp-uploaded",
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-10-11T00:00:00Z",
    updated_at: "2026-10-11T00:00:00Z",
    ...over,
  };
}

async function seed(): Promise<StackdDb> {
  const db = openDb("u1");
  await db.categories.bulkPut(DEFAULT_CATEGORIES);
  await db.accounts.bulkPut([CHECKING, CARD]);
  return db;
}

describe("linked sync (chunk 3.3)", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = await seed();
  });

  // Invariant 105 (November 29, 2026; found testing Connected in the browser): paying your own
  // card from checking or savings is moving money, not spending. The card's side often never
  // shows a matching payment, so pairing can't catch it; the card's last four in the words can.
  // Invariant 106 (November 29, 2026; found testing Connected in the browser): Disconnect keeps the
  // accounts and entries; linking the same bank again gives every transaction a new id, and the
  // sync used to add the whole history a second time.
  it("disconnect, then link the same bank again: the history is reused, never added twice", async () => {
    await applySync(db, "bc1", page({ added: [txn({ transaction_id: "old-1" })] }), NOW);
    await unlinkAccounts(db, "bc1");
    await attachAccounts(db, [
      {
        id: "bc2",
        institution_name: "First Platypus Bank",
        accounts: [
          {
            account_id: "acc-chk-2",
            name: "Checking",
            type: "depository",
            subtype: "checking",
            mask: "0000",
          },
        ],
      } as never,
    ]);
    await applySync(
      db,
      "bc2",
      page({ added: [txn({ transaction_id: "new-1", account_id: "acc-chk-2" })] }),
      NOW,
    );
    const rows = await db.entries.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ account_id: "acct-chk", provider_txn_id: "new-1" });
  });

  it("a payment to my own linked card is a transfer, never spending", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ description: "CREDIT CARD 3333 PAYMENT *//", amount_cents: 2500 })] }),
      NOW,
    );
    const row = (await db.entries.toArray())[0] as Entry;
    expect(row).toMatchObject({ is_transfer: true, category_id: null });
    expect(row.transfer_hint).toBeUndefined();
  });

  // Found linking a real bank in production (November 30, 2026).
  it("Zelle to a person is spending, never asked about as savings", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ description: "Zelle payment to Sam ••4321", amount_cents: 5000 })] }),
      NOW,
    );
    const row = (await db.entries.toArray())[0] as Entry;
    expect(row.is_transfer).toBe(false);
    expect(row.transfer_hint).toBeUndefined();
  });

  it("a payment to a card that isn't linked is Debt payoff, not a savings question", async () => {
    await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({ description: "CITI AUTOPAY PAYMENT 1234 WEB ID: EXAMPLECO", amount_cents: 35000 }),
        ],
      }),
      NOW,
    );
    const row = (await db.entries.toArray())[0] as Entry;
    expect(row).toMatchObject({ is_transfer: false, category_id: "cat-debt-payoff" });
    expect(row.transfer_hint).toBeUndefined();
  });

  it("a card's credit balance refund pairs with the deposit it became", async () => {
    await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({
            transaction_id: "r1",
            account_id: "acc-cc",
            date: "2026-10-04",
            description: "CREDIT BALANCE REFUND",
            amount_cents: 250000,
          }),
          txn({
            transaction_id: "d1",
            date: "2026-10-06",
            direction: "in",
            description: "EXAMPLE BANK PAYMENT PPD ID: 1234",
            amount_cents: 250000,
          }),
        ],
      }),
      NOW,
    );
    const rows = await db.entries.toArray();
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.is_transfer).toBe(true);
    expect(rows[0]?.transfer_pair_id).toBe(rows[1]?.id);
  });

  // Invariant 107 (November 29, 2026; found testing Connected in the browser): a payment into a
  // card ("PAYMENT THANK YOU-MOBILE" +$2,835.80) counted as income when the account it was paid
  // from isn't linked. Money into a card whose words say payment is never income.
  it("a payment into my card is a transfer, never income", async () => {
    await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({
            account_id: "acc-cc",
            direction: "in",
            description: "PAYMENT THANK YOU-MOBILE",
            amount_cents: 283580,
          }),
        ],
      }),
      NOW,
    );
    const row = (await db.entries.toArray())[0] as Entry;
    expect(row).toMatchObject({ is_transfer: true, category_id: null });
    expect(row.transfer_hint).toBeUndefined();
  });

  it("a payment into my card still pairs with the checking side when both are linked", async () => {
    await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({ transaction_id: "c1", description: "PAYMENT TO CARD 3333", amount_cents: 5000 }),
          txn({
            transaction_id: "c2",
            account_id: "acc-cc",
            direction: "in",
            description: "PAYMENT THANK YOU",
            amount_cents: 5000,
          }),
        ],
      }),
      NOW,
    );
    const rows = await db.entries.toArray();
    expect(rows.every((e) => e.is_transfer && e.transfer_pair_id)).toBe(true);
  });

  it("payments into a card synced before are put right once", async () => {
    await db.entries.put(
      uploaded({
        id: "lnk-cardpay",
        account_id: "acct-cc",
        source: "linked",
        direction: "in",
        raw_description: "PAYMENT THANK YOU-MOBILE",
        clean_description: "PAYMENT THANK YOU-MOBILE",
        category_id: null,
        transfer_hint: true,
        amount_cents: 283580,
      }),
    );
    expect(await markCardPaymentsIn(db)).toEqual(["lnk-cardpay"]);
    expect(await db.entries.get("lnk-cardpay")).toMatchObject({ is_transfer: true });
    await db.entries.update("lnk-cardpay", { is_transfer: false });
    expect(await markCardPaymentsIn(db)).toEqual([]);
  });

  // Was "stays a question" until November 30, 2026: the owner decided a payment to a card that
  // isn't linked is debt paid down (found linking a real bank: they sat unsorted and were asked
  // about as savings). It still never counts as a transfer.
  it("a card payment naming a card that isn't mine is Debt payoff, never a transfer", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ description: "CREDIT CARD 9876 PAYMENT", amount_cents: 2500 })] }),
      NOW,
    );
    const row = (await db.entries.toArray())[0] as Entry;
    expect(row).toMatchObject({ is_transfer: false, category_id: "cat-debt-payoff" });
    expect(row.transfer_hint).toBeUndefined();
  });

  it("rows synced before are put right once, and a person's own category is left alone", async () => {
    await db.entries.bulkPut([
      uploaded({
        id: "lnk-old",
        source: "linked",
        raw_description: "CREDIT CARD 3333 PAYMENT *//",
        clean_description: "CREDIT CARD 3333 PAYMENT",
        category_id: null,
        amount_cents: 2500,
      }),
      uploaded({
        id: "lnk-sorted",
        source: "linked",
        raw_description: "CREDIT CARD 3333 PAYMENT *//",
        clean_description: "CREDIT CARD 3333 PAYMENT",
        category_id: "cat-debt-payoff",
        fingerprint: "fp-2",
        amount_cents: 2500,
      }),
    ]);
    expect(await markOwnCardPayments(db)).toEqual(["lnk-old"]);
    expect((await db.entries.get("lnk-old"))?.is_transfer).toBe(true);
    expect((await db.entries.get("lnk-sorted"))?.is_transfer).toBe(false);
    await db.entries.update("lnk-old", { is_transfer: false });
    expect(await markOwnCardPayments(db)).toEqual([]); // once: the person's undo stands
  });

  it("adds new rows through the import rules: masked, fingerprinted, categorised", async () => {
    const report = await applySync(db, "bc1", page({ added: [txn()] }), NOW);
    expect(report).toMatchObject({ added: 1, updated: 0, adopted: 0, removed: 0 });
    const [e] = await db.entries.toArray();
    expect(e?.id).toBe("lnk-t1");
    expect(e?.source).toBe("linked");
    expect(e?.raw_description).toBe("STARBUCKS STORE ••7890");
    expect(e?.category_id).toBe("cat-dining");
    expect(e?.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(e?.account_id).toBe("acct-chk");
    expect((await db.settings.get(cursorKey("bc1")))?.value).toBe("cur-1");
  });

  // Negative and destructive (owner, December 6, 2026: "robust, secure, no backdoors"): what a
  // bank sends is data, never trusted to point anywhere or to run.
  it("a row for an account this device doesn't hold, or another connection's, lands nowhere", async () => {
    const report = await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({ transaction_id: "x1", account_id: "acc-not-mine" }),
          txn({ transaction_id: "x2", account_id: "acc-chk" }),
        ],
      }),
      NOW,
    );
    // Only acc-chk under bc1 is this connection's: the stranger row is dropped, never guessed.
    expect(report.added).toBe(1);
    expect((await db.entries.toArray()).map((e) => e.id)).toEqual(["lnk-x2"]);
    // A row naming an account linked under ANOTHER connection is not this connection's to write.
    await db.accounts.put({
      ...CARD,
      id: "acct-other",
      linked: { connection_id: "bc9", account_id: "acc-z" },
    });
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "x3", account_id: "acc-z" })] }),
      NOW,
    );
    expect(await db.entries.get("lnk-x3")).toBeUndefined();
  });

  it("hostile bank text is stored as text and shown as text, never run", async () => {
    const evil = '<img src=x onerror="window.__pwned=1">"><script>window.__pwned=1</script>';
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "h1", description: evil })] }),
      NOW,
    );
    const e = await db.entries.get("lnk-h1");
    expect(e?.merchant).toContain("<img");
    installFakeApi({ session: readySession() });
    renderApp("/money?view=transactions&month=2026-10");
    const list = await screen.findByRole("region", { name: "Transactions" });
    await waitFor(() => expect(list.textContent).toContain("<img"));
    expect(document.querySelector("main img[src='x']")).toBeNull();
    expect(document.querySelector("main script")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it("an impossible amount or date from the bank is skipped, and the rest of the page still lands", async () => {
    const bad = [
      txn({ transaction_id: "b1", amount_cents: Number.MAX_SAFE_INTEGER + 2 }),
      txn({ transaction_id: "b2", amount_cents: -500 }),
      txn({ transaction_id: "b3", date: "2026-13-45" }),
      txn({ transaction_id: "b4", amount_cents: 12.5 as unknown as number }),
      txn({ transaction_id: "ok1" }),
    ];
    let report: Awaited<ReturnType<typeof applySync>> | null = null;
    let thrown: unknown = null;
    try {
      report = await applySync(db, "bc1", page({ added: bad }), NOW);
    } catch (e) {
      thrown = e;
    }
    // Either way the database never holds a broken row
    const rows = await db.entries.toArray();
    for (const r of rows) {
      expect(Number.isSafeInteger(r.amount_cents) && r.amount_cents >= 0).toBe(true);
      expect(r.date).toMatch(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
    }
    if (!thrown) expect(rows.some((r) => r.id === "lnk-ok1")).toBe(true);
    expect(report === null || report.added <= 1).toBe(true);
  });

  it("counts only what changed on this device (invariant 66)", async () => {
    const rows = [
      txn(),
      txn({ transaction_id: "t2", amount_cents: 1200 }),
      txn({ transaction_id: "p3", pending: true, amount_cents: 900 }),
    ];
    expect(await applySync(db, "bc1", page({ added: rows }), NOW)).toMatchObject({
      added: 3,
      updated: 0,
      removed: 0,
    });
    const before = await db.entries.toArray();
    // The bank sends the same rows again (a reset cursor, or "modified" with nothing new).
    const later = new Date("2026-10-12T16:00:00Z");
    const again = await applySync(db, "bc1", page({ modified: rows }), later);
    expect(again).toMatchObject({ added: 0, updated: 0, removed: 0 });
    expect(describeReport(again)).toBe("");
    expect(await db.entries.toArray()).toEqual(before); // nothing rewritten either
    // A pending row posting is one update, not one new and one removed; a real change counts.
    const posted = await applySync(
      db,
      "bc1",
      page({
        removed: ["p3"],
        added: [txn({ transaction_id: "t3", pending_transaction_id: "p3", amount_cents: 900 })],
        modified: [txn({ transaction_id: "t2", amount_cents: 1250 }), txn()],
      }),
      later,
    );
    expect(posted).toMatchObject({ added: 0, updated: 2, removed: 0 });
    expect(describeReport(posted)).toBe("2 updated");
    expect(describeReport({ added: 3, updated: 1, removed: 0, adopted: 0, transfers: 0 })).toBe(
      "3 new · 1 updated",
    );
  });

  it("keeps the person's names: a renamed row survives an update, new rows like it take the name", async () => {
    await applySync(db, "bc1", page({ added: [txn()] }), NOW);
    const first = (await db.entries.get("lnk-t1")) as Entry;
    await renameEntry(db, first, "Starbucks", true);
    await applySync(
      db,
      "bc1",
      page({
        modified: [txn({ amount_cents: 700 })],
        added: [txn({ transaction_id: "t2", date: "2026-10-11" })],
      }),
      NOW,
    );
    expect((await db.entries.get("lnk-t1"))?.merchant).toBe("Starbucks");
    expect((await db.entries.get("lnk-t1"))?.amount_cents).toBe(700);
    expect((await db.entries.get("lnk-t2"))?.merchant).toBe("Starbucks");
  });

  it("never counts an uploaded entry twice: same day, amount and direction is adopted", async () => {
    await db.entries.add(uploaded());
    const report = await applySync(db, "bc1", page({ added: [txn()] }), NOW);
    expect(report).toMatchObject({ added: 0, adopted: 1 });
    const all = await db.entries.toArray();
    expect(all).toHaveLength(1);
    expect(all[0]?.id).toBe("up-1");
    expect(all[0]?.provider_txn_id).toBe("t1");
    expect(all[0]?.category_id).toBe("cat-dining"); // the user's own data wins
    // Seen again (a modified row), it updates the same entry.
    await applySync(db, "bc1", page({ modified: [txn({ amount_cents: 700 })] }), NOW);
    const after = await db.entries.toArray();
    expect(after).toHaveLength(1);
    expect(after[0]?.amount_cents).toBe(700);
  });

  it("two identical coffees the same day stay two entries", async () => {
    const report = await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "a" }), txn({ transaction_id: "b" })] }),
      NOW,
    );
    expect(report.added).toBe(2);
    const fps = (await db.entries.toArray()).map((e) => e.fingerprint).sort();
    expect(fps[1]).toBe(`${fps[0]}-2`);
  });

  it("a posted row replaces its pending version; removed rows go, with a tombstone", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "p1", pending: true })] }),
      NOW,
    );
    expect((await db.entries.get("lnk-p1"))?.pending).toBe(true);
    await applySync(
      db,
      "bc1",
      page({
        removed: ["p1"],
        added: [txn({ transaction_id: "t9", pending_transaction_id: "p1", amount_cents: 650 })],
      }),
      NOW,
    );
    const all = await db.entries.toArray();
    expect(all.map((e) => [e.id, e.pending, e.amount_cents])).toEqual([["lnk-t9", false, 650]]);
    expect(await db.tombstones.toArray()).toEqual([
      expect.objectContaining({ table: "entries", id: "lnk-p1" }),
    ]);
  });

  it("a posted row keeps what the person did to its pending row (October 25, 2026)", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "p1", pending: true, amount_cents: 2000 })] }),
      NOW,
    );
    await db.entries.update("lnk-p1", {
      category_id: "cat-groceries",
      merchant: "Coffee with Sam",
      renamed: true,
      note: "team treat",
      tags: ["work"],
      not_counted: true,
      receipt_id: "rc-1",
    });
    await db.receipts.add({
      id: "rc-1",
      entry_id: "lnk-p1",
      file_id: null,
      status: "confirmed",
      purge_after: null,
      purged_at: null,
      created_at: "2026-10-10T00:00:00Z",
      updated_at: "2026-10-10T00:00:00Z",
    });
    await applySync(
      db,
      "bc1",
      page({
        removed: ["p1"],
        added: [txn({ transaction_id: "t9", pending_transaction_id: "p1", amount_cents: 2000 })],
      }),
      NOW,
    );
    expect(await db.entries.get("lnk-p1")).toBeUndefined();
    expect(await db.entries.get("lnk-t9")).toMatchObject({
      pending: false,
      category_id: "cat-groceries",
      merchant: "Coffee with Sam",
      renamed: true,
      note: "team treat",
      tags: ["work"],
      not_counted: true,
      receipt_id: "rc-1",
    });
    expect(await db.receipts.get("rc-1")).toMatchObject({ entry_id: "lnk-t9" });
  });

  it("a posted row keeps the period the person moved it to, and their other calls (M6, December 15, 2026)", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "p1", pending: true, amount_cents: 200000 })] }),
      NOW,
    );
    await db.entries.update("lnk-p1", {
      count_on: "2026-12-01",
      count_month: "2026-12",
      refund_wait: { cents: 500, since: "2026-10-01" },
      paid_back: true,
      split_bill: "g1:b1",
      split_settle: "g1:s1",
      card_in: "refund",
    });
    await applySync(
      db,
      "bc1",
      page({
        removed: ["p1"],
        added: [txn({ transaction_id: "t9", pending_transaction_id: "p1", amount_cents: 200000 })],
      }),
      NOW,
    );
    expect(await db.entries.get("lnk-t9")).toMatchObject({
      pending: false,
      count_on: "2026-12-01",
      count_month: "2026-12",
      refund_wait: { cents: 500, since: "2026-10-01" },
      paid_back: true,
      split_bill: "g1:b1",
      split_settle: "g1:s1",
      card_in: "refund",
    });
  });

  it("a row the bank removes takes its receipt and photo with it", async () => {
    await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
    await db.entries.update("lnk-t1", { receipt_id: "rc-1" });
    await db.files.add({
      id: "f-rc-1",
      kind: "receipt",
      import_id: null,
      name: "receipt.jpg",
      type: "image/jpeg",
      size: 3,
      blob: new Blob([new Uint8Array([1, 2, 3])]),
      created_at: "2026-10-10T00:00:00Z",
    });
    await db.receipts.add({
      id: "rc-1",
      entry_id: "lnk-t1",
      file_id: "f-rc-1",
      status: "confirmed",
      purge_after: null,
      purged_at: null,
      created_at: "2026-10-10T00:00:00Z",
      updated_at: "2026-10-10T00:00:00Z",
    });
    await applySync(db, "bc1", page({ removed: ["t1"] }), NOW);
    expect(await db.entries.count()).toBe(0);
    expect(await db.receipts.count()).toBe(0);
    expect(await db.files.count()).toBe(0);
  });

  it("a posted transfer stays paired with the other side", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "p1", pending: true, amount_cents: 2000 })] }),
      NOW,
    );
    await db.entries.add(
      uploaded({ id: "card-pay", account_id: "acct-cc", direction: "in", amount_cents: 2000 }),
    );
    await db.entries.update("lnk-p1", {
      is_transfer: true,
      category_id: null,
      transfer_pair_id: "card-pay",
    });
    await db.entries.update("card-pay", { is_transfer: true, transfer_pair_id: "lnk-p1" });
    await applySync(
      db,
      "bc1",
      page({
        removed: ["p1"],
        added: [txn({ transaction_id: "t9", pending_transaction_id: "p1", amount_cents: 2000 })],
      }),
      NOW,
    );
    expect(await db.entries.get("lnk-t9")).toMatchObject({
      is_transfer: true,
      transfer_pair_id: "card-pay",
    });
    expect(await db.entries.get("card-pay")).toMatchObject({
      is_transfer: true,
      transfer_pair_id: "lnk-t9",
    });
  });

  describe("a split linked entry (October 25, 2026)", () => {
    /** Split $5.00 off the synced $20.00 coffee, the way the entry editor does. */
    async function splitCoffee(parentId: string, legacy = false) {
      const parent = (await db.entries.get(parentId)) as Entry;
      await db.entries.update(parentId, { amount_cents: parent.amount_cents - 500 });
      const { provider_txn_id, pending, ...rest } = parent;
      await db.entries.add({
        ...rest,
        // Parts split before this fix copied the bank's id
        ...(legacy ? { provider_txn_id, pending } : {}),
        id: "part-1",
        amount_cents: 500,
        category_id: "cat-dining",
        split_parent_id: parentId,
        fingerprint: undefined,
      });
    }
    const amounts = async () =>
      (await db.entries.toArray())
        .map((e) => [e.id, e.amount_cents, e.split_parent_id, e.provider_txn_id ?? null])
        .sort();

    it("the bank's new amount lands on the entry, minus the part; the part keeps its $5", async () => {
      await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
      await splitCoffee("lnk-t1", true);
      await applySync(db, "bc1", page({ modified: [txn({ amount_cents: 2200 })] }), NOW);
      expect(await amounts()).toEqual([
        ["lnk-t1", 1700, null, "t1"],
        ["part-1", 500, "lnk-t1", null],
      ]);
    });

    it("a posted row takes over its pending row's split", async () => {
      await applySync(
        db,
        "bc1",
        page({ added: [txn({ transaction_id: "p1", pending: true, amount_cents: 2000 })] }),
        NOW,
      );
      await splitCoffee("lnk-p1");
      await applySync(
        db,
        "bc1",
        page({
          removed: ["p1"],
          added: [txn({ transaction_id: "t9", pending_transaction_id: "p1", amount_cents: 2000 })],
        }),
        NOW,
      );
      expect(await amounts()).toEqual([
        ["lnk-t9", 1500, null, "t9"],
        ["part-1", 500, "lnk-t9", null],
      ]);
    });

    it("when the bank's amount no longer covers the part, the entry is whole again", async () => {
      await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
      await splitCoffee("lnk-t1");
      await applySync(db, "bc1", page({ modified: [txn({ amount_cents: 400 })] }), NOW);
      expect(await amounts()).toEqual([["lnk-t1", 400, null, "t1"]]);
    });

    /** Split $2.00 off the $5.00 part, the way the editor's Split on a part does. */
    async function splitPart() {
      const part = (await db.entries.get("part-1")) as Entry;
      await db.entries.update("part-1", { amount_cents: part.amount_cents - 200 });
      await db.entries.add({ ...part, id: "part-2", amount_cents: 200, split_parent_id: "part-1" });
    }

    it("a part split again: the sync subtracts every part, the bank's amount counted once", async () => {
      await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
      await splitCoffee("lnk-t1");
      await splitPart();
      await applySync(db, "bc1", page({ modified: [txn({ amount_cents: 2000 })] }), NOW);
      expect(await amounts()).toEqual([
        ["lnk-t1", 1500, null, "t1"],
        ["part-1", 300, "lnk-t1", null],
        ["part-2", 200, "part-1", null],
      ]);
      const total = (await db.entries.toArray()).reduce((s, e) => s + e.amount_cents, 0);
      expect(total).toBe(2000);
    });

    it("a posted row takes over its pending row's parts and their parts", async () => {
      await applySync(
        db,
        "bc1",
        page({ added: [txn({ transaction_id: "p1", pending: true, amount_cents: 2000 })] }),
        NOW,
      );
      await splitCoffee("lnk-p1");
      await splitPart();
      await applySync(
        db,
        "bc1",
        page({
          removed: ["p1"],
          added: [txn({ transaction_id: "t9", pending_transaction_id: "p1", amount_cents: 2000 })],
        }),
        NOW,
      );
      expect(await amounts()).toEqual([
        ["lnk-t9", 1500, null, "t9"],
        ["part-1", 300, "lnk-t9", null],
        ["part-2", 200, "part-1", null],
      ]);
    });

    it("a removed row takes its parts' parts with it too", async () => {
      await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
      await splitCoffee("lnk-t1");
      await splitPart();
      await applySync(db, "bc1", page({ removed: ["t1"] }), NOW);
      expect(await amounts()).toEqual([]);
    });

    it("when the bank's amount no longer covers every part, the parts' parts go too", async () => {
      await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
      await splitCoffee("lnk-t1");
      await splitPart();
      await applySync(db, "bc1", page({ modified: [txn({ amount_cents: 400 })] }), NOW);
      expect(await amounts()).toEqual([["lnk-t1", 400, null, "t1"]]);
    });

    it("a removed row takes its parts with it", async () => {
      await applySync(db, "bc1", page({ added: [txn({ amount_cents: 2000 })] }), NOW);
      await splitCoffee("lnk-t1");
      await applySync(db, "bc1", page({ removed: ["t1"] }), NOW);
      expect(await amounts()).toEqual([]);
    });
  });

  it("balances become today's anchors; a card's balance is what is owed", async () => {
    await applySync(
      db,
      "bc1",
      page({
        balances: [
          { account_id: "acc-chk", current_cents: 150050, type: "depository" },
          { account_id: "acc-cc", current_cents: 41000, type: "credit" },
          { account_id: "acc-ira", current_cents: 999, type: "investment" },
        ],
      }),
      NOW,
    );
    const anchors = (await db.balance_anchors.toArray()).sort((a, b) =>
      a.account_id.localeCompare(b.account_id),
    );
    expect(anchors.map((a) => [a.account_id, a.balance_cents, a.source, a.as_of])).toEqual([
      ["acct-cc", -41000, "linked", "2026-10-12"],
      ["acct-chk", 150050, "linked", "2026-10-12"],
    ]);
  });

  it("a card payment from checking pairs with the card's payment as a transfer", async () => {
    const report = await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({ transaction_id: "out", amount_cents: 20000, description: "PAYMENT TO CARD 3333" }),
          txn({
            transaction_id: "in",
            account_id: "acc-cc",
            direction: "in",
            amount_cents: 20000,
            date: "2026-10-11",
            description: "PAYMENT - THANK YOU",
          }),
        ],
      }),
      NOW,
    );
    expect(report.transfers).toBeGreaterThan(0);
    const all = await db.entries.toArray();
    expect(all.every((e) => e.is_transfer && e.category_id === null)).toBe(true);
    expect(all[0]?.transfer_pair_id).toBe(all[1]?.id);
  });

  it("a split part is never taken as the other side of a transfer", async () => {
    // A card credit of $150 split by hand into $100 + a $50 part; the checking payment of $50
    // must not pair with the part (the part would drop out of the month).
    await db.entries.bulkAdd([
      uploaded({ id: "card-parent", account_id: "acct-cc", direction: "in", amount_cents: 10000 }),
      uploaded({
        id: "card-part",
        account_id: "acct-cc",
        direction: "in",
        amount_cents: 5000,
        split_parent_id: "card-parent",
        fingerprint: undefined,
      }),
    ]);
    await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({ transaction_id: "pay", amount_cents: 5000, description: "PAYMENT TO CARD 3333" }),
        ],
      }),
      NOW,
    );
    expect(await db.entries.get("card-part")).toMatchObject({
      is_transfer: false,
      transfer_pair_id: null,
    });
    expect(await db.entries.get("lnk-pay")).toMatchObject({ transfer_pair_id: null });
  });

  it("both sides of a transfer posting in the same page stay paired", async () => {
    await applySync(
      db,
      "bc1",
      page({
        added: [
          txn({ transaction_id: "pa", pending: true, amount_cents: 20000 }),
          txn({
            transaction_id: "pb",
            account_id: "acc-cc",
            direction: "in",
            pending: true,
            amount_cents: 20000,
          }),
        ],
      }),
      NOW,
    );
    await db.entries.update("lnk-pa", {
      is_transfer: true,
      category_id: null,
      transfer_pair_id: "lnk-pb",
    });
    await db.entries.update("lnk-pb", {
      is_transfer: true,
      category_id: null,
      transfer_pair_id: "lnk-pa",
    });
    await applySync(
      db,
      "bc1",
      page({
        removed: ["pa", "pb"],
        added: [
          txn({ transaction_id: "ta", pending_transaction_id: "pa", amount_cents: 20000 }),
          txn({
            transaction_id: "tb",
            account_id: "acc-cc",
            direction: "in",
            pending_transaction_id: "pb",
            amount_cents: 20000,
          }),
        ],
      }),
      NOW,
    );
    expect(await db.entries.get("lnk-ta")).toMatchObject({
      is_transfer: true,
      transfer_pair_id: "lnk-tb",
    });
    expect(await db.entries.get("lnk-tb")).toMatchObject({
      is_transfer: true,
      transfer_pair_id: "lnk-ta",
    });
  });

  it("an edit saved while a sync is working survives it, and the bank's new amount still lands", async () => {
    await applySync(db, "bc1", page({ added: [txn()] }), NOW);
    const later = new Date("2026-10-12T16:00:00Z");
    // The real engine, with an edit landing on the second row's fingerprint: the first row was
    // already read for this page by then
    const real = engine.call.bind(engine);
    let n = 0;
    const edit = vi.spyOn(engine, "call").mockImplementation(async (rule, input) => {
      if (rule === "fingerprint.row" && ++n === 2)
        await db.entries.update("lnk-t1", {
          category_id: "cat-groceries",
          note: "for the party",
          updated_at: "2026-10-12T15:30:00Z",
        });
      return real(rule, input);
    });
    await applySync(
      db,
      "bc1",
      page({
        // added rows are read first, then modified ones
        added: [txn({ amount_cents: 700 })],
        modified: [txn({ transaction_id: "t2", amount_cents: 900, description: "BAKERY" })],
      }),
      later,
    );
    edit.mockRestore();
    expect(await db.entries.get("lnk-t1")).toMatchObject({
      amount_cents: 700,
      category_id: "cat-groceries",
      note: "for the party",
    });
    expect(await db.entries.get("lnk-t2")).toMatchObject({ amount_cents: 900 });
    expect((await db.settings.get(cursorKey("bc1")))?.value).toBe("cur-1");
  });

  it("a transfer is never paired with a row the same page removes", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "gone", amount_cents: 3000, description: "ATM" })] }),
      NOW,
    );
    await applySync(
      db,
      "bc1",
      page({
        removed: ["gone"],
        added: [
          txn({
            transaction_id: "pay",
            account_id: "acc-cc",
            direction: "in",
            amount_cents: 3000,
            date: "2026-10-11",
            description: "PAYMENT - THANK YOU",
          }),
        ],
      }),
      NOW,
    );
    expect(await db.entries.get("lnk-gone")).toBeUndefined();
    expect(await db.tombstones.get(["entries", "lnk-gone"])).toBeDefined();
    // Never paired with the removed row; a payment into a card is still never income
    // (invariant 107), so it stays a transfer with no partner.
    expect(await db.entries.get("lnk-pay")).toMatchObject({
      is_transfer: true,
      transfer_pair_id: null,
    });
  });

  it("a row the bank removes lets its transfer partner count again", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "gone", amount_cents: 3000 })] }),
      NOW,
    );
    await db.entries.add(
      uploaded({
        id: "kept",
        account_id: "acct-cc",
        direction: "in",
        amount_cents: 3000,
        is_transfer: true,
        category_id: null,
        transfer_pair_id: "lnk-gone",
      }),
    );
    await db.entries.update("lnk-gone", { is_transfer: true, transfer_pair_id: "kept" });
    await applySync(db, "bc1", page({ removed: ["gone"] }), NOW);
    expect(await db.entries.get("lnk-gone")).toBeUndefined();
    expect(await db.entries.get("kept")).toMatchObject({
      is_transfer: false,
      transfer_pair_id: null,
    });
  });

  it("pages until done, sending only the cursor", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    api.linking.syncPages.bc1 = [
      { added: [txn({ transaction_id: "x1" })], has_more: true },
      { added: [txn({ transaction_id: "x2", date: "2026-10-09" })] },
    ];
    const report = await syncConnection(db, "bc1", NOW);
    expect(report).toMatchObject({ added: 2 });
    expect(api.linking.cursors.map((c) => c.cursor)).toEqual([
      null,
      expect.stringMatching(/^cur-/),
    ]);
    const bodies = api.calls.filter((c) => c.path === "/api/linking/bc1/sync").map((c) => c.body);
    for (const body of bodies) expect(Object.keys(body as object)).toEqual(["cursor"]);
  });

  it("shares one run when two syncs of the same connection overlap (return page + background)", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    api.linking.syncPages.bc1 = [{ added: [txn({ transaction_id: "x1" })] }];
    const [a, b] = await Promise.all([
      syncConnection(db, "bc1", NOW),
      syncConnection(db, "bc1", NOW),
    ]);
    expect(a).toBe(b);
    expect(a).toMatchObject({ added: 1, updated: 0 });
    expect(api.calls.filter((c) => c.path === "/api/linking/bc1/sync")).toHaveLength(1);
    // Once it has finished, a later call runs again from the saved cursor.
    await syncConnection(db, "bc1", NOW);
    expect(api.linking.cursors.map((c) => c.cursor)).toEqual([
      null,
      expect.stringMatching(/^cur-/),
    ]);
  });

  it("pulls on open by itself, and Refresh now checks again", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    api.linking.syncPages.bc1 = [{ added: [txn()] }, { added: [txn({ transaction_id: "t2" })] }];
    renderApp("/me/linking");
    // LinkedSync in the shell pulls on open: no tap needed.
    await waitFor(async () => expect(await db.entries.get("lnk-t1")).toBeTruthy());
    // Wait for that pull to finish (its last write), or the tap joins it instead of checking again.
    await waitFor(async () => expect(await db.settings.get(LAST_SYNC_KEY)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 0));
    await userEvent.click(await screen.findByRole("button", { name: "Refresh now" }));
    expect(await screen.findByText("1 new.")).toBeTruthy();
    expect(await db.entries.count()).toBe(2);
  });

  it("Refresh automatically off: opening the app reads nothing; Refresh now still does", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    api.linking.syncPages.bc1 = [{ added: [txn()] }];
    await db.settings.put({
      key: "linking.auto_refresh",
      value: false,
      updated_at: "2026-10-01T00:00:00Z",
    });
    renderApp("/me/linking");
    const toggle = await screen.findByRole(
      "switch",
      { name: /Refresh automatically/ },
      { timeout: 5000 },
    );
    expect(toggle).not.toBeChecked();
    await new Promise((r) => setTimeout(r, 300));
    expect(api.calls.filter((c) => c.path === "/api/linking/bc1/sync")).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(await screen.findByText("1 new.", {}, { timeout: 5000 })).toBeTruthy();
    await userEvent.click(toggle);
    await waitFor(async () =>
      expect((await db.settings.get("linking.auto_refresh"))?.value).toBe(true),
    );
  });

  it("Bring it here: a connection made on another device comes with its accounts and history", async () => {
    await db.accounts.clear();
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: "2026-10-02T00:00:00Z",
    });
    api.linking.shared.bc1 = [
      {
        account_id: "acc-chk",
        name: "Everyday Checking",
        mask: "0000",
        type: "depository",
        subtype: "checking",
      },
    ];
    api.linking.syncPages.bc1 = [{ added: [txn({ account_id: "acc-chk" })] }];
    // A cursor this device never used (from a backup) must not skip the history
    await db.settings.put({
      key: "linking.cursor.bc1",
      value: "cur-old",
      updated_at: "2026-10-01T00:00:00Z",
    });
    renderApp("/me/linking");
    const card = await screen.findByRole("group", { name: "First Platypus Bank" });
    expect(card).toHaveTextContent("Not on this device yet.");
    await userEvent.click(within(card).getByRole("button", { name: "Bring it here" }));
    expect(
      await screen.findByText(/First Platypus Bank is here\. 1 account · 1 entries\./),
    ).toBeTruthy();
    expect(api.linking.cursors.at(-1)?.cursor ?? null).toBeNull();
    expect(
      (await db.accounts.toArray()).filter((a) => a.linked?.connection_id === "bc1"),
    ).toHaveLength(1);
    expect(await db.entries.get("lnk-t1")).toBeTruthy();
  });

  it("asks the server nothing on a device without a linked account", async () => {
    await db.accounts.bulkPut([
      { ...CHECKING, linked: null },
      { ...CARD, linked: null },
    ]);
    const api = installFakeApi({ session: readySession() });
    renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    await new Promise((r) => setTimeout(r, 50));
    expect(api.calls.some((c) => c.path.startsWith("/api/linking"))).toBe(false);
  });
});

describe("revoke + sign in again (chunk 3.4)", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = await seed();
    billingState.lastUrl = null;
  });

  it("a paused connection offers Sign in again, which goes to the provider's page", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T00:00:00Z",
      status: "login_required",
      updates_available: false,
      last_synced_at: null,
    });
    renderApp("/me/linking");
    expect(await screen.findByText(/Your bank asks you to sign in again/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy(); // leaving stays one tap
    await userEvent.click(screen.getByRole("button", { name: "Sign in again" }));
    await waitFor(() =>
      expect(billingState.lastUrl).toMatch(/^https:\/\/hosted\.plaid\.com\/link\/lr/),
    );
    const relink = api.calls.find((c) => c.path === "/api/linking/bc1/relink");
    expect(relink?.body ?? {}).toEqual({});
  });

  it("a sync that finds the bank wants a new sign-in says so, not a generic error", () => {
    expect(linkErrorText("login_required")).toMatch(/sign in again/);
  });

  it("accounts of a connection the server revoked stop being linked and keep their entries", async () => {
    await db.entries.add(uploaded({ id: "keep-me" }));
    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected" },
    });
    expect(api.linking.connections).toEqual([]); // revoked (60 days unused) since last open
    renderApp("/");
    await waitFor(async () =>
      expect((await db.accounts.toArray()).filter((a) => a.linked)).toHaveLength(0),
    );
    expect(await db.entries.get("keep-me")).toBeTruthy();
  });
});

// Money moved to savings at a bank that isn't linked (owner decision, November 29, 2026): asked
// once, then remembered. Found by the timeline evaluation: a saver read "Over" most months.
describe("always a transfer (November 29, 2026)", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = await seed();
  });

  const savings = (id: string, date: string) =>
    txn({ transaction_id: id, date, amount_cents: 40000, description: "TRANSFER TO SAVINGS 9876" });

  it("a transfer-looking row with no other side here is noted, then every one like it isn't counted", async () => {
    await applySync(
      db,
      "bc1",
      page({ added: [savings("s1", "2026-09-16"), savings("s2", "2026-10-06")] }),
      NOW,
    );
    const before = await db.entries.toArray();
    expect(before.every((e) => e.transfer_hint === true && !e.is_transfer)).toBe(true);
    const key = await merchantKey("TRANSFER TO SAVINGS 9876");
    const changed = await alwaysTransfer(db, key);
    expect(changed).toHaveLength(2);
    expect((await db.entries.toArray()).every((e) => e.is_transfer)).toBe(true);
    // The next one arrives as a transfer by itself.
    await applySync(db, "bc1", page({ added: [savings("s3", "2026-10-11")] }), NOW);
    const next = (await db.entries.toArray()).find((e) => e.provider_txn_id === "s3");
    expect(next?.is_transfer).toBe(true);
    expect(next?.transfer_hint).toBeUndefined();
    // Undo counts them again and forgets the merchant.
    await undoAlwaysTransfer(db, key, changed);
    expect(
      (await db.entries.toArray()).filter((e) => e.is_transfer).map((e) => e.provider_txn_id),
    ).toEqual(["s3"]);
    expect([...(await readTransferKeys(db))]).toEqual([]);
  });

  it("an ordinary charge is never asked about", async () => {
    await applySync(db, "bc1", page({ added: [txn()] }), NOW);
    expect((await db.entries.toArray())[0]?.transfer_hint).toBeUndefined();
  });
});
