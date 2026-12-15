import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Category, type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { DEFAULT_TARGETS, TARGETS_KEY } from "../../src/features/four/four.ts";
import { buildPeriodView, reconcile } from "../../src/features/four/periodView.ts";
import { SavedLine } from "../../src/features/money/SavedLine.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { viewOf } from "../viewOf.ts";

const TODAY = new Date("2026-10-19T12:00:00");

function entry(
  id: string,
  cents: number,
  direction: "in" | "out",
  category: string | null,
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date: "2026-10-05",
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "import",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-10-05T00:00:00Z",
    updated_at: "2026-10-05T00:00:00Z",
    ...extra,
  };
}

const savingsAccount = {
  id: "acct-save",
  label: "Savings",
  type: "savings" as const,
  last4: null,
  institution: null,
  currency: "USD" as const,
  created_at: "2026-10-01T00:00:00Z",
};

describe("Your four: one calculation groups the period's money out (invariant 147)", () => {
  const categories = new Map<string, Category>(DEFAULT_CATEGORIES.map((c) => [c.id, c]));
  const accounts = new Map([[savingsAccount.id, savingsAccount]]);

  it("puts needs and Debt payoff in Fixed, wants in Guilt-free, Investing apart, the rest unsorted", () => {
    const view = viewOf(
      {
        in_cents: 400000,
        by_category: [
          { category_id: "cat-rent", out_cents: 150000 },
          { category_id: "cat-debt-payoff", out_cents: 10000 },
          { category_id: "cat-dining", out_cents: 30000 },
          { category_id: "cat-investing", out_cents: 45000 },
          { category_id: "cat-savings", out_cents: 5000 },
          { category_id: null, out_cents: 7000 },
        ],
      },
      categories,
    );
    expect(view.parts.map((p) => [p.id, p.cents])).toEqual([
      ["fixed", 160000],
      ["savings", 5000],
      ["investing", 45000],
      ["guilt", 30000],
      ["unsorted", 7000],
    ]);
    expect(reconcile(view)).toEqual([]);
  });

  it("M1: a refund nets inside its part; moves and jars stay out of the parts; Σ parts = Out", () => {
    const moved = entry("move", 20000, "in", null, {
      account_id: "acct-save",
      is_transfer: true,
    });
    const shop = entry("shop", 9000, "out", "cat-dining");
    const back = entry("back", 3000, "in", "cat-dining");
    const save = entry("save", 5000, "out", "cat-savings");
    const view = buildPeriodView({
      totals: {
        start: "2026-10-01",
        end: "2026-10-31",
        in_cents: 0,
        out_cents: 11000,
        saved_cents: 5000,
        kept_cents: -6000,
        by_category: [
          { category_id: "cat-dining", out_cents: 6000 },
          { category_id: "cat-savings", out_cents: 5000 },
        ],
      },
      entries: [moved, shop, back, save],
      categories,
      accounts,
      jarCents: 25000,
    });
    expect(view.parts.find((p) => p.id === "guilt")?.cents).toBe(6000);
    expect(view.parts.find((p) => p.id === "savings")?.cents).toBe(5000);
    expect(view.movedToSavingsCents).toBe(20000);
    expect(view.jarCents).toBe(25000);
    expect(view.parts.reduce((s, p) => s + p.cents, 0)).toBe(view.outCents);
    expect(reconcile(view)).toEqual([]);
  });
});

describe("Your four on Home's This month", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  async function seed(pay = true) {
    const db = openDb("u1");
    await createBudget(db, "2026-10", "50_30_20", 400000, []);
    await seedDefaults(db);
    await db.accounts.add(savingsAccount);
    await db.entries.bulkAdd([
      ...(pay ? [entry("pay", 400000, "in", "cat-paycheck")] : []),
      entry("rent", 200000, "out", "cat-rent"),
      entry("food", 20000, "out", "cat-groceries"),
      entry("dining", 80000, "out", "cat-dining"),
      entry("invest", 60000, "out", "cat-investing"),
      entry("save", 10000, "out", "cat-savings"),
      entry("move-in", 10000, "in", null, { account_id: "acct-save", is_transfer: true }),
    ]);
    return db;
  }

  it("shows each part's share of the period's pay against our starting ranges", async () => {
    await seed();
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await screen.findByRole("region", { name: "This month" });
    await waitFor(() =>
      expect(card).toHaveTextContent("Fixed: $2,200.00, 55% of pay. Your range 50–60%."),
    );
    // Savings is the saving categories only: the move into savings is its own line.
    expect(card).toHaveTextContent("Savings: $100.00, 2.5% of pay. Your range 10%.");
    expect(card).toHaveTextContent("Investing: $600.00, 15% of pay. Your range 15%.");
    expect(card).toHaveTextContent("Guilt-free: $800.00, 20% of pay. Your range 20–30%.");
    expect(card).toHaveTextContent("$100.00 moved to savings");
  });

  it("with no pay in the dates, shows dollars and says so", async () => {
    await seed(false);
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await screen.findByRole("region", { name: "This month" });
    await waitFor(() => expect(card).toHaveTextContent("No pay in these dates yet"));
    expect(card).toHaveTextContent("Fixed: $2,200.00.");
    expect(card).not.toHaveTextContent("55%");
  });

  it("lets the person set their own ranges, and says what's wrong first", async () => {
    const db = await seed();
    installFakeApi({ session: readySession() });
    const user = userEvent.setup();
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Adjust your four" }));
    const sheet = await screen.findByRole("dialog", { name: "Adjust your four" });
    const fixed = within(sheet).getByRole("group", { name: "Fixed" });
    const [from, to] = within(fixed).getAllByRole("textbox");
    await user.clear(from as HTMLElement);
    await user.type(from as HTMLElement, "70");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent(
      "Fixed: the first number can't be bigger.",
    );
    expect(from).toHaveFocus();
    await user.clear(from as HTMLElement);
    await user.type(from as HTMLElement, "45");
    await user.clear(to as HTMLElement);
    await user.type(to as HTMLElement, "55");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect((await db.settings.get(TARGETS_KEY))?.value).toEqual({
        ...DEFAULT_TARGETS,
        fixed: { low: 4500, high: 5500 },
      }),
    );
    const card = await screen.findByRole("region", { name: "This month" });
    await waitFor(() => expect(card).toHaveTextContent("Your range 45–55%."));
  });
});

describe("The saved line under Kept", () => {
  it("names one over, never a second bigger one, when the month is over", () => {
    // Kept = In − Spent already counts the $1,600 saved; "$8,684.90 over" double-counted it.
    render(
      <SavedLine
        totals={{
          in_cents: 27205,
          out_cents: 895695,
          net_cents: -868490,
          saved_cents: 160000,
          spent_cents: 735695,
          kept_cents: -708490,
        }}
      />,
    );
    expect(screen.getByText("$1,600.00 saved isn't counted as spent.")).toBeInTheDocument();
    expect(screen.queryByText(/8,684\.90/)).toBeNull();
  });
});
