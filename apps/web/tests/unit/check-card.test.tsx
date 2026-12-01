import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { CHECKED } from "../../src/features/money/check.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Check on Money in & out (owner decision, November 30, 2026): the rows that change a month
 * most, each asked once, confirmed together. Made-up rows only.
 */
function row(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: todayIso(),
    amount_cents: 1000,
    direction: "out",
    merchant: id,
    clean_description: id,
    raw_description: id,
    category_id: null,
    account_id: "acct-chk",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

async function seed() {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.accounts.bulkAdd([
    { id: "acct-chk", name: "Checking", type: "checking", created_at: "2026-09-01T00:00:00Z" },
    { id: "acct-card", name: "Card", type: "credit_card", created_at: "2026-09-01T00:00:00Z" },
  ] as never);
  await db.entries.bulkAdd([
    row("EXAMPLE BROKERAGE", { amount_cents: 25000, category_id: "cat-investing" }),
    row("EXAMPLE BROKERAGE 2", {
      merchant: "EXAMPLE BROKERAGE",
      clean_description: "EXAMPLE BROKERAGE",
      amount_cents: 15000,
      category_id: "cat-investing",
    }),
    row("OTHER CARD PAYMENT", { amount_cents: 120000, category_id: "cat-debt-payoff" }),
    row("back", {
      merchant: "CARD REFUND",
      direction: "in",
      amount_cents: 250000,
      is_transfer: true,
      transfer_pair_id: "back-card",
    }),
    row("back-card", {
      merchant: "CREDIT BALANCE REFUND",
      account_id: "acct-card",
      amount_cents: 250000,
      is_transfer: true,
      transfer_pair_id: "back",
    }),
  ]);
  return db;
}

it("asks once per merchant, confirms everything ticked, and remembers", async () => {
  const db = await seed();
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  const rows = await screen.findByRole("list", { name: "Rows to check" });
  expect(within(rows).getAllByRole("listitem")).toHaveLength(3); // the brokerage once
  expect(screen.getByText("3 rows to check · fixes your month")).toBeInTheDocument();
  expect(within(rows).getByRole("link", { name: "Link Other" })).toHaveAttribute(
    "href",
    "/me/linking",
  );
  // The brokerage was spending after all; the money back from the card is income.
  const brokerage = within(rows).getByRole("region", { name: "Check: Example Brokerage" });
  await user.click(within(brokerage).getByRole("button", { name: "Spent" }));
  await user.click(screen.getByRole("button", { name: "Confirm 3" }));
  await waitFor(async () =>
    expect(Object.keys((await db.settings.get(CHECKED))?.value ?? {})).toHaveLength(3),
  );
  expect((await db.entries.get("EXAMPLE BROKERAGE"))?.category_id).toBe("cat-other");
  expect((await db.entries.get("EXAMPLE BROKERAGE 2"))?.category_id).toBe("cat-other");
  expect((await db.merchant_rules.toArray()).map((r) => r.category_id)).toEqual(["cat-other"]);
  expect(await db.entries.get("back")).toMatchObject({
    is_transfer: false,
    transfer_pair_id: null,
    category_id: "cat-refund",
  });
  expect(await db.entries.get("back-card")).toMatchObject({
    is_transfer: true,
    transfer_pair_id: null,
  });
  expect((await db.entries.get("OTHER CARD PAYMENT"))?.category_id).toBe("cat-debt-payoff");
  await waitFor(() =>
    expect(screen.queryByRole("list", { name: "Rows to check" })).not.toBeInTheDocument(),
  );
});

it("never a dead button: with nothing ticked, Confirm says so", async () => {
  await seed();
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/money");
  await screen.findByRole("list", { name: "Rows to check" });
  await user.click(screen.getByRole("checkbox", { name: "Select all" }));
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Tick at least one to confirm.");
});
