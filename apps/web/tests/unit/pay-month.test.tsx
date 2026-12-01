import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Pay on a month's last days (owner, December 1, 2026: "ask user if it's pay for the next month
 * and let them confirm. we provide a default value of next month"). Made-up payer and amounts.
 */
const stamp = "2026-01-01T12:00:00Z";
function row(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: "2026-01-01",
    amount_cents: 1000,
    direction: "in",
    merchant: "EXAMPLE EMPLOYER PAYROLL",
    clean_description: "EXAMPLE EMPLOYER PAYROLL",
    raw_description: "EXAMPLE EMPLOYER PAYROLL",
    category_id: "cat-paycheck",
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: stamp,
    updated_at: stamp,
    ...over,
  };
}

it("asks once whether end-of-month pay is for next month (next month picked), then counts it there", async () => {
  const now = new Date();
  const ym = (back: number) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 7);
  const lastDay = (month: string) => {
    const [y, m] = month.split("-").map(Number) as [number, number];
    return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  };
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    // Paid on the last day of last month, and the 15th of this one.
    row("late", { date: lastDay(ym(1)), amount_cents: 250000 }),
    row("mid", { date: `${ym(0)}-15`, amount_cents: 250000 }),
    // The month before: also paid on its last day (follows the same answer).
    row("older", { date: lastDay(ym(2)), amount_cents: 250000 }),
  ]);
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  const rows = await screen.findByRole("list", { name: "Rows to check" });
  const ask = within(rows).getByRole("region", { name: /^Check: Pay on .* · for which month\?$/ });
  const thisName = new Date(`${ym(0)}-01T12:00:00Z`).toLocaleString("en-US", { month: "long" });
  const lastName = new Date(`${ym(1)}-01T12:00:00Z`).toLocaleString("en-US", { month: "long" });
  // The default is the next month: this one.
  expect(within(ask).getByRole("button", { name: thisName })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(within(ask).getByRole("button", { name: lastName })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await user.click(screen.getByRole("button", { name: "Confirm 1" }));
  await waitFor(async () => expect((await db.entries.get("late"))?.count_month).toBe(ym(0)));
  expect((await db.entries.get("older"))?.count_month).toBe(ym(1));
  expect((await db.entries.get("mid"))?.count_month).toBeUndefined();
  // This month now has both paychecks in.
  const month = await screen.findByRole("group", { name: "This month" });
  await waitFor(() => expect(month).toHaveTextContent("In+$5,000.00"));
  await waitFor(() =>
    expect(screen.queryByRole("list", { name: "Rows to check" })).not.toBeInTheDocument(),
  );
});

it("This month keeps pay where it landed, and is remembered", async () => {
  const { applyCheck, checkRows, PAY_NEXT_MONTH } = await import(
    "../../src/features/money/check.ts"
  );
  const db = openDb("u1");
  await seedDefaults(db);
  const late = row("late", { date: "2026-10-31", amount_cents: 250000 });
  await db.entries.add(late);
  const [ask] = checkRows([late], new Set(), new Map(), {});
  expect(ask?.labels).toEqual({ next_month: "November", this_month: "October" });
  await applyCheck(db, ask as NonNullable<typeof ask>, "this_month");
  expect((await db.entries.get("late"))?.count_month).toBeUndefined();
  expect(Object.values((await db.settings.get(PAY_NEXT_MONTH))?.value ?? {})).toEqual([false]);
  // A paycheck mid-month is never asked about.
  expect(checkRows([row("mid", { date: "2026-10-15" })], new Set(), new Map(), {})).toEqual([]);
});
