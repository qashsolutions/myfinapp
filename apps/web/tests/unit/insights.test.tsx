/**
 * Fast-follow 8 insights on screen: safe to spend (Home and Next 30 days), bigger months
 * ahead, running higher than usual and spending by account (Money in & out), and the
 * consolidation what-if (Bills → Debt payoff). The arithmetic is golden-tested in both
 * engines; these check the wiring, the wording and that nothing leaves the device.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, type RecurringSeries, seedDefaults } from "../../src/data/db.ts";
import { type FakeApi, installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");
const STAMP = "2026-10-01T00:00:00Z";

function entry(
  id: string,
  date: string,
  cents: number,
  category: string | null,
  account = "acct-cash",
  direction: "in" | "out" = "out",
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: account,
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

function series(
  id: string,
  label: string,
  kind: "bill" | "income",
  cents: number,
  interval: RecurringSeries["interval"],
  next: string,
): RecurringSeries {
  return {
    id,
    payee: label.toUpperCase(),
    label,
    kind,
    expected_cents: cents,
    interval,
    next_date: next,
    status: "confirmed",
    source: "manual",
    account_id: "acct-cash",
    created_at: STAMP,
    updated_at: STAMP,
  };
}

/** Leak check: no request from these screens carries an amount or a merchant. */
function noMoneyLeft(api: FakeApi) {
  for (const c of api.calls) {
    expect(JSON.stringify(c.body ?? {})).not.toMatch(/cents|amount|merchant|GEICO|Dining/i);
  }
}

