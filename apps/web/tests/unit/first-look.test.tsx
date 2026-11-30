import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Account, closeDb, type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { FIRST_LOOK_SEEN } from "../../src/features/firstlook/seen.ts";
import { pickHeadsUp } from "../../src/features/firstlook/useFirstLook.ts";
import { emitMoment } from "../../src/moments/bus.ts";
import { installFakeApi, privateBilling, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * First look (owner, November 29, 2026): the screen the first link opens, once. Every card is a
 * word, one line and a picture; numbers from the engine; Until payday leads, in red when money
 * runs short, with the heads-up under it.
 */

const NOW = new Date("2026-10-20T12:00:00");
const connected = () => ({ ...privateBilling(), plan: "connected" as const });

/** The server's side: Connected, with the bank's connection listed (else the device unlinks). */
function linkedApi() {
  const api = installFakeApi({ session: readySession(), billing: connected() });
  api.linking.connections.push({
    id: "bc1",
    institution_name: "First Platypus Bank",
    created_at: "2026-10-20T00:00:00Z",
    status: "ok",
    updates_available: false,
    last_synced_at: null,
  });
  return api;
}

const CHECKING: Account = {
  id: "acct-chk",
  label: "Plaid Checking",
  type: "checking",
  last4: "0000",
  institution: "First Platypus Bank",
  currency: "USD",
  created_at: "2026-10-20T00:00:00Z",
  linked: { connection_id: "bc1", account_id: "acc-chk" },
};
const CARD: Account = {
  ...CHECKING,
  id: "acct-cc",
  label: "Plaid Credit Card",
  type: "credit_card",
  last4: "3333",
  linked: { connection_id: "bc1", account_id: "acc-cc" },
};

let n = 0;
function entry(
  date: string,
  cents: number,
  merchant: string,
  category: string,
  dir: "in" | "out" = "out",
): Entry {
  n += 1;
  return {
    id: `e${n}`,
    date,
    amount_cents: cents,
    direction: dir,
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: merchant.toUpperCase(),
    category_id: category,
    account_id: CHECKING.id,
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  } as Entry;
}

/** Budget's pay, as if the person had already said: every 2 weeks, next on Oct 23. */
async function payIsSet(next = "2026-10-23") {
  await openDb("u1").settings.put({
    key: "pay",
    value: {
      amount_cents: 180000,
      frequency: "biweekly",
      next_payday: next,
      monthly_cents: 390000,
    },
    updated_at: NOW.toISOString(),
  });
}

/** Three months of a linked bank: pay every 2 weeks, two subscriptions, rent, groceries. */
async function seed(balanceCents: number) {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.bulkPut([CHECKING, CARD]);
  const rows: Entry[] = [];
  for (const d of [
    "2026-07-31",
    "2026-08-14",
    "2026-08-28",
    "2026-09-11",
    "2026-09-25",
    "2026-10-09",
  ])
    rows.push(entry(d, 180000, "ACME PAYROLL", "cat-paycheck", "in"));
  for (const m of ["07", "08", "09", "10"]) {
    rows.push(entry(`2026-${m}-03`, 1599, "NETFLIX.COM", "cat-subscriptions"));
    rows.push(entry(`2026-${m}-05`, 1099, "SPOTIFY USA", "cat-subscriptions"));
    rows.push(entry(`2026-${m}-01`, 140000, "OAK STREET RENT", "cat-housing"));
  }
  for (const d of ["2026-09-24", "2026-10-01", "2026-10-08", "2026-10-15"])
    rows.push(entry(d, 9000, "RIVERSIDE GROCERY", "cat-groceries"));
  await db.entries.bulkPut(rows);
  await db.balance_anchors.put({
    id: "anc1",
    account_id: CHECKING.id,
    as_of: "2026-10-20",
    balance_cents: balanceCents,
    source: "linked",
    created_at: NOW.toISOString(),
  });
  await db.card_details.put({
    account_id: CARD.id,
    statement_balance_cents: 41200,
    statement_date: "2026-10-01",
    due_date: "2026-10-28",
    minimum_cents: 2500,
    last_payment_cents: null,
    last_payment_date: null,
    limit_cents: 200000,
    apr_bps: 2499,
    is_overdue: false,
    updated_at: NOW.toISOString(),
  });
  await db.balance_anchors.put({
    id: "anc2",
    account_id: CARD.id,
    as_of: "2026-10-20",
    balance_cents: -41200,
    source: "linked",
    created_at: NOW.toISOString(),
  });
  return db;
}

describe("First look (owner, November 29, 2026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    n = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("the first link opens First look once; a later link keeps the link page", async () => {
    const api = installFakeApi({ session: readySession(), billing: connected() });
    api.linking.sessions.push("ls1");
    api.linking.nextLink = [
      {
        institution_name: "First Platypus Bank",
        accounts: [
          {
            account_id: "acc-chk",
            name: "Plaid Checking",
            mask: "0000",
            type: "depository",
            subtype: "checking",
          },
        ],
      },
    ];
    renderApp("/me/linking/done?session=ls1");
    expect(await screen.findByRole("heading", { level: 1, name: "Your first look" })).toBeTruthy();
    expect(screen.getByText("First Platypus Bank linked")).toBeTruthy();
    await waitFor(async () =>
      expect(await openDb("u1").settings.get(FIRST_LOOK_SEEN)).toBeTruthy(),
    );
  });

  it("once seen, linking again stays on the link page", async () => {
    const db = openDb("u1");
    await db.settings.put({
      key: FIRST_LOOK_SEEN,
      value: "2026-10-01",
      updated_at: NOW.toISOString(),
    });
    const api = installFakeApi({ session: readySession(), billing: connected() });
    api.linking.sessions.push("ls2");
    api.linking.nextLink = [
      {
        institution_name: "Tattersall Federal Credit Union",
        accounts: [
          {
            account_id: "acc-sav",
            name: "Savings",
            mask: "1111",
            type: "depository",
            subtype: "savings",
          },
        ],
      },
    ];
    renderApp("/me/linking/done?session=ls2");
    expect(await screen.findByText(/^Transactions: /)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Your first look" })).toBeNull();
  });

  it("covered: a word, one line and a picture per card; the card's interest from the engine", async () => {
    await seed(450000);
    await payIsSet();
    linkedApi();
    renderApp("/first-look");
    const payday = await screen.findByRole("region", { name: /Until payday|Next 30 days/ });
    expect(await within(payday).findByText("Covered")).toBeTruthy();
    expect(await within(payday).findByText(/a day/)).toBeTruthy();
    // The last whole month, never a half month that contradicts Home (November 29, 2026).
    const month = await screen.findByRole("region", { name: "September 2026" });
    expect(within(month).getByText(/^(Kept|Over)$/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Last 30 days" })).toBeNull();
    // A cushion of zero is the zero line: no "Cushion $0.00" label to read.
    expect(screen.queryByText(/Cushion \$0\.00/)).toBeNull();
    const found = await screen.findByRole("region", { name: "Subscriptions" });
    expect(within(found).getByText("Found")).toBeTruthy();
    // $15.99 and $10.99 a month: $191.88 + $131.88 a year.
    expect(within(found).getByText("$323.76")).toBeTruthy();
    expect(within(found).getByText(/2 subscriptions/)).toBeTruthy();
    expect(within(found).getByRole("button", { name: "Confirm all" })).toBeTruthy();
    const card = await screen.findByRole("region", { name: "Card ••3333" });
    expect(within(card).getByText("Due")).toBeTruthy();
    // $412.00 carried at 24.99%: round_div(41200 × 2499, 120000) = 858 cents.
    expect(await within(card).findByText(/pay it all, skip \$8\.58 interest/)).toBeTruthy();
    expect(within(card).getByRole("img", { name: "21 percent of the limit used" })).toBeTruthy();
    // No line runs long: every card's line is one sentence.
    for (const line of document.querySelectorAll(".fl-line"))
      expect((line.textContent ?? "").length).toBeLessThanOrEqual(60);
  });

  it("Confirm all confirms the bills and sets the paycheck as pay, so payday is known", async () => {
    const db = await seed(450000);
    linkedApi();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/first-look");
    const found = await screen.findByRole("region", { name: "Subscriptions" });
    await user.click(within(found).getByRole("button", { name: "Confirm all" }));
    await waitFor(async () => expect(await db.settings.get("pay")).toBeTruthy());
    // Pay is set first, then the bills: wait for both, and for Confirm all to finish, so its
    // last writes never run into the next test (they closed its database: round 6).
    await waitFor(async () =>
      expect((await db.recurring_series.toArray()).length).toBeGreaterThanOrEqual(2),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Confirm all" })?.hasAttribute("disabled") ?? false,
      ).toBe(false),
    );
    expect(await screen.findByRole("region", { name: "Until payday" })).toBeTruthy();
  });

  it("Confirm all stopped by the database closing (sign-out) leaves nothing unhandled", async () => {
    // Round 6 (November 29, 2026): CI's intermittent "DatabaseClosedError" after every test
    // passed. Confirm all kept confirming after the test above ended, the next test's setup
    // closed the database, and the loop's next write rejected with nothing to catch it.
    const db = await seed(450000);
    linkedApi();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/first-look");
    const found = await screen.findByRole("region", { name: "Subscriptions" });
    const escaped: unknown[] = [];
    const onRejection = (reason: unknown) => escaped.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      await user.click(within(found).getByRole("button", { name: "Confirm all" }));
      closeDb("u1");
      for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r));
    } finally {
      process.off("unhandledRejection", onRejection);
    }
    expect(db.isOpen()).toBe(false);
    expect(escaped).toEqual([]);
  });

  it("short: Until payday leads in red with the heads-up under it", async () => {
    await seed(20000);
    await payIsSet("2026-11-13"); // three weeks to the next payday on $200
    linkedApi();
    renderApp("/first-look");
    const payday = await screen.findByRole("region", { name: /Until payday|Next 30 days/ });
    expect(await within(payday).findByText("Short")).toBeTruthy();
    expect(within(payday).getByRole("link", { name: "Try a fix" })).toBeTruthy();
    expect(screen.getByText("One thing first.")).toBeTruthy();
  });

  it("heads up: at most 3, the card shown never repeated, most urgent first", () => {
    const view = (id: string, last4: string, days: number) =>
      ({
        account: { ...CARD, id, last4 },
        plan: { remaining_cents: 100, days_left: days },
      }) as never;
    const rows = pickHeadsUp({
      check: {
        items: [{ label: "Netflix", price_rise: { to_cents: 1799 } }],
        duplicates: [{ kind: "music", count: 2, monthly_total_cents: 2700 }],
      },
      flags: [
        { category_id: "cat-dining", increase_cents: 8400 },
        { category_id: "cat-shopping", increase_cents: 1200 },
      ],
      cards: [view("a", "3333", 4), view("b", "4444", 3)],
      shown: "a",
    });
    expect(rows.map((r) => r.kind)).toEqual(["card_due", "price", "duplicate"]);
    expect(rows[0]).toMatchObject({ label: "Card ••4444", days: 3 });
  });

  it("a statement already paid says so, never a due date that has passed", async () => {
    const db = await seed(450000);
    await db.card_details.update(CARD.id, {
      last_payment_cents: 41200,
      last_payment_date: "2026-10-05",
      due_date: "2026-10-15",
    });
    linkedApi();
    renderApp("/first-look");
    const card = await screen.findByRole("region", { name: "Card ••3333" });
    expect(await within(card).findByText("Paid")).toBeTruthy();
    expect(within(card).getByText("Statement paid in full")).toBeTruthy();
    expect(within(card).queryByText(/Next due Oct 15/)).toBeNull();
  });

  it("a card with nothing owed reads Clear, with no due date to worry about", async () => {
    // Owner, November 30, 2026: a $0 card is good news, never "Next due".
    const db = await seed(450000);
    await db.card_details.update(CARD.id, {
      last_payment_cents: 41200,
      last_payment_date: "2026-10-05",
      due_date: "2026-11-15",
    });
    await db.balance_anchors.update("anc2", { balance_cents: 0 });
    linkedApi();
    renderApp("/first-look");
    const card = await screen.findByRole("region", { name: "Card ••3333" });
    await waitFor(() => expect(card).toHaveTextContent("Clear$0 owed · nothing due"));
    expect(within(card).queryByText(/Next due/)).toBeNull();
  });

  it("pay twice a month is found and said as the month: the 15th and the last day", async () => {
    // Owner, November 30, 2026: "most users in the US get paid twice a month".
    const db = await seed(20000);
    await db.entries.filter((e) => e.merchant === "ACME PAYROLL").delete();
    const days = [
      "2026-07-15",
      "2026-07-31",
      "2026-08-14",
      "2026-08-31",
      "2026-09-15",
      "2026-09-30",
      "2026-10-15",
    ];
    await db.entries.bulkPut(
      days.map((d) => entry(d, 270000, "ACME PAYROLL", "cat-paycheck", "in")),
    );
    linkedApi();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/first-look");
    const payday = await screen.findByRole("region", { name: /Until payday|Next 30 days/ });
    // $2,700 twice a month = $5,400.00 a month
    await waitFor(() =>
      expect(payday).toHaveTextContent("$5,400.00 a month · paid twice: 15th and last day"),
    );
    await user.click(within(payday).getByRole("button", { name: "Use it as my pay" }));
    await waitFor(async () =>
      expect((await db.settings.get("pay"))?.value).toMatchObject({
        frequency: "semimonthly",
        days: [15, 31],
      }),
    );
  });

  it("an old due date reads as the last statement, with its date (owner, November 30, 2026)", async () => {
    // Plaid's sandbox card: a 2019 statement and a 2020 due date, still owed
    const db = await seed(450000);
    await db.card_details.update(CARD.id, {
      statement_date: "2019-12-17",
      due_date: "2020-01-15",
      last_payment_cents: null,
      last_payment_date: null,
    });
    linkedApi();
    renderApp("/first-look");
    const card = await screen.findByRole("region", { name: "Card ••3333" });
    expect(await within(card).findByText("Due")).toBeTruthy();
    expect(within(card).getByText(/^Last statement Dec 17, 2019/)).toBeTruthy();
    expect(within(card).queryByText(/By Jan 15/)).toBeNull();
  });

  it("is quiet: a moment never covers it with a toast", async () => {
    await seed(450000);
    linkedApi();
    renderApp("/first-look");
    await screen.findByRole("heading", { level: 1, name: "Your first look" });
    emitMoment("income_logged", { amount: "$1.00" }, "quiet-test");
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector(".moment-toast")).toBeNull();
  });

  it("money moved to savings elsewhere is asked about once on Heads up; one tap stops counting it", async () => {
    const db = await seed(450000);
    await db.entries.bulkPut(
      ["2026-08-16", "2026-09-16", "2026-10-16"].map((d, i) => ({
        ...entry(d, 40000, "TRANSFER TO SAVINGS 9876", "cat-shopping"),
        id: `sv${i}`,
        category_id: null,
        transfer_hint: true,
      })),
    );
    linkedApi();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/first-look");
    const ask = await screen.findByText(/moved to savings\?/);
    expect(ask.textContent).toContain("TRANSFER TO SAVINGS 9876");
    await user.click(screen.getByRole("button", { name: "Don't count it" }));
    expect(await screen.findByText(/not counted from now on/)).toBeTruthy();
    const rows = await db.entries.where("id").anyOf(["sv0", "sv1", "sv2"]).toArray();
    expect(rows.every((e) => e.is_transfer)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await db.entries.get("sv0"))?.is_transfer).toBe(false));
  });

  it("never says Short without the pay: it asks for the paycheck it found first", async () => {
    const db = await seed(20000); // little money, and no pay set yet
    linkedApi();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/first-look");
    const payday = await screen.findByRole("region", { name: /Until payday|Next 30 days/ });
    const use = await within(payday).findByRole("button", { name: "Use it as my pay" });
    // The month's total first (owner, November 30, 2026): $1,800 × 26 ÷ 12 = $3,900.00
    await waitFor(() => expect(payday).toHaveTextContent("$3,900.00 a month · paid every 2 weeks"));
    expect(within(payday).queryByText("Short")).toBeNull();
    await user.click(use);
    await waitFor(async () => expect(await db.settings.get("pay")).toBeTruthy());
    expect(await screen.findByRole("region", { name: "Until payday" })).toBeTruthy();
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Until payday" })).queryByRole("button", {
          name: "Use it as my pay",
        }),
      ).toBeNull(),
    );
  });
});
