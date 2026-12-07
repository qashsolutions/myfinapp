import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { type Entry, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Paycheck (owner, December 7, 2026; spec "Paycheck"): found in the bank's deposits with no
 * setup, the word first (Paid / Changed / Up / Missed), the next payday and every paycheck;
 * Budget's pay when nothing is found. Made-up employer and amounts.
 */
const stamp = "2026-01-01T12:00:00Z";
let n = 0;
const ago = (days: number) => iso(addDays(parseDate(todayIso()), -days));

function pay(daysAgo: number, cents: number): Entry {
  n += 1;
  return {
    id: `p${n}`,
    date: ago(daysAgo),
    amount_cents: cents,
    direction: "in",
    merchant: "ACME CORP PAYROLL",
    clean_description: "ACME CORP PAYROLL",
    raw_description: "ACME CORP PAYROLL",
    category_id: "cat-paycheck",
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: stamp,
    updated_at: stamp,
  };
}

const card = () => screen.findByRole("link", { name: "Paycheck, open it" });

describe("Paycheck", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("finds the paycheck in the bank with no setup, and the screen lists every one", async () => {
    await db.entries.bulkAdd([58, 44, 30, 16, 2].map((d) => pay(d, 214000)));
    renderApp("/");
    const home = await card();
    expect(await within(home).findByText("Paid")).toBeTruthy();
    expect(home).toHaveTextContent("$2,140.00");
    expect(home).toHaveTextContent("Acme Corp Payroll · paid every 2 weeks");
    expect(home).toHaveTextContent(/Next payday/);
    expect(home).toHaveTextContent("Paycheck · found in your bank");
    expect(home).toHaveTextContent("Last 5 paychecks");

    renderApp("/paycheck");
    const every = await screen.findByRole("group", { name: "Every paycheck" });
    expect(within(every).getAllByRole("listitem")).toHaveLength(5);
    expect(every).toHaveTextContent("Usual: $2,140.00");
  });

  it("a smaller paycheck asks right on Home: Changed, by how much, the two paychecks", async () => {
    await db.entries.bulkAdd([...[58, 44, 30, 16].map((d) => pay(d, 214000)), pay(2, 209400)]);
    renderApp("/");
    const ask = await screen.findByRole("group", { name: "Your paycheck changed" });
    expect(within(ask).getByText("Changed")).toBeTruthy();
    expect(ask).toHaveTextContent("−$46");
    expect(ask).toHaveTextContent("This paycheck was $2,094, not $2,140.");
    expect(within(ask).getAllByRole("listitem")).toHaveLength(2);
    expect(within(ask).getByRole("button", { name: "Add new stub" })).toBeTruthy();
    expect(within(ask).getByRole("button", { name: "It's fine" })).toBeTruthy();
  });

  it("a payday more than 3 days past with nothing in says Missed", async () => {
    await db.entries.bulkAdd([62, 48, 34, 20].map((d) => pay(d, 214000)));
    renderApp("/");
    const home = await card();
    expect(await within(home).findByText("Missed")).toBeTruthy();
    expect(home).toHaveTextContent(/No paycheck since/);
  });

  it("with nothing in the bank, Budget's pay is the paycheck", async () => {
    await db.settings.put({
      key: "pay",
      value: {
        amount_cents: 180000,
        frequency: "biweekly",
        next_payday: ago(-5),
        monthly_cents: 390000,
      },
      updated_at: stamp,
    });
    renderApp("/paycheck");
    const mine = await screen.findByRole("group", { name: "Your paycheck" });
    expect(await within(mine).findByText("Payday")).toBeTruthy();
    expect(mine).toHaveTextContent("$1,800.00");
    expect(mine).toHaveTextContent("From your Budget.");
  });

  it("with no pay at all, Home shows no Paycheck card and the screen invites adding it", async () => {
    renderApp("/paycheck");
    expect(await screen.findByText("No paycheck yet")).toBeTruthy();
    renderApp("/");
    await screen.findByRole("button", { name: "Customize Home" });
    expect(screen.queryByRole("link", { name: "Paycheck, open it" })).toBeNull();
  });
});
