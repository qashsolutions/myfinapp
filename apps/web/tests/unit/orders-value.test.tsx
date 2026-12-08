/**
 * Store orders made useful (December 8, 2026; docs/spec.md "Store orders"): where Amazon money
 * went by item, Amazon charges no order explains, returns with no refund in the bank, and things
 * bought again. Made-up orders and charges only.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type Entry,
  openDb,
  type RetailOrder,
  type StackdDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { isAmazonCharge, readIncoming, saveOrders } from "../../src/features/orders/orders.ts";
import { CHARGE_CHECKS_KEY } from "../../src/features/orders/useOrderInsights.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date(2026, 11, 15, 12, 0, 0);

let n = 0;
function row(
  date: string,
  cents: number,
  over: Partial<Entry> = {},
  words = "AMAZON.COM*AB12CD",
): Entry {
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
    ...over,
  };
}

function order(over: Partial<RetailOrder>): RetailOrder {
  return {
    id: "amazon:00000001",
    store: "amazon",
    ordered_on: "2026-12-01",
    total_cents: 1000,
    items: [{ name: "Made-up Thing", cents: null }],
    entry_id: null,
    returned: null,
    return_seen_on: null,
    created_at: "2026-12-14T12:00:00.000Z",
    updated_at: "2026-12-14T12:00:00.000Z",
    ...over,
  };
}

describe("store orders: what they tell you", () => {
  let db: StackdDb;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });
  afterEach(() => vi.useRealTimers());

  it("Amazon's cloud and card payments are never store charges", () => {
    expect(isAmazonCharge(row("2026-12-01", 1))).toBe(true);
    expect(isAmazonCharge(row("2026-12-01", 1, {}, "AMAZON WEB SERVICES AWS.AMAZON.CO"))).toBe(
      false,
    );
    expect(isAmazonCharge(row("2026-12-01", 1, {}, "AMAZON STORE CARD PAYMENT"))).toBe(false);
    expect(isAmazonCharge(row("2026-12-01", 1, {}, "AMZN Mktp US*2K4"))).toBe(true);
  });

  it("a return is kept once seen, counted from the first day seen", async () => {
    const incoming = {
      id: "amazon:0a1b2c3d",
      store: "amazon",
      ordered_on: "2026-12-03",
      total_cents: 2000,
      items: [{ name: "Made-up Desk Mat", cents: null }],
    };
    await saveOrders(db, readIncoming([{ ...incoming, returned: "started" }]));
    expect((await db.retail_orders.get("amazon:0a1b2c3d"))?.return_seen_on).toBe("2026-12-15");
    vi.setSystemTime(new Date(2026, 11, 17, 12));
    // a later page that no longer says it keeps the return and its first day
    await saveOrders(db, readIncoming([incoming]));
    const kept = await db.retail_orders.get("amazon:0a1b2c3d");
    expect(kept?.returned).toBe("started");
    expect(kept?.return_seen_on).toBe("2026-12-15");
    // anything else is no return
    expect(readIncoming([{ ...incoming, returned: "lost" }])[0]?.returned).toBeNull();
  });

  it("shows each card from the rules, and the person's answers stick", async () => {
    const paid = row("2026-11-03", 2000);
    const towels = row("2026-12-02", 1599);
    const stray = row("2026-12-10", 3499); // more than any order with room: no order for it
    const elsewhere = row("2026-12-11", 777, { account_id: "acct-other" }); // never checked
    await db.entries.bulkAdd([paid, towels, stray, elsewhere]);
    await db.retail_orders.bulkAdd([
      // returned on Dec 1, matched to its charge, no refund since: 14 days waiting
      order({
        id: "amazon:00000001",
        ordered_on: "2026-11-01",
        total_cents: 2000,
        items: [{ name: "Made-up Desk Mat", cents: null }],
        entry_id: paid.id,
        returned: "started",
        return_seen_on: "2026-12-01",
      }),
      // paper towels three times: the price up 23% (1300 -> 1599)
      order({
        id: "amazon:00000002",
        ordered_on: "2026-06-01",
        total_cents: 1300,
        items: [{ name: "Made-up Paper Towels, 12 Rolls", cents: null }],
      }),
      order({
        id: "amazon:00000003",
        ordered_on: "2026-09-01",
        total_cents: 1400,
        items: [{ name: "Made-up Paper Towels, 12 Rolls", cents: null }],
      }),
      order({
        id: "amazon:00000004",
        ordered_on: "2026-12-01",
        total_cents: 1599,
        items: [{ name: "Made-up Paper Towels, 12 Rolls", cents: null }],
        entry_id: towels.id,
      }),
      // two priced items: a book (Fun) and a cable (the charge's own category, Shopping)
      order({
        id: "amazon:00000005",
        ordered_on: "2026-12-05",
        total_cents: 3000,
        items: [
          { name: "Made-up Novel, Paperback", cents: 1000 },
          { name: "Made-up Cable", cents: 2000 },
        ],
      }),
    ]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/me/orders");

    const late = await screen.findByRole("group", { name: "Refunds to check" });
    expect(within(late).getByText("Late")).toBeInTheDocument();
    expect(within(late).getByText("Made-up Desk Mat")).toBeInTheDocument();
    expect(within(late).getByText(/14 days waiting/)).toBeInTheDocument();

    const review = screen.getByRole("group", { name: "Charges with no order" });
    expect(within(review).getByText("$34.99")).toBeInTheDocument();
    expect(within(review).queryByText("$7.77")).not.toBeInTheDocument();

    const where = screen.getByRole("group", { name: "Where your Amazon money went" });
    // The 90 days start Sep 17, so Sep 1 is out. Dec 5: the book to Fun, the cable has no
    // charge to take a category from, so unsorted; Dec 1's towels to Groceries by the item
    // words; Nov 1's desk mat takes its charge's Shopping.
    expect(within(where).getByText("$65.99 at Amazon, last 90 days.")).toBeInTheDocument();
    expect(
      within(where)
        .getByText(/^Shopping/)
        .closest("li"),
    ).toHaveTextContent("$20.00");
    expect(
      within(where)
        .getByText(/^Groceries/)
        .closest("li"),
    ).toHaveTextContent("$15.99");
    expect(within(where).getByText(/^Fun/).closest("li")).toHaveTextContent("$10.00");
    expect(
      within(where)
        .getByText(/^Not sorted/)
        .closest("li"),
    ).toHaveTextContent("$20.00");

    const again = screen.getByRole("group", { name: "Things you buy again" });
    expect(within(again).getByText("Made-up Paper Towels, 12 Rolls")).toBeInTheDocument();
    expect(within(again).getByText("3 times · $42.99 · price up 23%")).toBeInTheDocument();

    // Not mine: the plain steps, and it stays listed there; Mine after all clears it
    await user.click(within(review).getByRole("button", { name: "Not mine" }));
    await waitFor(() =>
      expect(within(review).getByText(/Call the number on your card/)).toBeInTheDocument(),
    );
    expect((await db.settings.get(CHARGE_CHECKS_KEY))?.value).toEqual({ [stray.id]: "not_mine" });
    await user.click(within(review).getByRole("button", { name: "Mine after all" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Charges with no order" })).toBeNull(),
    );

    // a refund in the bank settles the return
    await db.entries.add(row("2026-12-14", 2000, { direction: "in" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Refunds to check" })).toBeNull(),
    );
  });

  it("Got it puts a return aside for good", async () => {
    const paid = row("2026-11-03", 2000);
    await db.entries.add(paid);
    await db.retail_orders.add(
      order({ entry_id: paid.id, returned: "refunded", return_seen_on: "2026-12-01" }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/me/orders");
    const late = await screen.findByRole("group", { name: "Refunds to check" });
    await user.click(within(late).getByRole("button", { name: "Got it" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Refunds to check" })).toBeNull(),
    );
  });

  it("the summary: this month from the orders alone, More against last month's same days", async () => {
    await db.retail_orders.bulkAdd([
      order({ id: "amazon:00000001", ordered_on: "2026-10-20", total_cents: 4000 }),
      order({ id: "amazon:00000002", ordered_on: "2026-11-05", total_cents: 1500 }),
      order({ id: "amazon:00000003", ordered_on: "2026-11-25", total_cents: 9000 }),
      order({ id: "amazon:00000004", ordered_on: "2026-12-02", total_cents: 2500 }),
      order({ id: "amazon:00000005", ordered_on: "2026-12-14", total_cents: 1000 }),
    ]);
    renderApp("/me/orders");
    const card = await screen.findByRole("group", { name: "Amazon this month" });
    // Dec 1-15: $35.00 against Nov 1-15: $15.00; Nov is covered whole (first order Oct 20)
    expect(within(card).getByText("More")).toBeInTheDocument();
    expect(card).toHaveTextContent("$35.00 this month");
    expect(card).toHaveTextContent("2 orders. $20.00 more than last month so far.");
    // Usual from whole months only: November ($105.00); October started mid-month
    expect(card).toHaveTextContent("Usual $105.00 a month");
    expect(within(card).getByRole("img")).toHaveAccessibleName(/Dec 2026 \$35\.00/);
  });

  it("each month's bar says its amount in whole dollars; an empty month says nothing", async () => {
    await db.retail_orders.bulkAdd([
      order({ id: "amazon:00000001", ordered_on: "2026-10-20", total_cents: 4049 }),
      order({ id: "amazon:00000002", ordered_on: "2026-11-05", total_cents: 10550 }),
      order({ id: "amazon:00000003", ordered_on: "2026-12-02", total_cents: 3500 }),
    ]);
    renderApp("/me/orders");
    const card = await screen.findByRole("group", { name: "Amazon this month" });
    const amounts = [...card.querySelectorAll(".usual-bars__value")].map((e) => e.textContent);
    // Jul, Aug, Sep empty; Oct $40.49, Nov $105.50, Dec $35.00
    expect(amounts).toEqual(["", "", "", "$40", "$106", "$35"]);
  });

  it("the summary says nothing to compare until last month is covered whole", async () => {
    await db.retail_orders.add(order({ ordered_on: "2026-11-10", total_cents: 1200 }));
    renderApp("/me/orders");
    const card = await screen.findByRole("group", { name: "Amazon this month" });
    expect(within(card).getByText("Spent")).toBeInTheDocument();
    expect(card).toHaveTextContent("$0.00 this month");
    expect(card).toHaveTextContent("0 orders.");
    expect(card).toHaveTextContent("Usual shows after one whole month of orders.");
  });

  it("with no orders, no card and no Insights card", async () => {
    renderApp("/insights");
    await screen.findByRole("heading", { name: "Insights" });
    expect(screen.queryByText("Store orders")).toBeNull();
  });
});

describe("store orders: nothing unreadable stops the screen (invariant 138)", () => {
  let db: StackdDb;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });
  afterEach(() => vi.useRealTimers());

  it("orders whose totals together pass what the engine holds still leave the other cards", async () => {
    const paid = row("2026-11-03", 2000);
    await db.entries.add(paid);
    const huge = Number.MAX_SAFE_INTEGER;
    await db.retail_orders.bulkAdd([
      order({ id: "amazon:0000000a", ordered_on: "2026-12-01", total_cents: huge }),
      order({ id: "amazon:0000000b", ordered_on: "2026-12-02", total_cents: huge }),
      order({
        id: "amazon:0000000c",
        ordered_on: "2026-11-01",
        total_cents: 2000,
        items: [{ name: "Made-up Desk Mat <script>x</script>", cents: null }],
        entry_id: paid.id,
        returned: "started",
        return_seen_on: "2026-12-01",
      }),
    ]);
    renderApp("/me/orders");
    const late = await screen.findByRole("group", { name: "Refunds to check" });
    expect(within(late).getByText("Made-up Desk Mat <script>x</script>")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Where your Amazon money went" })).toBeNull();
    expect(screen.getByRole("group", { name: "Your store orders" })).toHaveTextContent("3 orders");
  });
});
