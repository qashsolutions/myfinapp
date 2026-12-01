import { screen, waitFor, within } from "@testing-library/react";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * What to do next on Debt payoff (owner, November 30, 2026): from the person's own debts only.
 * Card A $6,000 at 24% accrues $120.00 a month: a $130 payment barely covers it (under 1.25×,
 * $150). Card B $1,000 at 30% accrues $25.00: $20 doesn't cover it. Highest rate first: Card B.
 */
it("says which debt first and which payments barely cover, or don't cover, interest", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  const stamp = "2026-11-01T00:00:00Z";
  await db.debts.bulkAdd([
    {
      id: "a",
      label: "Card A",
      balance_cents: 600000,
      apr_bps: 2400,
      min_payment_cents: 13000,
      kind: "card",
      created_at: stamp,
      updated_at: stamp,
    },
    {
      id: "b",
      label: "Card B",
      balance_cents: 100000,
      apr_bps: 3000,
      min_payment_cents: 2000,
      kind: "card",
      created_at: stamp,
      updated_at: stamp,
    },
    {
      id: "c",
      label: "Loan C",
      balance_cents: 500000,
      apr_bps: 600,
      min_payment_cents: 30000,
      kind: "loan",
      created_at: stamp,
      updated_at: stamp,
    },
  ]);
  installFakeApi({ session: readySession() });
  renderApp("/bills?tab=debt");
  const list = await screen.findByRole("list", { name: "What to do next" });
  await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
  const lines = within(list)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
  expect(lines).toEqual([
    "Pay Card B first: 30.00% APR, the highest.",
    "Card A: $130.00 barely covers $120.00 interest.",
    "Card B: $20.00 doesn't cover $25.00 interest.",
  ]);
  // Loan C: $300 against $25.00 interest is fine, so nothing is said about it.
});
