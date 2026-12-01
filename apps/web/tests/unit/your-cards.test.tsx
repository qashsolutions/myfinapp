import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Your cards (owner, November 30, 2026): what went to each card from the bank, by issuer, for
 * the last 6 whole months, the share of money in, rising or falling, and Track it. Made-up rows.
 */
function monthsAgo(n: number, day: number): string {
  const d = new Date();
  const first = new Date(Date.UTC(d.getFullYear(), d.getMonth() - n, 1));
  return `${first.toISOString().slice(0, 7)}-${String(day).padStart(2, "0")}`;
}

function row(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: monthsAgo(1, 10),
    amount_cents: 1000,
    direction: "out",
    merchant: id,
    clean_description: id,
    raw_description: id,
    category_id: "cat-debt-payoff",
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

it("adds up each issuer by month, says the share of money in, and offers Track it", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  const rows: Entry[] = [
    // Covers 7 months back, so all 6 whole months count.
    row("pay-old", {
      date: monthsAgo(7, 1),
      direction: "in",
      category_id: "cat-paycheck",
      amount_cents: 100,
    }),
    row("pay", {
      date: monthsAgo(1, 1),
      direction: "in",
      category_id: "cat-paycheck",
      amount_cents: 400000,
    }),
  ];
  // Example Bank: $200 a month for months 6..4 back, $300 for 3..1: rising.
  for (let n = 6; n >= 1; n--)
    rows.push(
      row(`ex-${n}`, {
        merchant: `EXAMPLE BANK AUTOPAY ••${1000 + n}`,
        clean_description: `EXAMPLE BANK AUTOPAY ••${1000 + n}`,
        date: monthsAgo(n, 20),
        amount_cents: n > 3 ? 20000 : 30000,
      }),
    );
  await db.entries.bulkAdd(rows);
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/bills?tab=debt");
  const card = await screen.findByRole("region", { name: "Your cards" });
  // $300 of $4,000 in last month = 8% (750 bps rounds to 8).
  await waitFor(() => expect(card).toHaveTextContent(/\$300\.00 to cards in \w+ · 8% of money in/));
  expect(within(card).getByText("Rising")).toBeInTheDocument();
  expect(card).toHaveTextContent("up $300.00 vs 3 months before");
  expect(within(card).getByRole("img", { name: /^Example by month:/ })).toBeInTheDocument();
  await user.click(within(card).getByRole("button", { name: "Track Example" }));
  const sheet = await screen.findByRole("dialog", { name: "Track Example" });
  await waitFor(() =>
    expect(within(sheet).getByRole("textbox", { name: "Minimum payment" })).toHaveValue("300.00"),
  );
  await user.type(within(sheet).getByRole("textbox", { name: "Balance" }), "5000");
  await user.type(within(sheet).getByRole("textbox", { name: "APR %" }), "22");
  await user.click(within(sheet).getByRole("button", { name: "Add" }));
  await waitFor(() => expect(card).toHaveTextContent("Tracked · $5,000.00 left"));
});
