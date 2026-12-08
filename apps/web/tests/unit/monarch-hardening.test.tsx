/**
 * Destructive and negative tests for what shipped on December 7, 2026 (owner: "extensive
 * destructive testing, negative testing and e2e tests"). Each case is a way the data can arrive
 * that the happy path never shows. Made-up merchants and amounts.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type Account,
  type Entry,
  openDb,
  type RecurringSeries,
  type StackdDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { createCategory, removeCategory } from "../../src/features/categories/categories.ts";
import {
  readSplitRules,
  SPLIT_RULES_KEY,
  saveSplitRule,
} from "../../src/features/entries/splitRules.ts";
import { applySync, type SyncOut, type SyncTxn } from "../../src/features/linking/sync.ts";
import { VIEWS_KEY } from "../../src/features/money/views.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const NOW = new Date("2026-10-12T15:00:00Z");

const CARD: Account = {
  id: "acct-cc",
  label: "Card",
  type: "credit_card",
  last4: "3333",
  institution: "First Platypus Bank",
  currency: "USD",
  created_at: "2026-09-01T00:00:00Z",
  linked: { connection_id: "bc1", account_id: "acc-cc" },
};

function txn(over: Partial<SyncTxn> = {}): SyncTxn {
  return {
    transaction_id: "t1",
    account_id: "acc-cc",
    date: "2026-10-10",
    direction: "out",
    amount_cents: 10000,
    description: "BIG BOX STORE",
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

const RULE = {
  fixed: [{ category_id: "cat-dining", cents: 2000 }],
  percents: [
    { category_id: "cat-groceries", bps: 6000 },
    { category_id: "cat-shopping", bps: 4000 },
  ],
};

describe("December 7 releases under stress", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.put(CARD);
    installFakeApi({ session: readySession() });
  });

  it("a card charge that arrives pending, then posts, is split once it posts", async () => {
    await saveSplitRule(db, { merchant: "Big Box", clean_description: "BIG BOX STORE" }, RULE);
    await applySync(
      db,
      "bc1",
      page({ added: [txn({ transaction_id: "p1", pending: true })] }),
      NOW,
    );
    // pending: left whole (its amount can still change)
    expect((await db.entries.toArray()).filter((e) => e.split_parent_id)).toHaveLength(0);
    await applySync(
      db,
      "bc1",
      page({
        removed: ["p1"],
        added: [txn({ transaction_id: "t1", pending_transaction_id: "p1" })],
      }),
      NOW,
    );
    const posted = (await db.entries.get("lnk-t1")) as Entry;
    expect(posted.amount_cents).toBe(4800);
    expect(
      (await db.entries.toArray())
        .filter((e) => e.split_parent_id === "lnk-t1")
        .map((e) => [e.category_id, e.amount_cents])
        .sort(),
    ).toEqual([
      ["cat-dining", 2000],
      ["cat-shopping", 3200],
    ]);
    // the same page again changes nothing (no second split)
    await applySync(db, "bc1", page({ modified: [txn({ transaction_id: "t1" })] }), NOW);
    expect((await db.entries.toArray()).filter((e) => e.split_parent_id)).toHaveLength(2);
  });

  it("removing a category moves it in split rules and saved views too", async () => {
    const own = await createCategory(db, { name: "Treats", kind: "expense", bucket: "want" });
    await saveSplitRule(
      db,
      { merchant: "Big Box", clean_description: "BIG BOX STORE" },
      {
        fixed: [{ category_id: own.id, cents: 500 }],
        percents: [
          { category_id: own.id, bps: 5000 },
          { category_id: "cat-dining", bps: 5000 },
        ],
      },
    );
    await db.settings.put({
      key: VIEWS_KEY,
      value: [
        {
          id: "v1",
          name: "Treats",
          category_id: own.id,
          account_id: null,
          direction: null,
          created_at: "x",
        },
      ],
      updated_at: "x",
    });
    await removeCategory(db, own.id, "cat-dining");
    const [rule] = readSplitRules((await db.settings.get(SPLIT_RULES_KEY))?.value);
    expect(rule?.fixed).toEqual([{ category_id: "cat-dining", cents: 500 }]);
    // two percent parts in one category become one, still 100%
    expect(rule?.percents).toEqual([{ category_id: "cat-dining", bps: 10000 }]);
    const views = (await db.settings.get(VIEWS_KEY))?.value as Array<{ category_id: string }>;
    expect(views[0]?.category_id).toBe("cat-dining");
  });

  it("a bill with a cadence this app doesn't know never stops the forecast or Subscriptions", async () => {
    const stamp = "2026-10-01T00:00:00Z";
    const bill = (id: string, interval: string, label: string): RecurringSeries => ({
      id,
      payee: label.toUpperCase(),
      label,
      kind: "bill",
      expected_cents: 1500,
      interval: interval as RecurringSeries["interval"],
      next_date: "2099-01-01",
      status: "confirmed",
      source: "manual",
      account_id: null,
      day: null,
      subscription: true,
      created_at: stamp,
      updated_at: stamp,
    });
    const today = new Date();
    const soon = new Date(today.getTime() + 5 * 86400000).toISOString().slice(0, 10);
    await db.recurring_series.bulkAdd([
      { ...bill("ok", "monthly", "Water Co"), next_date: soon, day: Number(soon.slice(8, 10)) },
      // from a newer device, or damaged: a cadence this version can't read
      { ...bill("odd", "fortnights:3", "Mystery"), next_date: soon },
      { ...bill("big", "weeks:99", "Too Far"), next_date: soon },
    ]);
    const view = renderApp("/forecast");
    expect((await screen.findAllByText(/Water Co/)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Something went wrong")).toBeNull();
    view.unmount();
    renderApp("/subscriptions");
    expect((await screen.findAllByText(/Water Co/)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });

  it("a saved view whose category was removed says so, never an empty list under Every category", async () => {
    const entry: Entry = {
      id: "e1",
      date: new Date().toISOString().slice(0, 10),
      amount_cents: 900,
      direction: "out",
      merchant: "Corner Cafe",
      clean_description: "CORNER CAFE",
      raw_description: "CORNER CAFE",
      category_id: "cat-dining",
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "x",
      updated_at: "x",
    };
    await db.entries.add(entry);
    await db.settings.put({
      key: VIEWS_KEY,
      value: [
        {
          id: "v1",
          name: "Old view",
          category_id: "cat-gone",
          account_id: null,
          direction: null,
          created_at: "x",
        },
        { broken: true },
        "nonsense",
      ],
      updated_at: "x",
    });
    const user = userEvent.setup();
    renderApp("/money?view=transactions");
    const views = await screen.findByRole("group", { name: "Saved views" });
    expect(within(views).getAllByRole("button")).toHaveLength(1);
    await user.click(within(views).getByRole("button", { name: "Old view" }));
    const select = screen.getByLabelText("Category") as HTMLSelectElement;
    await waitFor(() =>
      expect(select.options[select.selectedIndex]?.textContent).toBe("A removed category"),
    );
  });
});

describe("December 7 releases: negative cases", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("Hide amounts survives storage that throws (private mode): off, and never a crash", async () => {
    const { amountsHidden, setAmountsHidden } = await import("../../src/lib/hideAmounts.ts");
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(amountsHidden()).toBe(false);
    expect(() => setAmountsHidden(true)).not.toThrow();
    get.mockRestore();
    set.mockRestore();
    setAmountsHidden(false);
  });

  it("a partner's paycheck blob that is damaged or tampered with is never shown", async () => {
    const { encryptJson, toBase64url } = await import("../../src/data/backup/crypto.ts");
    const { pullHousehold, PARTNER_PAYCHECK } = await import(
      "../../src/features/household/householdSync.ts"
    );
    const key = new Uint8Array(32).fill(3);
    await db.settings.bulkPut([
      { key: "household.id", value: "hh1", updated_at: "x" },
      { key: "household.key", value: toBase64url(key), updated_at: "x" },
    ]);
    const good = {
      version: 1,
      member_id: "u2",
      shared: true,
      paychecks: [
        {
          employer: "Globex",
          how: "paid every 2 weeks",
          last_cents: 198000,
          last_date: "2026-10-02",
          usual_cents: 198000,
          next_payday: "2026-10-16",
          recent: [{ date: "2026-10-02", amount_cents: 198000 }],
        },
      ],
      updated_at: "x",
    };
    const tampered = [
      { ...good, shared: "yes" },
      { ...good, paychecks: [{ ...good.paychecks[0], last_cents: 19800.5 }] },
      { ...good, paychecks: [{ ...good.paychecks[0], recent: [{ date: 5, amount_cents: 1 }] }] },
      { ...good, version: 2 },
      { ...good, paychecks: "lots" },
    ];
    const households = {
      seq: 1,
      rows: [
        {
          id: "hh1",
          owner_id: "u1",
          created_at: "x",
          members: [
            { user_id: "u1", display_name: "Maya", initial: "M", joined_at: "x", left_at: null },
            { user_id: "u2", display_name: "Dev", initial: "D", joined_at: "x", left_at: null },
          ],
          invite: null,
          blobs: [] as Array<{
            author_id: string;
            kind: string;
            ciphertext: string;
            version: number;
            updated_at: string;
          }>,
        },
      ],
    };
    installFakeApi({ session: readySession(), households });
    for (const bad of tampered) {
      (households.rows[0] as { blobs: unknown[] }).blobs = [
        {
          author_id: "u2",
          kind: "paycheck",
          ciphertext: toBase64url(await encryptJson(key, bad, "stackd-household:hh1")),
          version: 1,
          updated_at: "x",
        },
      ];
      await pullHousehold(db, "u1");
      expect(
        await db.settings.get(PARTNER_PAYCHECK),
        JSON.stringify(bad).slice(0, 80),
      ).toBeUndefined();
    }
    // under another household's key: skipped, never an error
    (households.rows[0] as { blobs: unknown[] }).blobs = [
      {
        author_id: "u2",
        kind: "paycheck",
        ciphertext: toBase64url(
          await encryptJson(new Uint8Array(32).fill(9), good, "stackd-household:hh1"),
        ),
        version: 1,
        updated_at: "x",
      },
    ];
    await expect(pullHousehold(db, "u1")).resolves.toBeTruthy();
    expect(await db.settings.get(PARTNER_PAYCHECK)).toBeUndefined();
  });

  it("split rules that are damaged in storage are skipped; odd charges split cleanly or not at all", async () => {
    const { applySplitRules, sharesFor } = await import("../../src/features/entries/splitRules.ts");
    await db.settings.put({
      key: SPLIT_RULES_KEY,
      value: [{ id: 1 }, "x", null, { id: "r", match: "BIG BOX", label: "Big Box", fixed: "no" }],
      updated_at: "x",
    });
    expect(readSplitRules((await db.settings.get(SPLIT_RULES_KEY))?.value)).toEqual([]);
    // one cent by 60 / 40: never a part of zero cents
    const one = await sharesFor({ fixed: [], percents: RULE.percents }, 1, "cat-groceries");
    expect([...(one ?? new Map()).values()].reduce((a, b) => a + b, 0)).toBe(1);
    // fixed equal to the charge: all of it to the fixed parts, nothing left over
    expect(Object.fromEntries((await sharesFor(RULE, 2000, "cat-groceries")) ?? new Map())).toEqual(
      { "cat-dining": 2000 },
    );
    await saveSplitRule(db, { merchant: "Big Box", clean_description: "BIG BOX STORE" }, RULE);
    const base: Entry = {
      id: "r1",
      date: "2026-10-10",
      amount_cents: 1,
      direction: "out",
      merchant: "Big Box",
      clean_description: "BIG BOX STORE",
      raw_description: "BIG BOX STORE",
      category_id: "cat-groceries",
      account_id: "acct-cash",
      source: "manual",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "x",
      updated_at: "x",
    };
    await db.entries.bulkAdd([
      base,
      { ...base, id: "refund", direction: "in", amount_cents: 10000 },
      { ...base, id: "shared", amount_cents: 10000, split_bill: "g:b" },
      { ...base, id: "small", amount_cents: 1500 },
    ]);
    // 1 cent splits into 0 / 1 / 0: the parts of zero are never written
    await applySplitRules(db, ["r1", "refund", "shared", "small", "missing-id"]);
    const parts = (await db.entries.toArray()).filter((e) => e.split_parent_id);
    expect(parts.every((p) => p.amount_cents > 0)).toBe(true);
    expect(
      parts.some((p) => p.split_parent_id === "refund" || p.split_parent_id === "shared"),
    ).toBe(false);
    // 15.00 is less than the 20.00 fixed part: left whole
    expect(await db.entries.get("small")).toMatchObject({ amount_cents: 1500 });
    const total = (await db.entries.toArray())
      .filter((e) => e.id === "r1" || e.split_parent_id === "r1")
      .reduce((s, e) => s + e.amount_cents, 0);
    expect(total).toBe(1);
  });

  it("the split rule screen for a missing entry or money in says so, never a crash", async () => {
    renderApp("/entries/nope/split-rule");
    expect(await screen.findByText("Only a whole charge out splits this way.")).toBeInTheDocument();
  });

  it("Budget's year leaves out a month planned ahead and counts a zero take-home month safely", async () => {
    const { createBudget } = await import("../../src/features/budget/useBudget.ts");
    const now = new Date();
    const ym = (k: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() + k, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    };
    await createBudget(db, ym(0), "50_30_20", 0);
    if (ym(1).slice(0, 4) === ym(0).slice(0, 4))
      await createBudget(db, ym(1), "zero_based", 400000, [
        { category_id: "cat-dining", planned_cents: 99900 },
      ]);
    const user = userEvent.setup();
    renderApp("/budget");
    await user.click(await screen.findByRole("radio", { name: "Year" }));
    const year = await screen.findByRole("group", { name: `${ym(0).slice(0, 4)} so far` });
    await waitFor(() => expect(year).toHaveTextContent("$0.00 of $0.00"));
    expect(year).not.toHaveTextContent("999");
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });

  it("editing a bill on its own cadence keeps it, and it can go back to a fixed one", async () => {
    await db.recurring_series.add({
      id: "g",
      payee: "GROOMER",
      label: "Groomer",
      kind: "bill",
      expected_cents: 6500,
      interval: "weeks:7",
      next_date: "2099-01-01",
      status: "confirmed",
      source: "manual",
      account_id: null,
      day: null,
      created_at: "x",
      updated_at: "x",
    });
    const user = userEvent.setup();
    renderApp("/bills");
    await user.click(await screen.findByText(/Groomer/));
    const sheet = await screen.findByRole("dialog", { name: "Edit" });
    expect(within(sheet).getByRole("radio", { name: "Your own" })).toBeChecked();
    expect(within(sheet).getByLabelText("Every")).toHaveValue("7");
    await user.click(within(sheet).getByRole("radio", { name: "Monthly" }));
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect(await db.recurring_series.get("g")).toMatchObject({ interval: "monthly", day: 1 }),
    );
  });

  it("a saved view's name: blank, spaces or too long is refused with the reason", async () => {
    const user = userEvent.setup();
    renderApp("/money?view=transactions");
    await user.selectOptions(await screen.findByLabelText("In or out"), "out");
    await user.click(screen.getByRole("button", { name: "Save this view" }));
    for (const name of ["   ", "x".repeat(25)]) {
      await user.clear(screen.getByLabelText("View name"));
      if (name.trim()) await user.type(screen.getByLabelText("View name"), name);
      else await user.type(screen.getByLabelText("View name"), "   ");
      await user.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Name it, up to 24 letters.");
    }
    expect((await db.settings.get(VIEWS_KEY))?.value ?? []).toEqual([]);
  });
});
