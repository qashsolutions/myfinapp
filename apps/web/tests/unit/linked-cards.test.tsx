import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildInputs } from "../../src/data/alertSchedule.ts";
import { type Account, type CardDetail, openDb, seedDefaults } from "../../src/data/db.ts";
import { pullCards, syncConnection } from "../../src/features/linking/sync.ts";
import { momentsLog } from "../../src/moments/bus.ts";
import { installFakeApi, privateBilling, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const NOW = new Date("2026-10-12T12:00:00");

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

const FACTS: Omit<CardDetail, "account_id" | "updated_at"> = {
  statement_balance_cents: 41200,
  statement_date: "2026-10-01",
  due_date: "2026-10-28",
  minimum_cents: 2500,
  last_payment_cents: 16837,
  last_payment_date: "2026-09-16",
  limit_cents: 200000,
  apr_bps: 2499,
  is_overdue: false,
};

function connected() {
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
  return api;
}

async function seed(facts: Partial<CardDetail> = {}) {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.put(CARD);
  await db.card_details.put({
    ...FACTS,
    ...facts,
    account_id: CARD.id,
    updated_at: NOW.toISOString(),
  });
  // Weekly pay from Oct 15: paydays Oct 15 and Oct 22 fall before the Oct 28 due date.
  await db.settings.put({
    key: "pay",
    value: {
      amount_cents: 100000,
      frequency: "weekly",
      next_payday: "2026-10-15",
      monthly_cents: 433333,
    },
    updated_at: NOW.toISOString(),
  });
  return db;
}

async function openDebtTab() {
  const user = userEvent.setup();
  renderApp("/bills");
  await user.click(await screen.findByRole("radio", { name: "Debt payoff" }));
  return screen.findByRole("article", { name: "Card ••3333" });
}

describe("linked card details (chunk 3.5)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    momentsLog.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("a sync pulls the card's facts onto the device, keyed by the device account", async () => {
    const db = openDb("u1");
    await db.accounts.put(CARD);
    const api = connected();
    api.linking.cards.bc1 = [{ account_id: "acc-cc", ...FACTS }];
    await syncConnection(db, "bc1", NOW);
    expect(await db.card_details.get("acct-cc")).toMatchObject({
      statement_balance_cents: 41200,
      due_date: "2026-10-28",
      apr_bps: 2499,
    });
    const call = api.calls.find((c) => c.path === "/api/linking/bc1/cards");
    expect(call?.body ?? {}).toEqual({}); // nothing goes up but the connection id
  });

  it("shows balance, due countdown, limit used, minimum, APR and the payday split", async () => {
    await seed();
    connected();
    const card = await openDebtTab();
    const c = within(card);
    // The bank's last statement, said with its date, so it never reads as today's balance (owner,
    // November 30, 2026)
    expect(card.querySelector(".card-facts__balance")?.textContent).toBe(
      "$412.00Last statement Oct 1 · due Oct 28",
    );
    expect(c.getByText("Due in 16 days")).toBeTruthy();
    // 41,200 / 200,000 = 2060 bps -> 21%
    expect(await c.findByRole("progressbar", { name: "Card ••3333 limit used" })).toHaveAttribute(
      "aria-valuetext",
      "21% of $2,000.00 limit",
    );
    expect(c.getByText("$25.00")).toBeTruthy();
    expect(c.getByText("24.99%")).toBeTruthy();
    expect(c.getByText(/Pay \$412\.00 by .*Oct.* 28 to clear the statement\./)).toBeTruthy();
    const split = c.getByRole("list", { name: "Split across your paydays" });
    expect(within(split).getAllByText("$206.00")).toHaveLength(2);
  });

  it("a statement paid in full says so and celebrates once", async () => {
    await seed({ last_payment_cents: 41200, last_payment_date: "2026-10-05" });
    connected();
    const card = await openDebtTab();
    expect(await within(card).findByText("Paid in full. Nice.")).toBeTruthy();
    await waitFor(() => expect(momentsLog.some((m) => m.type === "card_paid")).toBe(true));
  });

  it("the due date joins the reminder schedule as an upcoming bill, and a paid card does not", async () => {
    const db = await seed();
    const base = {
      nowLocal: "2026-10-12T12:00",
      asOf: "2026-10-12",
      upcoming: null,
      projection: null,
      challenges: [],
      goals: [],
      milestonesReached: [],
      prefs: {},
    };
    const inputs = await buildInputs(db, base as never);
    expect(inputs.upcoming).toEqual([
      { series_id: "card-acct-cc", date: "2026-10-28", kind: "bill", matched: false },
    ]);
    await db.card_details.update("acct-cc", {
      last_payment_cents: 41200,
      last_payment_date: "2026-10-05",
    });
    expect((await buildInputs(db, base as never)).upcoming).toEqual([]);
  });

  it("a bank's long official card name reads as Card, like Linked banks (round 6, finding a)", async () => {
    connected();
    const db = await seed();
    await db.accounts.update(CARD.id, {
      label: "Plaid Diamond 12.5% APR Interest Credit Card",
    });
    const card = await openDebtTab();
    expect(card).toHaveTextContent("Card ••3333");
    expect(screen.queryByText(/Plaid Diamond/)).toBeNull();
  });

  it("a card that is no longer linked is not shown", async () => {
    const db = await seed();
    await db.accounts.put({ ...CARD, linked: null });
    connected();
    const user = userEvent.setup();
    renderApp("/bills");
    await user.click(await screen.findByRole("radio", { name: "Debt payoff" }));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("heading", { name: "Your cards" })).toBeNull();
  });
});

