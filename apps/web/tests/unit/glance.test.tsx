import { screen, waitFor, within } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * At a glance on Home (December 1, 2026): overspending risk from this month's pace against the
 * plan by today, till payday from the forecast, debt-free from the payoff plan. Made-up rows.
 */
const stamp = "2026-01-01T12:00:00Z";
function row(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: todayIso(),
    amount_cents: 1000,
    direction: "out",
    merchant: id,
    clean_description: id,
    raw_description: id,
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

it("says High when spending is past the plan by today, with what's allowed, and None added when no debt is tracked", async () => {
  const today = todayIso();
  const month = today.slice(0, 7);
  const day = Number(today.slice(8, 10));
  const [y, m] = month.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  // Planned $300 for Dining this month: by today that allows $300 × day ÷ days.
  const allowed = Math.round((30000 * day) / days);
  const db = openDb("u1");
  await seedDefaults(db);
  await db.budgets.add({
    id: "b",
    month,
    method: "zero_based",
    take_home_cents: 400000,
    created_at: stamp,
    updated_at: stamp,
  });
  await db.budget_lines.add({
    id: "l",
    budget_id: "b",
    category_id: "cat-dining",
    planned_cents: 30000,
  });
  await db.entries.add(row("din", { amount_cents: allowed * 2 + 100 }));
  installFakeApi({ session: readySession() });
  renderApp("/");
  // The card is found afresh each time: Home's cards above it can shift it as they load.
  const glance = () => screen.getByRole("region", { name: "At a glance" });
  await waitFor(
    () =>
      expect(
        within(glance()).getByRole("link", { name: /^Overspending risk High: / }),
      ).toHaveTextContent("High"),
    { timeout: 5000 },
  );
  await waitFor(() => expect(within(glance()).getByText("None added")).toBeInTheDocument());
}, 20000);
