import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { whatIfDebt } from "../../src/engine/bridge.ts";
import { MOVE_MIN_CENTS, pickDebtMove } from "../../src/features/bills/debtMove.ts";
import type { PlanDebt } from "../../src/features/bills/debtPlan.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Put it on a debt (owner decision, November 30, 2026): money over the person's own plan or
 * usual, at least $25, put on the debt first in their order, with whatif.debt's effect.
 */
const stamp = "2026-01-01T12:00:00Z";
const debt = (id: string, label: string, balance: number, apr: number, min: number): PlanDebt => ({
  id,
  label,
  balance_cents: balance,
  apr_bps: apr,
  min_payment_cents: min,
  kind: "card",
  card_account_id: null,
  created_at: stamp,
  updated_at: stamp,
});
const debts = [debt("a", "Card A", 600000, 2400, 15000), debt("b", "Card B", 100000, 1200, 5000)];

it("takes the bigger of over plan and over usual, on the first debt, with What if's effect", async () => {
  const move = await pickDebtMove({
    over: { name: "Dining", category_id: "cat-dining", over_cents: 18000 },
    usual: { name: "Fun", category_id: "cat-fun", increase_cents: 9000 },
    debts,
    extraCents: 0,
    order: "avalanche",
    asOf: "2026-12-01",
    month: "2026-11",
  });
  const effect = await whatIfDebt(
    debts.map(({ id, label, balance_cents, apr_bps, min_payment_cents }) => ({
      id,
      label,
      balance_cents,
      apr_bps,
      min_payment_cents,
    })),
    0,
    18000,
    "2026-12-01",
    "avalanche",
  );
  expect(effect.status).toBe("sooner");
  expect(move).toEqual({
    source: "plan",
    category: "Dining",
    category_id: "cat-dining",
    amount_cents: 18000,
    label: "Card A", // 24% beats 12%
    months_sooner: effect.months_sooner,
    interest_saved_cents: effect.interest_saved_cents,
    month: "2026-11",
  });
});

it("says nothing under $25, with no debt, or when the plan already pays nothing down", async () => {
  const base = {
    usual: null,
    extraCents: 0,
    order: "avalanche" as const,
    asOf: "2026-12-01",
    month: "2026-11",
  };
  expect(
    await pickDebtMove({
      ...base,
      over: { name: "Dining", category_id: "cat-dining", over_cents: MOVE_MIN_CENTS - 1 },
      debts,
    }),
  ).toBeNull();
  expect(
    await pickDebtMove({
      ...base,
      over: { name: "Dining", category_id: "cat-dining", over_cents: 18000 },
      debts: [],
    }),
  ).toBeNull();
});

