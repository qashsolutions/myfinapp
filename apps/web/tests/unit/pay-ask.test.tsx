import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Account, Entry } from "../../src/data/db.ts";
import { countDay, openDb, seedDefaults } from "../../src/data/db.ts";
import { PAY_NO_KEY, payAskOf, payOutOf } from "../../src/features/period/payAsk.ts";
import { PERIOD_KEY } from "../../src/features/period/period.ts";
import { fromAccounts } from "../../src/features/period/sources.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-12-14T12:00:00");

function row(
  id: string,
  date: string,
  cents: number,
  direction: "in" | "out",
  category: string | null,
  account = "acct-cash",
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

describe("Pay just before the dates: asked, then counted only on a yes (December 14, 2026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  it("asks about the newest pay before the dates, by category or the paycheck's run", () => {
    const span = { start: "2026-12-01", end: "2026-12-31" };
    const byRun = { ...row("p2", "2026-11-28", 400000, "in", null) };
    const older = row("p1", "2026-11-25", 100000, "in", "cat-paycheck");
    const gift = row("g", "2026-11-29", 5000, "in", "cat-gifts");
    const r = payAskOf(
      [older, byRun, gift],
      span,
      [{ date: "2026-11-28", amount_cents: 400000 }],
      [],
    );
    expect(r.ask?.id).toBe("p2");
    // A no is remembered; the next newest is asked.
    expect(
      payAskOf([older, byRun], span, [{ date: "2026-11-28", amount_cents: 400000 }], ["p2"]).ask
        ?.id,
    ).toBe("p1");
    // Moved here: counted on the first day, listed, never asked again.
    const moved = { ...byRun, count_on: "2026-12-01" };
    expect(countDay(moved)).toBe("2026-12-01");
    const after = payAskOf([moved], span, [{ date: "2026-11-28", amount_cents: 400000 }], []);
    expect(after.ask).toBeNull();
    expect(after.moved.map((e) => e.id)).toEqual(["p2"]);
  });

  it("pay on the last days of the dates is asked to count from the day after (December 15, 2026)", () => {
    const span = { kind: "own" as const, start: "2026-12-01", end: "2026-12-15" };
    const rows = [{ date: "2026-12-15", amount_cents: 400000 }];
    const dec15 = row("p15", "2026-12-15", 400000, "in", null);
    const mid = row("p05", "2026-12-05", 100000, "in", "cat-paycheck");
    const gift = row("g", "2026-12-14", 5000, "in", "cat-gifts");
    const r = payOutOf([dec15, mid, gift], span, rows, []);
    expect(r.askOut?.id).toBe("p15");
    expect(r.after).toBe("2026-12-16");
    // A no is remembered; pay earlier than the last days is never asked.
    expect(payOutOf([dec15, mid], span, rows, ["p15"]).askOut).toBeNull();
    // Moved out: counted from the day after, listed here with Undo, never asked again.
    const moved = { ...dec15, count_on: "2026-12-16" };
    const after = payOutOf([moved], span, rows, []);
    expect(after.askOut).toBeNull();
    expect(after.movedOut.map((e) => e.id)).toEqual(["p15"]);
    // A calendar month leaves end-of-month pay to Check's "pay for next month".
    expect(payOutOf([dec15], { ...span, kind: "month" }, rows, []).askOut).toBeNull();
  });

  it("on Home, Yes moves Dec 15's pay out of Dec 1 – Dec 15, and Undo puts it back", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    vi.setSystemTime(new Date("2026-12-15T15:00:00"));
    await db.settings.put({
      key: PERIOD_KEY,
      value: { kind: "own", start: "2026-12-01", end: "2026-12-15" },
      updated_at: "2026-12-15T00:00:00Z",
    });
    await db.entries.bulkAdd([
      row("early", "2026-12-01", 400000, "in", "cat-paycheck"),
      row("late", "2026-12-15", 400000, "in", "cat-paycheck"),
      row("food", "2026-12-05", 30000, "out", "cat-groceries"),
    ]);
    installFakeApi({ session: readySession() });
    const user = userEvent.setup();
    renderApp("/");
    const card = await screen.findByRole("region", { name: "Your dates" });
    await waitFor(() => expect(card).toHaveTextContent("Got $8,000.00"));
    const ask = await screen.findByRole("group", { name: "Pay at the end of your dates" });
    expect(ask).toHaveTextContent("Pay of $4,000.00 came on Dec 15. Count it from Dec 16?");
    await user.click(within(ask).getByRole("button", { name: "Yes, count it then" }));
    await waitFor(() => expect(card).toHaveTextContent("Got $4,000.00"));
    expect(await db.entries.get("late")).toMatchObject({ count_on: "2026-12-16" });
    const moved = await screen.findByRole("group", { name: "Pay at the end of your dates" });
    expect(moved).toHaveTextContent("Pay from Dec 15 counts from Dec 16.");
    await user.click(within(moved).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(card).toHaveTextContent("Got $8,000.00"));
    expect((await db.entries.get("late"))?.count_on).toBeUndefined();
  });

  it("names bank accounts before cards, up to three", () => {
    const acct = (
      id: string,
      label: string,
      type: Account["type"],
      last4: string | null,
    ): Account => ({
      id,
      label,
      type,
      last4,
      institution: null,
      currency: "USD",
      created_at: "2026-10-01T00:00:00Z",
    });
    const accounts = new Map([
      ["m", acct("m", "Marriott Bonvoy", "credit_card", "5485")],
      ["c", acct("c", "Chase", "checking", "7560")],
    ]);
    const e = (a: string) => row(`x${a}`, "2026-12-02", 100, "out", null, a);
    expect(fromAccounts([e("m"), e("c")], accounts)).toBe(
      "From Chase ••7560 and Marriott Bonvoy ••5485.",
    );
  });

  it("on Home, Yes counts Nov 28's pay in Dec 1 – Dec 31, says so, and Undo puts it back", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.settings.put({
      key: PERIOD_KEY,
      value: { kind: "own", start: "2026-12-01", end: "2026-12-31" },
      updated_at: "2026-12-14T00:00:00Z",
    });
    await db.entries.bulkAdd([
      row("pay", "2026-11-28", 400000, "in", "cat-paycheck"),
      row("food", "2026-12-05", 30000, "out", "cat-groceries"),
    ]);
    installFakeApi({ session: readySession() });
    const user = userEvent.setup();
    renderApp("/");
    const card = await screen.findByRole("region", { name: "Your dates" });
    await waitFor(() => expect(card).toHaveTextContent("Got $0.00 · Spent $300.00"));
    expect(within(card).getByRole("status")).toHaveTextContent("You spent more than you earned");

    const ask = await screen.findByRole("group", { name: "Pay before your dates" });
    expect(ask).toHaveTextContent("Pay of $4,000.00 came on Nov 28. Count it from Dec 1?");
    await user.click(within(ask).getByRole("button", { name: "Yes, count it" }));
    await waitFor(() =>
      expect(card).toHaveTextContent("Got $4,000.00 · Spent $300.00 · Kept $3,700.00"),
    );
    expect(card).toHaveTextContent("Includes pay from Nov 28.");
    expect(within(card).getByRole("status")).toHaveTextContent("You spent less than you earned");

    await user.click(within(ask).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(card).toHaveTextContent("Got $0.00 · Spent $300.00"));
    await user.click(within(ask).getByRole("button", { name: "No, keep it there" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Pay before your dates" })).toBeNull(),
    );
    expect((await db.settings.get(PAY_NO_KEY))?.value).toEqual(["pay"]);
  });
});
