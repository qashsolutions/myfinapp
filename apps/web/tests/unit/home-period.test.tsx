import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import {
  ownFromText,
  payPeriod,
  readPeriod,
  resolvePeriod,
} from "../../src/features/period/period.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-19T12:00:00");

function entry(
  id: string,
  date: string,
  cents: number,
  direction: "in" | "out",
  merchant: string,
  category: string | null,
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "import",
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

describe("Your period: the stretch This month counts (December 14, 2026)", () => {
  it("runs pay to pay: the latest payday to the day before the next", () => {
    const days = ["2026-11-14", "2026-11-28", "2026-10-31"];
    expect(payPeriod("2026-12-05", days, "2026-12-12")).toEqual({
      kind: "pay",
      start: "2026-11-28",
      end: "2026-12-11",
    });
    // A payday after the start in the list wins over `next`.
    expect(payPeriod("2026-11-20", days, "2026-12-12")).toEqual({
      kind: "pay",
      start: "2026-11-14",
      end: "2026-11-27",
    });
    // No next payday known: through today.
    expect(payPeriod("2026-12-05", days, null)?.end).toBe("2026-12-05");
    // No payday yet: none.
    expect(payPeriod("2026-10-01", days, null)).toBeNull();
  });

  it("follows the choice, else pay to pay, else the calendar month", () => {
    expect(resolvePeriod(null, "2026-12-05", [], null)).toEqual({
      kind: "month",
      start: "2026-12-01",
      end: "2026-12-31",
    });
    expect(resolvePeriod(null, "2026-12-05", ["2026-11-28"], "2026-12-12").kind).toBe("pay");
    expect(resolvePeriod({ kind: "month" }, "2026-12-05", ["2026-11-28"], null).kind).toBe("month");
    expect(
      resolvePeriod(
        { kind: "own", start: "2026-12-01", end: "2026-12-15" },
        "2026-12-05",
        [],
        null,
      ),
    ).toEqual({ kind: "own", start: "2026-12-01", end: "2026-12-15" });
  });

  it("reads a saved choice strictly and checks own dates", () => {
    expect(readPeriod({ kind: "pay" })).toEqual({ kind: "pay" });
    expect(readPeriod({ kind: "own", start: "2026-12-15", end: "2026-12-01" })).toBeNull();
    expect(readPeriod("month")).toBeNull();
    expect(ownFromText("", "2026-12-01")).toEqual({ error: "Pick a start date.", field: "start" });
    expect(ownFromText("2026-12-15", "2026-12-01")).toEqual({
      error: "The end comes before the start.",
      field: "end",
    });
  });
});

describe("Home's This month by pay period", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  async function seed() {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      entry("p1", "2026-09-04", 200000, "in", "ACME PAYROLL", "cat-paycheck"),
      entry("p2", "2026-09-18", 200000, "in", "ACME PAYROLL", "cat-paycheck"),
      entry("p3", "2026-10-02", 200000, "in", "ACME PAYROLL", "cat-paycheck"),
      entry("p4", "2026-10-16", 200000, "in", "ACME PAYROLL", "cat-paycheck"),
      entry("rent", "2026-10-05", 150000, "out", "RENT", "cat-rent"),
      entry("food", "2026-10-17", 10000, "out", "SAFEWAY", "cat-groceries"),
    ]);
    return db;
  }

  it("counts from the last payday by default, says the dates and the source, and takes own dates", async () => {
    await seed();
    installFakeApi({ session: readySession() });
    const user = userEvent.setup();
    renderApp("/");
    // Pay on Oct 16 and $100 since: never the calendar month's $4,000 in and $1,600 out.
    const card = await screen.findByRole("region", { name: "Since payday" });
    await waitFor(() =>
      expect(card).toHaveTextContent("Got $2,000.00 · Spent $100.00 · Kept $1,900.00"),
    );
    expect(card).toHaveTextContent("Oct 16 – Oct 19. From Cash.");
    // Shares of the pay that landed in these dates.
    await waitFor(() => expect(card).toHaveTextContent("Share of pay in these dates"));

    await user.click(screen.getByRole("button", { name: "Change dates" }));
    const sheet = await screen.findByRole("dialog", { name: "Your dates" });
    await user.click(within(sheet).getByRole("radio", { name: /Your own dates/ }));
    const start = within(sheet).getByLabelText("Start");
    await user.clear(start);
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Pick a start date.");
    expect(start).toHaveFocus();
    await user.type(start, "2026-10-01");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    const own = await screen.findByRole("region", { name: "Your dates" });
    await waitFor(() =>
      expect(own).toHaveTextContent("Got $4,000.00 · Spent $1,600.00 · Kept $2,400.00"),
    );
  });
});
