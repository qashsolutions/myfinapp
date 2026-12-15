import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Account, Entry } from "../../src/data/db.ts";
import { countDay, openDb, seedDefaults } from "../../src/data/db.ts";
import { PAY_NO_KEY, payAskOf } from "../../src/features/period/payAsk.ts";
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