function entry(id: string, over: Partial<Entry>): Entry {
  return {
    id,
    date: "2026-01-01",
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

async function seedOverPlan(): Promise<string> {
  const now = new Date();
  const last = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
  const db = openDb("u1");
  await seedDefaults(db);
  await db.budgets.add({
    id: "bud",
    month: last,
    method: "zero_based",
    take_home_cents: 500000,
    created_at: stamp,
    updated_at: stamp,
  });
  await db.budget_lines.add({
    id: "l1",
    budget_id: "bud",
    category_id: "cat-dining",
    planned_cents: 10000,
  });
  await db.entries.bulkAdd([
    entry("din", { date: `${last}-10`, amount_cents: 28000 }),
    entry("pay", {
      date: `${last}-01`,
      direction: "in",
      category_id: "cat-paycheck",
      amount_cents: 500000,
    }),
  ]);
  await db.debts.add({
    id: "a",
    label: "Card A",
    balance_cents: 600000,
    apr_bps: 2400,
    min_payment_cents: 15000,
    kind: "card",
    created_at: stamp,
    updated_at: stamp,
  });
  return last;
}

it("shows on Debt payoff with Try it, and Not now hides it for the month", async () => {
  const last = await seedOverPlan();
  const db = openDb("u1");
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/bills?tab=debt");
  const box = await screen.findByRole("group", { name: "Put it on a debt" });
  expect(box).toHaveTextContent(/Dining ran \$180\.00 over your plan in \w+\./);
  expect(box).toHaveTextContent(/On Card A: \d+ months? sooner, \$[\d,.]+ less interest\./);
  // Try it opens the move with Qash's suggestion picked; the person can change every part.
  await user.click(within(box).getByRole("button", { name: "Try it" }));
  const sheet = await screen.findByRole("dialog", { name: "Move money to a debt" });
  expect(within(sheet).getByRole("radio", { name: "Dining · over plan" })).toBeChecked();
  expect(within(sheet).getByRole("radio", { name: "$180.00" })).toBeChecked();
  expect(within(sheet).getByRole("radio", { name: "Card A · first in your order" })).toBeChecked();
  await waitFor(() =>
    expect(within(sheet).getByRole("status")).toHaveTextContent(
      /^Card A paid off by \w+ \d{4}\. \d+ months? sooner, \$[\d,.]+ less interest\.$/,
    ),
  );
  // Their own amount instead, and planning less for Dining stays off unless they tick it.
  await user.click(within(sheet).getByRole("radio", { name: "$100.00" }));
  await user.click(within(sheet).getByRole("button", { name: "Add to my plan" }));
  await waitFor(async () => expect((await db.settings.get("debt.extra_cents"))?.value).toBe(10000));
  expect((await db.budget_lines.get("l1"))?.planned_cents).toBe(10000);
  await user.click(within(box).getByRole("button", { name: "Not now" }));
  await waitFor(() =>
    expect(screen.queryByRole("group", { name: "Put it on a debt" })).not.toBeInTheDocument(),
  );
  expect((await db.settings.get(`debt_move.not_now.${last}`))?.value).toBe(true);
});

it("is Home's next move after a shortfall, with Try it opening What if", async () => {
  await seedOverPlan();
  installFakeApi({ session: readySession() });
  renderApp("/");
  const title = await screen.findByText("Put $180.00 on Card A");
  const card = title.closest("section") as HTMLElement;
  expect(card).toHaveTextContent(/Dining ran \$180\.00 over\. Debt-free \d+ months? sooner/);
  await userEvent.setup().click(within(card).getByRole("button", { name: "Try it in What if" }));
  expect(await screen.findByRole("heading", { level: 1, name: "What if" })).toBeInTheDocument();
});

it("Plan a move: the person's own amount, and planning less only when they tick it", async () => {
  const now = new Date();
  const month = (back: number) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 7);
  const db = openDb("u1");
  await seedDefaults(db);
  await db.budgets.add({
    id: "now",
    month: month(0),
    method: "zero_based",
    take_home_cents: 500000,
    created_at: stamp,
    updated_at: stamp,
  });
  await db.budget_lines.add({
    id: "fun",
    budget_id: "now",
    category_id: "cat-fun",
    planned_cents: 30000,
  });
  // Last month: Fun is where most went (no budget then, nothing over usual).
  await db.entries.bulkAdd([
    entry("f1", { date: `${month(1)}-05`, category_id: "cat-fun", amount_cents: 40000 }),
    entry("d1", { date: `${month(1)}-06`, category_id: "cat-dining", amount_cents: 9000 }),
  ]);
  await db.debts.add({
    id: "a",
    label: "Card A",
    balance_cents: 300000,
    apr_bps: 2400,
    min_payment_cents: 10000,
    kind: "card",
    created_at: stamp,
    updated_at: stamp,
  });
  installFakeApi({ session: readySession() });
  const user = userEvent.setup();
  renderApp("/bills?tab=debt");
  await user.click(await screen.findByRole("button", { name: "Plan a move" }));
  const sheet = await screen.findByRole("dialog", { name: "Move money to a debt" });
  await waitFor(() => expect(within(sheet).getByRole("radio", { name: "Fun" })).toBeChecked());
  await user.type(within(sheet).getByRole("textbox", { name: "Or your own" }), "75");
  await user.click(within(sheet).getByRole("button", { name: "Use" }));
  await waitFor(() =>
    expect(within(sheet).getByRole("status")).toHaveTextContent(/^Card A paid off by /),
  );
  await user.click(
    within(sheet).getByRole("checkbox", { name: "Plan $75.00 less for Fun this month" }),
  );
  await user.click(within(sheet).getByRole("button", { name: "Add to my plan" }));
  await waitFor(async () => expect((await db.settings.get("debt.extra_cents"))?.value).toBe(7500));
  expect((await db.budget_lines.get("fun"))?.planned_cents).toBe(22500);
});
