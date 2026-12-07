import { addMonths, iso, parseDate } from "@stackd/rules/dates";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { type Entry, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Your money (owner, December 6, 2026): worth first, this month, Watch out (at most 3, each with
 * one action), Going well, and every month since the oldest data. Made-up rows.
 */
const stamp = "2026-01-01T12:00:00Z";
let n = 0;
function row(over: Partial<Entry>): Entry {
  n += 1;
  return {
    id: `e${n}`,
    date: todayIso(),
    amount_cents: 1000,
    direction: "out",
    merchant: "SHOP",
    clean_description: "SHOP",
    raw_description: "SHOP",
    category_id: "cat-dining",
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
    ...over,
  };
}

/** A day in the month `back` months before this one. */
const dayIn = (back: number, day = 10) =>
  `${iso(addMonths(parseDate(todayIso()), -back)).slice(0, 7)}-${String(day).padStart(2, "0")}`;

describe("Your money", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    db = openDb("u1");
    await seedDefaults(db);
  });

  it("with nothing yet, invites adding what you own, and the button opens Net worth", async () => {
    installFakeApi({ session: readySession() });
    renderApp("/your-money");
    const worth = await screen.findByRole("group", { name: "What you're worth" });
    expect(worth).toHaveTextContent("See it all add up");
    await userEvent.click(within(worth).getByRole("button", { name: "Add what you own" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Net worth" })).toBeTruthy();
  });

  it("adds up what you own, then every month since the oldest data, and opens a month", async () => {
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: dayIn(3, 1),
      balance_cents: 500000,
      source: "user",
      created_at: stamp,
    });
    for (const back of [3, 2, 1, 0]) {
      await db.entries.bulkAdd([
        row({
          date: dayIn(back, 2),
          direction: "in",
          amount_cents: 400000,
          category_id: "cat-paycheck",
        }),
        row({ date: dayIn(back, 5), amount_cents: 150000, category_id: "cat-rent" }),
        row({ date: dayIn(back, 6), amount_cents: 50000, category_id: "cat-investing" }),
      ]);
    }
    // Not counted: never in any total
    await db.entries.add(row({ date: dayIn(1, 7), amount_cents: 9_999_900, not_counted: true }));
    installFakeApi({ session: readySession() });
    renderApp("/your-money");
    const worth = await screen.findByRole("group", { name: "What you're worth" });
    await waitFor(() => expect(worth).toHaveTextContent("you're worth"));
    const months = await screen.findByRole("group", { name: "Month by month" });
    const table = within(months).getByRole("table");
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(5)); // header + 4
    // Each month: $4,000 in, $2,000 out ($1,500 rent + $500 invested), $2,500 kept
    expect(table).toHaveTextContent("$4,000.00");
    expect(months).toHaveTextContent("$10,000.00 kept"); // since the oldest data: 4 × $2,500
    expect(months).toHaveTextContent("$2,000.00"); // invested since: 4 × $500
    expect(months).not.toHaveTextContent("99,999");
    const month = await screen.findByRole("group", { name: "This month" });
    expect(month).toHaveTextContent("Put away $500.00");
    // Going well: kept money in whole months in a row
    const good = await screen.findByRole("group", { name: "Going well" });
    expect(good).toHaveTextContent("months in a row");
    await userEvent.click(within(table).getAllByRole("button")[1] as HTMLElement);
    expect(await screen.findByRole("heading", { level: 1, name: "Money in & out" })).toBeTruthy();
  });

  it("Watch out shows at most three red flags, worst first, each with one thing to do", async () => {
    for (const [i, apr] of [2499, 2999, 1999, 3499].entries())
      await db.debts.add({
        id: `d${i}`,
        label: `Card ${i}`,
        balance_cents: 100000,
        apr_bps: apr,
        min_payment_cents: 3000,
        created_at: stamp,
        updated_at: stamp,
      });
    // Unsorted spending past the share that throws the numbers off
    await db.entries.bulkAdd([
      row({ direction: "in", amount_cents: 300000, category_id: "cat-paycheck" }),
      row({ amount_cents: 80000, category_id: null }),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/your-money");
    const watch = await screen.findByRole("group", { name: "Watch out" });
    await waitFor(() => expect(within(watch).getAllByRole("listitem").length).toBeGreaterThan(0));
    const items = within(watch).getAllByRole("listitem");
    expect(items.length).toBeLessThanOrEqual(3);
    // The worst rate is named, and it opens the payoff plan
    const steep = items.find((li) => /costs 34\.99%/.test(li.textContent ?? ""));
    expect(steep).toBeTruthy();
    // high_apr comes before unsorted in the config's order
    const order = items.map((li) => li.textContent ?? "");
    const at = (re: RegExp) => order.findIndex((t) => re.test(t));
    if (at(/to sort/) >= 0) expect(at(/costs/)).toBeLessThan(at(/to sort/));
    await userEvent.click(
      within(steep as HTMLElement).getByRole("button", { name: "See a payoff plan" }),
    );
    expect(await screen.findByRole("heading", { level: 1, name: /Bills/ })).toBeTruthy();
  });

  it("with nothing wrong, says so instead of inventing a worry", async () => {
    await db.entries.bulkAdd([
      row({ direction: "in", amount_cents: 300000, category_id: "cat-paycheck" }),
      row({ amount_cents: 20000, category_id: "cat-groceries" }),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/your-money");
    const watch = await screen.findByRole("group", { name: "Watch out" });
    await waitFor(() => expect(watch).toHaveTextContent("Nothing needs a look right now."));
  });

  it("Home leads with it, and the card opens the screen", async () => {
    await db.net_worth_items.add({
      id: "house",
      kind: "asset",
      group: "property",
      label: "Home",
      value_cents: 30000000,
      source: "manual",
      ref_id: null,
      included: true,
      created_at: stamp,
      updated_at: stamp,
    });
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await screen.findByRole("link", { name: "Your money, open it" });
    await waitFor(() => expect(card).toHaveTextContent("$300,000.00"));
    await userEvent.click(card);
    expect(await screen.findByRole("heading", { level: 1, name: "Your money" })).toBeTruthy();
  });
});
