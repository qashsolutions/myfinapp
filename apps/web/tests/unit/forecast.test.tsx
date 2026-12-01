import { RULES_VERSION } from "@stackd/rules";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

function entry(
  id: string,
  date: string,
  cents: number,
  merchant: string,
  direction: "in" | "out" = "out",
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: null,
    category_id: direction === "out" ? "cat-dining" : null,
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  };
}

async function seedHistory(withAnchor: boolean) {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    entry("n1", "2026-07-14", 1549, "Netflix.com"),
    entry("n2", "2026-08-14", 1549, "Netflix.com"),
    entry("n3", "2026-09-14", 1549, "Netflix.com"),
    entry("r1", "2026-07-25", 165000, "Rent"),
    entry("r2", "2026-08-25", 165000, "Rent"),
    entry("r3", "2026-09-25", 165000, "Rent"),
    entry("g1", "2026-07-20", 3000, "Gym"),
    entry("g2", "2026-08-20", 3000, "Gym"),
    entry("g3", "2026-09-20", 3000, "Gym"),
    entry("p1", "2026-09-04", 240000, "ACME PAYROLL", "in"),
    entry("p2", "2026-09-18", 240000, "ACME PAYROLL", "in"),
    entry("p3", "2026-10-02", 240000, "ACME PAYROLL", "in"),
    entry("x1", "2026-10-08", 4500, "Corner Market"),
    entry("x2", "2026-09-10", 27000, "Shoes"),
  ]);
  if (withAnchor) {
    await db.balance_anchors.add({
      id: "anchor-1",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 210000,
      source: "statement",
      created_at: "2026-10-05T00:00:00Z",
    });
  }
  return db;
}

