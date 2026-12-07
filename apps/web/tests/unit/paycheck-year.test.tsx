import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type Entry,
  openDb,
  type PayStub,
  type StackdDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Paycheck P.4 (owner, December 7, 2026): two employers, every paycheck split into take-home
 * and what came out when a stub tells it, the year so far, Worth knowing, and a damaged stub
 * that is passed over. Made-up pay.
 */
const stamp = "2026-01-01T12:00:00Z";
let n = 0;
const ago = (days: number) => iso(addDays(parseDate(todayIso()), -days));

function pay(daysAgo: number, cents: number, merchant = "ACME CORP PAYROLL"): Entry {
  n += 1;
  return {
    id: `p${n}`,
    date: ago(daysAgo),
    amount_cents: cents,
    direction: "in",
    merchant,
    clean_description: merchant,
    raw_description: merchant,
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

const LINES: PayStub["lines"] = [
  { label: "Federal tax", group: "taxes", cents: 22250, ytd_cents: 511750 },
  { label: "State tax", group: "taxes", cents: 10800, ytd_cents: 248400 },
  { label: "Social Security", group: "taxes", cents: 18600, ytd_cents: 427800 },
  { label: "Medicare", group: "taxes", cents: 4350, ytd_cents: 100050 },
  { label: "401(k)", group: "retirement", cents: 18000, ytd_cents: 414000 },
  { label: "Health", group: "health", cents: 9600, ytd_cents: 220800 },
  { label: "Dental", group: "health", cents: 2400, ytd_cents: 55200 },
];

function stub(over: Partial<PayStub>): PayStub {
  n += 1;
  return {
    id: `s${n}`,
    employer: "ACME CORP PAYROLL",
    pay_date: ago(2),
    gross_cents: 300000,
    lines: LINES,
    net_cents: 214000,
    entry_id: null,
    source: "pdf",
    ytd_gross_cents: 6900000,
    ytd_net_cents: 4922000,
    created_at: stamp,
    updated_at: stamp,
    ...over,
  };
}

const ACME = [58, 44, 30, 16, 2];

describe("Paycheck: two jobs, the year, what's worth knowing", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("two employers: the biggest first, a chip for each, each with its own paycheck", async () => {
    await db.entries.bulkAdd([
      ...ACME.map((d) => pay(d, 214000)),
      ...[36, 29, 22, 15, 8, 1].map((d) => pay(d, 30000, "WEEKEND DINER")),
    ]);
    const user = userEvent.setup();
    renderApp("/paycheck");
    const mine = await screen.findByRole("group", { name: "Your paycheck" });
    await waitFor(() => expect(mine).toHaveTextContent("$2,140.00"));
    await user.click(screen.getByRole("radio", { name: "Weekend Diner" }));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Your paycheck" })).toHaveTextContent("$300.00"),
    );
    expect(screen.getByRole("group", { name: "Your paycheck" })).toHaveTextContent(
      "paid every week",
    );
  });

  it("a paycheck its stub tells is split: take-home of gross", async () => {
    await db.entries.bulkAdd(ACME.map((d) => pay(d, 214000)));
    await db.pay_stubs.add(stub({ pay_date: ago(30) }));
    renderApp("/paycheck");
    const every = await screen.findByRole("group", { name: "Every paycheck" });
    // The stub from 30 days ago tells that paycheck and every later one with the same take-home.
    await waitFor(() =>
      expect(within(every).getByRole("img").getAttribute("aria-label")).toContain(
        "$2,140.00 of $3,000.00",
      ),
    );
    expect(within(every).getByRole("img").getAttribute("aria-label")?.split(" of ").length).toBe(4);
  });

  it("the year so far from a PDF stub, and Saved in Worth knowing", async () => {
    await db.entries.bulkAdd(ACME.map((d) => pay(d, 214000)));
    await db.pay_stubs.add(stub({}));
    renderApp("/paycheck");
    const thisYear = todayIso().slice(0, 4);
    const card = await screen.findByRole("group", { name: `${thisYear} so far` });
    expect(card).toHaveTextContent("$69,000 earned");
    expect(card).toHaveTextContent("Taxes$12,880.00");
    const know = screen.getByRole("group", { name: "Worth knowing" });
    expect(know).toHaveTextContent("$4,140 to retirement this year.");
    expect(know).toHaveTextContent(/has 3 paydays\. One more than usual\./);
  });

  it("without a PDF stub, the year is the paychecks this year from the bank", async () => {
    await db.entries.bulkAdd(ACME.map((d) => pay(d, 214000)));
    renderApp("/paycheck");
    const thisYear = todayIso().slice(0, 4);
    const count = ACME.filter((d) => ago(d).startsWith(thisYear)).length;
    if (count === 0) return; // the first days of January: nothing this year yet
    const card = await screen.findByRole("group", { name: `${thisYear} so far` });
    expect(card).toHaveTextContent(`From ${count} paycheck`);
    expect(card).toHaveTextContent("A PDF stub adds taxes and the rest.");
  });

  it("a raise that stayed is worth knowing", async () => {
    await db.entries.bulkAdd([
      ...[72, 58, 44].map((d) => pay(d, 200000)),
      ...[30, 16, 2].map((d) => pay(d, 212000)),
    ]);
    renderApp("/paycheck");
    const know = await screen.findByRole("group", { name: "Worth knowing" });
    expect(know).toHaveTextContent(/Up \$120 since/);
  });

  it("a damaged stub is passed over: no crash, the screen offers a stub again", async () => {
    await db.entries.bulkAdd(ACME.map((d) => pay(d, 214000)));
    await db.pay_stubs.add(
      stub({ gross_cents: -5, lines: "oops" as unknown as PayStub["lines"], ytd_gross_cents: 1 }),
    );
    renderApp("/paycheck");
    expect(await screen.findByRole("group", { name: "Where the rest went" })).toBeTruthy();
    expect(screen.queryByText("Something went wrong")).toBeNull();
    renderApp("/paycheck/stub");
    expect(await screen.findByLabelText("Earned, before anything comes out")).toHaveValue("");
  });
});