// Found by the timeline evaluation (November 29, 2026): a card paid in full every month was a
// debt in the payoff plan ("Stalled", "Debt-free 2038") and wore "Past due" beside "Paid in full".
describe("a card paid in full isn't debt (owner, November 29, 2026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T12:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  const entry = (id: string, date: string, direction: "in" | "out", cents: number) => ({
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: direction === "in" ? "PAYMENT THANK YOU" : "SHOP",
    clean_description: direction === "in" ? "PAYMENT THANK YOU" : "SHOP",
    raw_description: null,
    category_id: null,
    account_id: CARD.id,
    source: "linked" as const,
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  });

  /** Statement Nov 1 ($800) paid in full Nov 22; $350 owed now, all charged since Nov 1. */
  async function transactor(carriedRest = false) {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.put(CARD);
    await db.entries.bulkPut([
      entry("c1", "2026-10-20", "out", 50000),
      entry("c2", "2026-10-28", "out", 30000),
      entry("c3", "2026-11-05", "out", 20000),
      entry("c4", "2026-11-18", "out", 10000),
      entry("p1", "2026-11-22", "in", carriedRest ? 2500 : 80000),
      entry("c5", "2026-11-25", "out", 5000),
    ]);
    await db.balance_anchors.put({
      id: "a-cc",
      account_id: CARD.id,
      as_of: "2026-11-28",
      balance_cents: carriedRest ? -112500 : -35000,
      source: "linked",
      created_at: "2026-11-28T12:00:00Z",
    });
    const api = connected();
    api.linking.cards.bc1 = [
      {
        account_id: "acc-cc",
        ...FACTS,
        statement_balance_cents: 80000,
        statement_date: "2026-11-01",
        due_date: "2026-11-25",
        last_payment_cents: carriedRest ? 2500 : 80000,
        last_payment_date: "2026-11-22",
      },
    ];
    return { db, api };
  }

  it("the sync works out paid in full, and the plan leaves the card out", async () => {
    const { db } = await transactor();
    await pullCards(db, "bc1", new Date("2026-11-28T12:00:00"));
    expect((await db.card_details.get(CARD.id))?.carried).toBe("paid_in_full");
    renderApp("/bills?tab=debt");
    expect(
      await screen.findByRole("button", { name: "Card ••3333, paid in full, not a debt" }),
    ).toBeTruthy();
    expect(screen.queryByText("Stalled")).toBeNull();
    // Paid, so never "Past due", though the due date has passed.
    const card = await screen.findByRole("article", { name: "Card ••3333" });
    expect(within(card).queryByText("Past due")).toBeNull();
    expect(within(card).getByText("Paid", { selector: ".sk-chip" })).toBeTruthy();
  });

  it("Your path counts a card paid in full as no debt, like the plan (invariant 102)", async () => {
    // Found November 30, 2026: Path said "$350.00 left" from Net worth's owed balance while
    // Debt payoff and What if said there was no debt.
    const { db } = await transactor();
    await pullCards(db, "bc1", new Date("2026-11-28T12:00:00"));
    renderApp("/path");
    const step = (await screen.findByText("Debts gone, except the home")).closest(
      "li",
    ) as HTMLElement;
    await waitFor(() => expect(step).not.toHaveTextContent("Add"));
    expect(step).not.toHaveTextContent("$350.00 left");
  });

  it("What if with only a card paid in full: opens on Spend less and says why there's no debt", async () => {
    const user = userEvent.setup();
    const { db } = await transactor();
    await pullCards(db, "bc1", new Date("2026-11-28T12:00:00"));
    renderApp("/what-if");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Spend less" })).toBeChecked());
    await user.click(screen.getByRole("radio", { name: "One loan" }));
    expect(await screen.findByText("No debt to try. Your card is paid in full.")).toBeTruthy();
    // Picking One loan by hand stays there
    expect(screen.getByRole("radio", { name: "One loan" })).toBeChecked();
  });

  it("Your path still counts a card carrying a balance", async () => {
    const { db } = await transactor(true);
    await pullCards(db, "bc1", new Date("2026-11-28T12:00:00"));
    renderApp("/path");
    const step = (await screen.findByText("Debts gone, except the home")).closest(
      "li",
    ) as HTMLElement;
    await waitFor(() => expect(step).toHaveTextContent("$1,125.00 left"));
  });

  it("a card with nothing owed now reads Clear on Debt payoff (owner, November 30, 2026)", async () => {
    const { db } = await transactor();
    await pullCards(db, "bc1", new Date("2026-11-28T12:00:00"));
    await db.balance_anchors.update("a-cc", { balance_cents: 0 });
    renderApp("/bills?tab=debt");
    const card = await screen.findByRole("article", { name: "Card ••3333" });
    await waitFor(() =>
      expect(within(card).getByText("Clear", { selector: ".sk-chip" })).toBeTruthy(),
    );
    expect(within(card).queryByText("Paid", { selector: ".sk-chip" })).toBeNull();
  });

  it("a card carrying a balance stays in the plan", async () => {
    const { db } = await transactor(true);
    await pullCards(db, "bc1", new Date("2026-11-28T12:00:00"));
    expect((await db.card_details.get(CARD.id))?.carried).toBe("carried");
    renderApp("/bills?tab=debt");
    expect(await screen.findByRole("button", { name: /Card ••3333, .*rank 1/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /paid in full, not a debt/ })).toBeNull();
  });
});