describe("Upcoming + forecast", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a balance from a linked bank says the bank and when it synced (invariant 64)", async () => {
    const db = await seedHistory(false);
    await db.accounts.update("acct-cash", {
      institution: "First Platypus Bank",
      linked: { connection_id: "c1", account_id: "pa1" },
    });
    await db.balance_anchors.add({
      id: "lnk-bal-acct-cash-2026-10-10",
      account_id: "acct-cash",
      as_of: "2026-10-10",
      balance_cents: 210000,
      source: "linked",
      created_at: new Date("2026-10-10T09:00:00").toISOString(),
    });
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const how = await screen.findByText(/^Starting balance/);
    expect(how).toHaveTextContent(
      "Starting balance (from First Platypus Bank · synced 3 hr ago, plus 0 entries since)",
    );
    expect(how).not.toHaveTextContent("entered");
  });

  it("shows bills and paydays on a calendar, and a day's items and balance when tapped", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const db = await seedHistory(true);
    const base = { source: "manual" as const, account_id: null, status: "confirmed" as const };
    const stamp = "2026-10-01T00:00:00Z";
    await db.recurring_series.bulkAdd([
      {
        ...base,
        id: "s-rent",
        payee: "RENT",
        label: "Rent",
        kind: "bill",
        expected_cents: 165000,
        interval: "monthly",
        next_date: "2026-10-25",
        created_at: stamp,
        updated_at: stamp,
      },
      {
        ...base,
        id: "s-pay",
        payee: "ACME PAYROLL",
        label: "Acme payroll",
        kind: "income",
        expected_cents: 240000,
        interval: "biweekly",
        next_date: "2026-10-16",
        created_at: stamp,
        updated_at: stamp,
      },
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const upcoming = await screen.findByRole("region", { name: "Upcoming" });
    await user.click(await within(upcoming).findByRole("radio", { name: "Calendar" }));
    expect(localStorage.getItem("stackd.upcoming.view")).toBe("calendar");
    const grid = within(upcoming).getByRole("table");
    const rent = within(grid).getByRole("button", {
      name: /^Oct 25: Rent −\$1,650\.00, estimated balance/,
    });
    expect(
      within(grid).getByRole("button", { name: /^Oct 16: Acme payroll \+\$2,400\.00/ }),
    ).toBeInTheDocument();
    expect(
      within(grid).getByRole("button", { name: /^Oct 11, nothing due|^Oct 11: estimated balance/ }),
    ).toBeInTheDocument();
    await user.click(rent);
    expect(rent).toHaveAttribute("aria-pressed", "true");
    expect(within(upcoming).getByText(/left that day/)).toBeInTheDocument();
    expect(within(upcoming).getByText("Rent")).toBeInTheDocument();
  });

  // Invariant 105 (November 29, 2026; found testing Connected in the browser): paying your own
  // card is moving money, so it's never offered as a bill, even when its rows were sorted.
  it("a monthly payment to my own card is never offered as a bill", async () => {
    const db = await seedHistory(true);
    await db.accounts.add({
      id: "acct-card",
      label: "Card",
      type: "credit_card",
      last4: "3333",
      institution: null,
      currency: "USD",
      created_at: "2026-07-01T00:00:00Z",
    });
    await db.entries.bulkAdd(
      ["2026-07-11", "2026-08-11", "2026-09-11"].map((date, i) => ({
        ...entry(`cc${i}`, date, 2500, "CREDIT CARD 3333 PAYMENT *//"),
        category_id: "cat-debt-payoff",
      })),
    );
    installFakeApi({ session: readySession() });
    renderApp("/bills");
    await screen.findByRole("region", { name: "Suggestion: Rent" });
    expect(screen.queryByRole("region", { name: /Suggestion: CREDIT CARD 3333/ })).toBeNull();
  });

  it("Bills leads with what it found: bills ticked, Select all, one Confirm", async () => {
    // Owner, November 30, 2026: "we don't want a user to say 'yes, it's a bill' one after
    // another 10+ times ... a checkbox at the top that selects all". $15.49 + $1,650.00 +
    // $30.00 = $1,695.49 a month.
    const user = userEvent.setup();
    const db = await seedHistory(true);
    installFakeApi({ session: readySession() });
    renderApp("/bills");
    const found = await screen.findByRole("region", { name: "Found in your history" });
    await waitFor(() => expect(found).toHaveTextContent("3 bills · $1,695.49 a month · pay found"));
    expect(within(found).getAllByRole("region", { name: /^Suggestion: / })).toHaveLength(4);
    // Monthly bills start ticked; pay starts unticked (it's set with "Use it as my pay")
    expect(within(found).getByRole("checkbox", { name: "Rent is a bill" })).toBeChecked();
    expect(
      within(found).getByRole("checkbox", { name: "Acme Payroll is income" }),
    ).not.toBeChecked();
    const all = within(found).getByRole("checkbox", { name: "Select all" });
    expect(all).not.toBeChecked();
    expect((all as HTMLInputElement).indeterminate).toBe(true);
    // Never a dead button: with nothing ticked, Confirm says so
    await user.click(all); // all on
    await user.click(all); // all off
    await user.click(within(found).getByRole("button", { name: "Confirm" }));
    expect(await within(found).findByRole("alert")).toHaveTextContent("Tick at least one");
    await user.click(within(found).getByRole("checkbox", { name: "Rent is a bill" }));
    await user.click(within(found).getByRole("checkbox", { name: "Netflix.com is a bill" }));
    await user.click(within(found).getByRole("checkbox", { name: "Gym is a bill" }));
    await user.click(within(found).getByRole("button", { name: "Confirm 3" }));
    await waitFor(async () =>
      expect((await db.recurring_series.toArray()).map((r) => r.label).sort()).toEqual([
        "Gym",
        "Netflix.com",
        "Rent",
      ]),
    );
  });

  it("suggests recurring payees, confirms bills and income, adds one by hand, then forecasts 30 days", async () => {
    const user = userEvent.setup();
    const db = await seedHistory(true);
    installFakeApi({ session: readySession() });
    renderApp("/bills");
    await screen.findByRole("navigation", { name: "Primary" });

    const rent = await screen.findByRole("region", { name: "Suggestion: Rent" });
    // One compact row (November 30, 2026): the name, then amount · how often · next date
    expect(rent).toHaveTextContent("Rent$1,650.00 · monthly · next Oct 25");
    const pay = await screen.findByRole("region", { name: "Suggestion: Acme Payroll" });
    expect(pay).toHaveTextContent("$2,400.00 · every 2 weeks");
    // ✕ dismisses one for good, and a tick the person changed stays as they left it
    await user.click(within(pay).getByRole("checkbox", { name: "Acme Payroll is income" }));
    const gym = await screen.findByRole("region", { name: "Suggestion: Gym" });
    await user.click(within(gym).getByRole("button", { name: "Not a bill" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Suggestion: Gym" })).toBeNull(),
    );
    expect(within(pay).getByRole("checkbox", { name: "Acme Payroll is income" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Confirm 3" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: /Suggestion:/ })).toBeNull());

    const list = await screen.findByRole("list", { name: "Bills and income" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Netflix.com");

    // Add a bill by hand
    await user.click(screen.getByRole("button", { name: "+ Add" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a bill or income" });
    await user.type(within(sheet).getByLabelText("Name"), "Car insurance");
    await user.type(within(sheet).getByLabelText("Amount"), "180");
    fireEvent.change(within(sheet).getByLabelText("Next date"), {
      target: { value: "2026-10-14" },
    });
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(4));

    const series = await db.recurring_series.toArray();
    expect(series.filter((s) => s.status === "confirmed")).toHaveLength(4);
    expect(series.find((s) => s.payee === "GYM")?.status).toBe("dismissed");
    expect(series.find((s) => s.payee === "CAR INSURANCE")).toMatchObject({
      source: "manual",
      expected_cents: 18000,
      next_date: "2026-10-14",
    });
    const flagged = (await db.entries.filter((e) => e.is_recurring).toArray())
      .map((e) => e.id)
      .sort();
    expect(flagged).toEqual(["n1", "n2", "n3", "p1", "p2", "p3", "r1", "r2", "r3"]);

    // The forecast: start $2,055.00 (anchor $2,100 on Oct 5 − $45 since), $4.55 a day
    // (non-recurring $405 over the 89 days of history, Jul 14 – Oct 10: 455.06¢ → 455¢; owner
    // decision October 29, 2026), Netflix + car insurance Oct 14, pay Oct 16 and 30, rent Oct 25.
    // Lowest on Oct 15, 5 days out: $2,055.00 − 5 × $4.55 − $195.49 = $1,836.76
    await user.click(screen.getByRole("link", { name: "Back" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Next 30 days" }),
    ).toBeInTheDocument();
    // Said once, by the status card (round 8: the line under the chart only repeated it)
    const status = await screen.findByRole("region", { name: "Covered" });
    await waitFor(() => expect(status).toHaveTextContent("Lowest $1,836.76 on Oct 15"));
    expect(screen.queryByText("Lowest $1,836.76 · Oct 15")).toBeNull();
    expect(screen.queryByRole("region", { name: "Shortfall" })).toBeNull();
    const upcoming = screen.getByRole("region", { name: "Upcoming" });
    const rows = within(upcoming)
      .getAllByText(/Bill · |Income · /)
      .map((el) => el.parentElement?.parentElement?.textContent ?? "");
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain("Oct 14");
    expect(rows[0]).toContain("Car insurance");
    expect(rows[1]).toContain("Netflix.com");
    expect(rows[2]).toContain("Oct 16");
    expect(rows[2]).toContain("Acme Payroll");
    expect(rows[2]).toContain("$2,400.00");
    expect(rows[3]).toContain("Rent");
    expect(rows[3]).toContain("$1,650.00");
    expect(rows[4]).toContain("Oct 30");
    expect(screen.getByRole("img", { name: /Lowest \$1,836\.76 on Oct 15/ })).toBeInTheDocument();
    const stored = await db.forecasts.get("2026-10-10");
    expect(stored).toMatchObject({
      lowest_cents: 183676,
      lowest_date: "2026-10-15",
      shortfall: false,
      rules_version: RULES_VERSION,
    });

    // A $2,500 buffer: today's $2,055 is already under it, and the dip is $663.24 below ($2,500 − $1,836.76)
    await user.click(screen.getByRole("button", { name: "Cushion $0.00" }));
    const buffer = await screen.findByRole("dialog", { name: "Your cushion" });
    await user.type(within(buffer).getByLabelText("Cushion"), "2500");
    await user.click(within(buffer).getByRole("button", { name: "Save cushion" }));
    const warn = await screen.findByRole("region", { name: "Shortfall" });
    // Each number with its own date: first under the buffer Oct 10, deepest Oct 15
    expect(warn).toHaveTextContent("Below your cushion from Oct 10. Short up to $663.24 by Oct 15");
  });

  it("asks for a balance when there is no anchor, then for pay before saying covered or short; Home too", async () => {
    const user = userEvent.setup();
    const db = await seedHistory(false);
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    await screen.findByRole("navigation", { name: "Primary" });
    const ask = await screen.findByRole("region", { name: "Balance needed" });
    expect(screen.queryByRole("region", { name: "Estimated balance" })).toBeNull();
    await user.click(within(ask).getByRole("button", { name: "Enter a balance" }));
    const sheet = await screen.findByRole("dialog", { name: /Balance in/ });
    await user.type(within(sheet).getByLabelText("Balance"), "2,000");
    await user.click(within(sheet).getByRole("button", { name: "Save balance" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Estimated balance" })).toBeInTheDocument(),
    );
    // No pay known (none set, no income confirmed): nothing is called covered or short; it asks
    // for pay first (December 1, 2026, found on a linked account: a large shortfall with no
    // paychecks counted). The balance line is still drawn.
    const first = await screen.findByRole("region", { name: "Pay first" });
    expect(first).toHaveTextContent("Add your pay to look ahead.");
    expect(screen.queryByRole("region", { name: "Shortfall" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Covered" })).toBeNull();
    const anchors = await db.balance_anchors.toArray();
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toMatchObject({
      account_id: "acct-cash",
      balance_cents: 200000,
      source: "user",
      as_of: "2026-10-10",
    });

    renderApp("/");
    const card = await screen.findByRole("link", { name: "Open the next 30 days" });
    await waitFor(() => expect(card).toHaveTextContent("Add your pay to look ahead"));
    expect(card).toHaveTextContent("Pay?");
    expect(card).not.toHaveTextContent("Short");
  });

  it("says Covered in one word, marks pay and bills, redraws for a what-if, and looks a year ahead", async () => {
    const db = await seedHistory(true);
    const at = "2026-10-01T00:00:00Z";
    await db.recurring_series.bulkAdd([
      {
        id: "s-pay",
        payee: "ACME PAYROLL",
        label: "ACME PAYROLL",
        kind: "income",
        expected_cents: 240000,
        interval: "biweekly",
        next_date: "2026-10-16",
        status: "confirmed",
        source: "detected",
        account_id: null,
        created_at: at,
        updated_at: at,
      },
      {
        id: "s-rent",
        payee: "RENT",
        label: "Rent",
        kind: "bill",
        expected_cents: 165000,
        interval: "monthly",
        next_date: "2026-10-25",
        status: "confirmed",
        source: "detected",
        account_id: null,
        created_at: at,
        updated_at: at,
      },
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const covered = await screen.findByRole("region", { name: "Covered" });
    expect(within(covered).getByRole("heading", { name: "Covered" })).toBeInTheDocument();
    expect(covered).toHaveTextContent(/Never below zero\./);
    expect(
      await screen.findByRole("img", { name: /2 paydays and 1 bill marked/ }),
    ).toBeInTheDocument();

    // The Try sliders wait behind one button (round 8)
    expect(screen.queryByRole("region", { name: "What if" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try a change" }));
    const tryCard = await screen.findByRole("region", { name: "What if" });
    fireEvent.change(within(tryCard).getByRole("slider", { name: /Spend less each day/ }), {
      target: { value: "1000" },
    });
    const verdict = await within(tryCard).findByRole("status");
    expect(verdict).toHaveTextContent("Covered");
    expect(verdict).toHaveTextContent(/That's \$[\d,.]+ higher\./);
    fireEvent.change(within(tryCard).getByRole("slider", { name: /Set aside each payday/ }), {
      target: { value: "10000" },
    });
    await waitFor(() => expect(verdict).toHaveTextContent("You set aside $200.00 by Nov 9."));
    expect(screen.getByRole("img", { name: /Estimated balance/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Year" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Next year" })).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /over the next 365 days/ })).toBeInTheDocument();
    // Only the 30-day forecast is stored for Home and alerts.
    expect((await db.forecasts.get("2026-10-10"))?.payload).toBeDefined();
  });

  it("drops the what-if line when the Try card is hidden, so the chart never keeps a stale one", async () => {
    const db = await seedHistory(true);
    await db.recurring_series.add({
      id: "s-pay",
      payee: "ACME PAYROLL",
      label: "ACME PAYROLL",
      kind: "income",
      expected_cents: 240000,
      interval: "biweekly",
      next_date: "2026-10-16",
      status: "confirmed",
      source: "detected",
      account_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    fireEvent.click(await screen.findByRole("button", { name: "Try a change" }));
    const tryCard = await screen.findByRole("region", { name: "What if" });
    fireEvent.change(within(tryCard).getByRole("slider", { name: /Spend less each day/ }), {
      target: { value: "1000" },
    });
    await within(tryCard).findByRole("status");
    const chart = () => screen.getByRole("img", { name: /Estimated balance/ }).closest("div");
    await waitFor(() => expect(screen.getByText("What if")).toBeInTheDocument());
    // Hidden through Customize (the saved layout): the dashed line and its key go with it.
    await db.settings.put({
      key: "forecast.layout",
      value: {
        order: ["status", "balance", "try", "upcoming", "bigger"],
        hidden: ["try"],
      },
      updated_at: new Date().toISOString(),
    });
    await waitFor(() => expect(screen.queryByRole("region", { name: "What if" })).toBeNull());
    await waitFor(() => expect(screen.queryByText("What if")).toBeNull());
    expect(chart()).toBeTruthy();
  });
});
