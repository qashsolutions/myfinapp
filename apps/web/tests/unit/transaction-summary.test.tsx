/**
 * The transactions summary (owner, December 5, 2026): how many, the average out, the largest each
 * way, money in and out, and a CSV built on the device. Values worked out by hand.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { csvState } from "../../src/features/money/TransactionSummary.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

function row(
  id: string,
  date: string,
  merchant: string,
  cents: number,
  direction: "in" | "out",
  category: string,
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
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T10:00:00.000Z`,
    updated_at: `${date}T10:00:00.000Z`,
  } as Entry;
}

describe("Transactions summary", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts, averages money out, names the largest each way, and downloads a CSV", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    // Out 1,500 + 60 + 40 = 1,600 over 3 → 533.33 average; in 3,000.
    await db.entries.bulkAdd([
      row("pay", "2026-10-01", "Acme Payroll", 300000, "in", "cat-paycheck"),
      row("rent", "2026-10-02", "Oak Street Apts", 150000, "out", "cat-rent"),
      row("cafe", "2026-10-05", "=Corner Cafe", 6000, "out", "cat-dining"),
      row("bus", "2026-10-09", "City Transit", 4000, "out", "cat-transport"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/money?view=transactions");
    const summary = await screen.findByRole("region", { name: "Summary" });
    await waitFor(() => expect(summary).toHaveTextContent("transactions · average $533.33 out"));
    expect(within(summary).getByText("4")).toBeTruthy();
    expect(summary).toHaveTextContent("Largest out$1,500.00 · Oak Street Apts");
    expect(summary).toHaveTextContent("Largest in$3,000.00 · Acme Payroll");
    expect(summary).toHaveTextContent("Money in$3,000.00");
    expect(summary).toHaveTextContent("Money out$1,600.00");
    await user.click(within(summary).getByRole("button", { name: "Download CSV" }));
    expect(csvState.last?.name).toBe("qash-transactions-2026-10.csv");
    const lines = csvState.last?.text.split("\r\n") ?? [];
    expect(lines[0]).toBe("date,merchant,category,account,direction,amount,tags,note,counted");
    // A merchant starting with = is kept as text, never a formula
    expect(lines.some((l) => l.includes(",'=Corner Cafe,"))).toBe(true);
    expect(
      lines.some((l) => l.startsWith("2026-10-02,Oak Street Apts,") && l.includes(",out,1500.00,")),
    ).toBe(true);
  });
});
