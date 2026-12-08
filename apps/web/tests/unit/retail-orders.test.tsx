/**
 * Store orders from the Qash Orders extension (December 7, 2026): the message read as untrusted,
 * kept on this device, matched to the card charge it paid for, and its items splitting that
 * charge. Made-up orders and charges.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildSnapshot } from "../../src/data/backup/snapshot.ts";
import {
  type Account,
  type Entry,
  openDb,
  type RetailOrder,
  type StackdDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { applySync, type SyncTxn } from "../../src/features/linking/sync.ts";
import {
  isAmazonCharge,
  MAX_ITEMS,
  MAX_NAME,
  matchOrders,
  readIncoming,
  saveOrders,
} from "../../src/features/orders/orders.ts";
import { MAX_ORDERS, ORDERS, READY, SAVED } from "../../src/features/orders/protocol.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const good = (over: Record<string, unknown> = {}) => ({
  id: "amazon:0a1b2c3d",
  store: "amazon",
  ordered_on: "2026-12-03",
  total_cents: 5497,
  items: [
    { name: "Made-up Kitchen Sponges", cents: 1299 },
    { name: "Made-up Cable", cents: 4198 },
  ],
  ...over,
});

let n = 0;
function charge(date: string, cents: number, words = "AMAZON.COM*AB12CD"): Entry {
  n += 1;
  return {
    id: `c${n}`,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: words,
    clean_description: words,
    raw_description: words,
    category_id: "cat-shopping",
    account_id: "acct-cash",
    source: "import",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "x",
    updated_at: "x",
  };
}

describe("store orders: the message", () => {
  it("keeps only well-formed orders, within every limit", () => {
    expect(readIncoming([good()])).toHaveLength(1);
    for (const bad of [
      good({ id: "amazon:XYZ" }),
      good({ id: "123-1234567-1234567" }),
      good({ store: "ebay" }),
      good({ ordered_on: "Dec 3" }),
      good({ total_cents: 0 }),
      good({ total_cents: -5 }),
      good({ total_cents: 54.97 }),
      good({ total_cents: "5497" }),
      good({ items: "lots" }),
      null,
      "order",
    ])
      expect(readIncoming([bad]), JSON.stringify(bad)).toEqual([]);
    expect(readIncoming("not a list")).toEqual([]);
    const [o] = readIncoming([
      good({
        items: [
          ...Array.from({ length: MAX_ITEMS + 10 }, (_, i) => ({ name: `Item ${i}`, cents: 1.5 })),
          { name: "x".repeat(5000), cents: 100 },
        ],
      }),
    ]);
    expect(o?.items).toHaveLength(MAX_ITEMS);
    expect(o?.items.every((i) => i.cents === null)).toBe(true);
    const [long] = readIncoming([good({ items: [{ name: "y".repeat(5000), cents: 100 }] })]);
    expect(long?.items[0]?.name).toHaveLength(MAX_NAME);
    expect(readIncoming(Array.from({ length: MAX_ORDERS + 20 }, () => good())).length).toBe(
      MAX_ORDERS,
    );
  });

  it("Amazon in the bank's own words, and only there", () => {
    expect(isAmazonCharge({ merchant: "x", clean_description: "AMAZON.COM*AB12CD" })).toBe(true);
    expect(isAmazonCharge({ merchant: "x", clean_description: "AMZN MKTP US*1A2B" })).toBe(true);
    expect(isAmazonCharge({ merchant: "x", clean_description: "AMAZONIA CAFE" })).toBe(false);
    expect(isAmazonCharge({ merchant: "x", clean_description: "CORNER MKT" })).toBe(false);
  });
});

describe("store orders on this device", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("matches the charge for the exact total, nearest date within 14 days, one charge per order", async () => {
    await db.entries.bulkAdd([
      charge("2026-12-02", 5497), // before the order: never
      charge("2026-12-09", 5497),
      charge("2026-12-05", 5497),
      charge("2026-12-04", 5497, "CORNER MKT"), // not Amazon
      charge("2026-12-30", 1000), // 27 days on: too late
    ]);
    await saveOrders(
      db,
      readIncoming([
        good(),
        good({ id: "amazon:11111111" }),
        good({ id: "amazon:22222222", total_cents: 1000 }),
      ]),
    );
    expect(await matchOrders(db)).toBe(2);
    const by = new Map((await db.retail_orders.toArray()).map((o) => [o.id, o.entry_id]));
    expect([by.get("amazon:0a1b2c3d"), by.get("amazon:11111111")].sort()).toEqual(["c2", "c3"]);
    expect(by.get("amazon:22222222")).toBeNull();
    // asked again: nothing moves
    expect(await matchOrders(db)).toBe(0);
    // the same order read again keeps its match and takes the newer items
    await saveOrders(db, readIncoming([good({ items: [{ name: "Renamed", cents: null }] })]));
    const again = (await db.retail_orders.get("amazon:0a1b2c3d")) as RetailOrder;
    expect(again.entry_id).not.toBeNull();
    expect(again.items).toEqual([{ name: "Renamed", cents: null }]);
  });

  it("a charge already split by hand still matches at the bank's amount", async () => {
    const whole = charge("2026-12-05", 3000);
    await db.entries.bulkAdd([
      whole,
      { ...charge("2026-12-05", 2497), id: "part", split_parent_id: whole.id },
    ]);
    await saveOrders(db, readIncoming([good()]));
    expect(await matchOrders(db)).toBe(1);
  });

  it("the extension's message: saved, matched, and acknowledged; another window or origin is ignored", async () => {
    await db.entries.add(charge("2026-12-05", 5497));
    const posted: unknown[] = [];
    const original = window.postMessage.bind(window);
    vi.spyOn(window, "postMessage").mockImplementation((msg: unknown, target?: unknown) => {
      posted.push(msg);
      original(msg, target as string);
    });
    renderApp("/");
    await waitFor(() => expect(posted).toContainEqual({ type: READY }));
    // a stranger window, then a stranger origin: both ignored
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: ORDERS, orders: [good()] }, source: null }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: ORDERS, orders: [good()] },
        source: window,
        origin: "https://evil.example",
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(await db.retail_orders.count()).toBe(0);
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: ORDERS, orders: [good(), { id: "junk" }] },
        source: window,
        origin: window.location.origin,
      }),
    );
    await waitFor(async () => expect(await db.retail_orders.count()).toBe(1));
    await waitFor(() => expect(posted).toContainEqual({ type: SAVED, ids: ["amazon:0a1b2c3d"] }));
    expect((await db.retail_orders.get("amazon:0a1b2c3d"))?.entry_id).toBe("c1");
  });

  it("the charge's editor and Split by items start from the order's items and prices", async () => {
    await db.entries.add(charge("2026-12-05", 5497));
    await saveOrders(db, readIncoming([good()]));
    await matchOrders(db);
    const user = userEvent.setup();
    renderApp("/entries/c1");
    await user.click(
      await screen.findByRole("link", { name: "Split by your Amazon order · 2 items" }),
    );
    expect(
      await screen.findByText("2 items from your Amazon order. Check each one."),
    ).toBeVisible();
    expect(screen.getByLabelText("Item 1 price")).toHaveValue("12.99");
    expect(screen.getByLabelText("Item 2 name")).toHaveValue("Made-up Cable");
  });

  it("Store orders: the list, and Remove all asks first", async () => {
    await saveOrders(db, readIncoming([good(), good({ id: "amazon:33333333" })]));
    const user = userEvent.setup();
    renderApp("/me/orders");
    const summary = await screen.findByRole("group", { name: "Your store orders" });
    expect(summary).toHaveTextContent("2 orders, 0 matched to a charge.");
    await user.click(screen.getByRole("button", { name: "Remove all orders" }));
    const ask = screen.getByRole("group", { name: "Remove all orders?" });
    await user.click(within(ask).getByRole("button", { name: "Keep them" }));
    expect(await db.retail_orders.count()).toBe(2);
    await user.click(screen.getByRole("button", { name: "Remove all orders" }));
    await user.click(
      within(screen.getByRole("group", { name: "Remove all orders?" })).getByRole("button", {
        name: "Remove",
      }),
    );
    await waitFor(async () => expect(await db.retail_orders.count()).toBe(0));
    expect(await db.tombstones.where("table").equals("retail_orders").count()).toBe(2);
  });

  it("orders travel in the encrypted backup", async () => {
    await saveOrders(db, readIncoming([good()]));
    const snap = await buildSnapshot(db, { rulesVersion: "test", deviceId: "d1" });
    expect(snap.tables.retail_orders).toHaveLength(1);
  });

  it("a bank sync that brings the charge in matches the waiting order", async () => {
    const card: Account = {
      id: "acct-cc",
      label: "Card",
      type: "credit_card",
      last4: "3333",
      institution: "First Platypus Bank",
      currency: "USD",
      created_at: "2026-09-01T00:00:00Z",
      linked: { connection_id: "bc1", account_id: "acc-cc" },
    };
    await db.accounts.put(card);
    await saveOrders(db, readIncoming([good()]));
    const txn: SyncTxn = {
      transaction_id: "t1",
      account_id: "acc-cc",
      date: "2026-12-05",
      direction: "out",
      amount_cents: 5497,
      description: "AMAZON MKTPL*ZX9Y8",
      pending: false,
      pending_transaction_id: null,
    };
    await applySync(
      db,
      "bc1",
      { added: [txn], modified: [], removed: [], balances: [], next_cursor: "c", has_more: false },
      new Date("2026-12-06T00:00:00Z"),
    );
    expect((await db.retail_orders.get("amazon:0a1b2c3d"))?.entry_id).toBe("lnk-t1");
  });
});
