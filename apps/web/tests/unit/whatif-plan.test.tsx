/**
 * Build your own in the app (owner, December 2, 2026): the website's tool with the person's own
 * debts, savings and pace. Changes are tapped or dragged into the plan and run together through
 * whatif.plan; the plan is kept in `settings` `whatif.plan`. Nothing is moved.
 */

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { saveManual } from "../../src/features/networth/useNetWorth.ts";
import { MAX_BLOCKS, PLAN_SETTING, readPlan } from "../../src/features/whatif/planState.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");
/** $300 at 12% with $100 a month: 4 months, $6.14 interest (bills.payoff_plan). */
const CARD = {
  id: "d-card",
  label: "Card",
  balance_cents: 30000,
  apr_bps: 1200,
  min_payment_cents: 10000,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
};

async function seed() {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.debts.add(CARD);
  await saveManual(db, {
    kind: "asset",
    group: "investments",
    label: "Brokerage",
    value_cents: 100000,
  });
  return db;
}

describe("What if: Build your own", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    installFakeApi({ session: readySession() });
  });
  afterEach(() => vi.useRealTimers());

  it("starts from the person's numbers; Spend less $100 pays the card 2 months sooner and is kept", async () => {
    const db = await seed();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/what-if/plan");
    const numbers = await screen.findByRole("region", { name: "Your numbers" });
    expect(await within(numbers).findByText(/1 debt · \$300\.00 owed\./)).toBeInTheDocument();
    expect(within(numbers).getByLabelText("Savings today")).toHaveValue("1000.00");

    await user.click(screen.getByRole("button", { name: /Spend less/ }));
    const plan = screen.getByRole("list", { name: "Changes in your plan" });
    expect(within(plan).getAllByRole("listitem")).toHaveLength(1);
    // Worked by hand: $200 a month instead of $100. Month 1: $303.00, $100 then $100 more, so
    // $103.00 left; month 2: $1.03 interest, paid off. $4.03 interest against $6.14 over 4 months.
    const result = await screen.findByRole("region", { name: "With your changes" });
    await waitFor(() =>
      expect(result).toHaveTextContent("Debt-free 2 months sooner · $2.11 less interest"),
    );
    await waitFor(async () =>
      expect(readPlan((await db.settings.get(PLAN_SETTING))?.value).blocks).toHaveLength(1),
    );
  });

  it("savings on debt past what is saved is said, and a box that isn't an amount too", async () => {
    await seed();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/what-if/plan");
    await screen.findByRole("region", { name: "Your numbers" });
    await user.click(screen.getByRole("button", { name: /Savings on debt/ }));
    const box = screen.getByLabelText("Savings on debt, amount");
    await user.clear(box);
    await user.type(box, "5000");
    expect(await screen.findByText("That's more than your savings.")).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, "lots");
    expect(await screen.findByText("Enter an amount like 100.")).toBeInTheDocument();
  });

  it("Move up, Move down and Remove work from the keyboard, and the order is said", async () => {
    await seed();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/what-if/plan");
    await screen.findByRole("region", { name: "Your numbers" });
    await user.click(screen.getByRole("button", { name: /Spend less/ }));
    await user.click(screen.getByRole("button", { name: /A raise/ }));
    await user.click(screen.getByRole("button", { name: "Move A raise up" }));
    const plan = screen.getByRole("list", { name: "Changes in your plan" });
    expect(within(plan).getAllByRole("listitem")[0]).toHaveTextContent("A raise");
    expect(screen.getByText("A raise moved to 1 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move A raise up" }));
    expect(screen.getByText("A raise is already first")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove A raise" }));
    expect(within(plan).getAllByRole("listitem")).toHaveLength(1);
  });

  it("a stored plan is read back carefully", () => {
    expect(readPlan(null).blocks).toEqual([]);
    expect(readPlan([1, 2]).years).toBe(5);
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, kind: "raise", cents: 100 }));
    const read = readPlan({
      blocks: [
        { id: "x", kind: "lottery", cents: 1 },
        { id: "y", kind: "raise", cents: -5 },
        ...many,
      ],
      years: 99,
      freed_to: "somewhere",
      savings_cents: "lots",
    });
    expect(read.blocks).toHaveLength(MAX_BLOCKS);
    expect(read.years).toBe(5);
    expect(read.freed_to).toBe("debts");
    expect(read.savings_cents).toBeNull();
  });
});