describe("insights (fast-follow 8)", () => {
  let api: FakeApi;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    api = installFakeApi({ session: readySession() });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows safe to spend through the next pay period and the bigger months ahead", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.add(entry("Corner Market", "2026-10-08", 4500, "cat-groceries"));
    await db.balance_anchors.add({
      id: "anchor-1",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 210000,
      source: "statement",
      created_at: STAMP,
    });
    await db.recurring_series.bulkAdd([
      series("s-pay", "Paycheck", "income", 240000, "biweekly", "2026-10-16"),
      series("s-rent", "Rent", "bill", 165000, "monthly", "2026-10-25"),
      series("s-geico", "Geico", "bill", 78000, "quarterly", "2026-11-15"),
    ]);

    renderApp("/forecast");
    const chart = await screen.findByRole("region", { name: "Estimated balance" });
    // Paid Oct 16 and Oct 30: the window runs through the day before the payday after next, so
    // rent on Oct 25 is inside it (invariant 53): 2,100 − 45 = 2,055 today is the lowest point.
    await waitFor(() =>
      expect(chart).toHaveTextContent(
        "Safe to spend until Oct 30: $2,055.00. That's about $102.75 a day.",
      ),
    );
    expect(chart).toHaveTextContent("Your usual spending is already counted.");
    // No cushion yet: one short ask, opening the cushion sheet (round 8)
    expect(chart).toHaveTextContent("No cushion set.");
    fireEvent.click(within(chart).getByRole("button", { name: "Set one" }));
    expect(await screen.findByRole("dialog", { name: "Your cushion" })).toBeInTheDocument();

    const bigger = await screen.findByRole("region", { name: "Bigger months ahead" });
    // Oct and Nov inclusive: round_div(78000, 2) = 39000
    expect(bigger).toHaveTextContent("Geico · $780.00");
    expect(bigger).toHaveTextContent("every 3 months, next Nov 15");
    expect(bigger).toHaveTextContent("Set aside $390.00 a month");

    renderApp("/");
    const home = await screen.findByRole("region", { name: "Next 30 days" });
    await waitFor(() => expect(home).toHaveTextContent(/\$[\d,]+\.\d\d a day to spend/));
    expect(home).toHaveTextContent("Through next pay period, to Oct 30, after bills");
    noMoneyLeft(api);
  });

  it("two days of a first month are never usual: rent is not running higher than $0 (invariant 51)", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      entry("Dining Sep", "2026-09-29", 2000, "cat-dining"),
      entry("Groceries Sep", "2026-09-30", 3000, "cat-groceries"),
      entry("Rent Oct", "2026-10-01", 180000, "cat-rent"),
      entry("Dining Oct", "2026-10-05", 4000, "cat-dining"),
    ]);
    renderApp("/money");
    await screen.findByRole("group", { name: "This month" });
    await screen.findByText(/First full month here, nothing to compare yet/);
    expect(screen.queryByRole("region", { name: "Running higher than usual" })).toBeNull();
    const stored = await waitFor(async () => {
      const row = await db.computed_results.get("vs_usual:2026-10-10");
      expect(row).toBeDefined();
      return row;
    });
    expect(stored?.payload).toEqual({ months_used: 0, flagged: [] });
  });

  it("flags categories running higher than usual and splits spending by account", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.add({
      id: "acct-card",
      label: "Visa",
      type: "credit_card",
      last4: "1234",
      institution: null,
      currency: "USD",
      created_at: STAMP,
    });
    await db.entries.bulkAdd([
      entry("Dining Oct", "2026-10-03", 9000, "cat-dining", "acct-card"),
      entry("Groceries Oct", "2026-10-04", 5000, "cat-groceries"),
      entry("Dining Sep", "2026-09-05", 2000, "cat-dining"),
      entry("Dining Aug", "2026-08-01", 2000, "cat-dining"), // August is whole (invariant 51)
    ]);
    renderApp("/money");
    const higher = await screen.findByRole("region", { name: "Running higher than usual" });
    // usual = round_div(2000 + 2000, 2) = 2000; increase 7000
    expect(higher).toHaveTextContent("Dining");
    expect(higher).toHaveTextContent("$90.00 so far, usually about $20.00 by now");
    expect(higher).toHaveTextContent("+$70.00");
    expect(higher).toHaveTextContent(
      "Compared with the same days before. That's your last 2 months",
    );

    const byAccount = screen.getByRole("region", { name: "Spending by account" });
    const rows = within(byAccount).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Visa.*\$90\.00/),
      expect.stringMatching(/Cash.*\$50\.00/),
    ]);
    noMoneyLeft(api);
  });

  it("investing above usual is a plus, never 'try spending less' (December 15, 2026)", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      entry("Invest Oct", "2026-10-03", 160000, "cat-investing"),
      entry("Invest Sep", "2026-09-03", 25000, "cat-investing"),
      entry("Invest Aug", "2026-08-03", 25000, "cat-investing"),
      entry("Dining Oct", "2026-10-03", 9000, "cat-dining"),
      entry("Dining Sep", "2026-09-05", 2000, "cat-dining"),
      entry("Dining Aug", "2026-08-01", 2000, "cat-dining"),
    ]);
    renderApp("/money");
    const higher = await screen.findByRole("region", { name: "Running higher than usual" });
    expect(higher).toHaveTextContent("Dining");
    expect(higher).not.toHaveTextContent("Investing");

    renderApp("/your-money");
    const watch = await screen.findByRole("group", { name: "Watch out" }, { timeout: 5000 });
    expect(watch).not.toHaveTextContent("Investing is above usual");
    const good = await screen.findByRole("group", { name: "Going well" });
    // usual = round_div(25000 + 25000, 2) = 25000; up 135000
    expect(good).toHaveTextContent("Investing up $1,350.00 on usual.");
    noMoneyLeft(api);
  });

  it("compares moving card balances with paying them as they are, without naming any lender", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.debts.add({
      id: "d-card",
      label: "Card",
      balance_cents: 100000,
      apr_bps: 2400,
      min_payment_cents: 2500,
      created_at: STAMP,
      updated_at: STAMP,
    });
    const user = userEvent.setup();
    renderApp("/bills");
    await user.click(await screen.findByRole("radio", { name: "Debt payoff" }));
    const calc = await screen.findByRole("region", { name: "What if I moved these balances?" });
    // Closed until asked for (November 30, 2026)
    expect(within(calc).queryByLabelText("Monthly payment")).toBeNull();
    await user.click(within(calc).getByRole("button", { name: "Compare an offer" }));
    // Never a dead button: Compare with no rate says so and focuses it
    await user.click(within(calc).getByRole("button", { name: "Compare" }));
    expect(await within(calc).findByRole("alert")).toHaveTextContent(
      "Enter the rate after any intro period.",
    );
    expect(within(calc).getByLabelText("Rate after any intro period (APR %)")).toHaveFocus();
    const type = async (label: string, value: string) => {
      const input = within(calc).getByLabelText(label);
      await user.clear(input);
      await user.type(input, value);
    };
    await type("Rate after any intro period (APR %)", "22");
    await type("Transfer or setup fee (%)", "3");
    await type("Intro months (0 if none)", "12");
    await type("Intro rate (APR %)", "0");
    await type("Monthly payment", "500");
    await user.click(within(calc).getByRole("button", { name: "Compare" }));
    // the bills.consolidation golden: 3 months either way, $31.01 interest today vs a $30 fee
    const result = await within(calc).findByRole("status", { name: "Comparison" });
    expect(result).toHaveTextContent("As they are3 months · $31.01 interest");
    expect(result).toHaveTextContent("3 months · $30.00 interest and fees");
    expect(result).toHaveTextContent("Moving would cost $1.01 less.");
    expect(calc).toHaveTextContent("not advice or an offer");

    await type("Monthly payment", "20");
    await user.click(within(calc).getByRole("button", { name: "Compare" }));
    expect(await within(calc).findByRole("alert")).toHaveTextContent(
      "The monthly payment must cover your minimums, $25.00.",
    );
    noMoneyLeft(api);
  });
});
