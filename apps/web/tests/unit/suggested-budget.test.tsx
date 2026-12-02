import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/** The 1st of the month `back` months before this one, as YYYY-MM-DD. */
function monthStart(back: number): string {
  const d = new Date();
  const total = d.getFullYear() * 12 + d.getMonth() - back;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

function entry(
  id: string,
  date: string,
  cents: number,
  category: string,
  dir: "in" | "out" = "out",
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: dir,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  };
}

/**
 * Three whole months: $3,000 in; rent $1,500, groceries $400, dining $260, shopping $250, fun
 * $100 out each month. Saving goal 20% = $600; $490 is left over, so $110 short. Dining's trim
 * is $65 (25% of $260), shopping's then the $45 still short (worked by hand, as the goldens).
 */
async function seedThreeMonths() {
  const db = openDb("u1");
  await seedDefaults(db);
  const rows: Entry[] = [];
  for (const back of [3, 2, 1]) {
    const d = monthStart(back);
    const day = (n: string) => `${d.slice(0, 8)}${n}`;
    rows.push(
      entry(`pay${back}`, d, 300000, "cat-paycheck", "in"),
      entry(`rent${back}`, day("02"), 150000, "cat-rent"),
      entry(`groc${back}`, day("05"), 40000, "cat-groceries"),
      entry(`dine${back}`, day("09"), 26000, "cat-dining"),
      entry(`shop${back}`, day("12"), 25000, "cat-shopping"),
      entry(`fun${back}`, day("15"), 10000, "cat-fun"),
    );
  }
  await db.entries.bulkAdd(rows);
  return db;
}

describe("a suggested budget (invariant 130)", () => {
  it("suggests a plan from three whole months; trims start unticked; the person decides", async () => {
    const user = userEvent.setup();
    const db = await seedThreeMonths();
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const card = await screen.findByRole("region", { name: "Suggested budget" });
    expect(card).toHaveTextContent("Short");
    expect(card).toHaveTextContent("Saves $490.00 of your $600.00 goal.");
    expect(card).toHaveTextContent("From your last 3 months. About $3,000.00 came in a month.");
    expect(card).toHaveTextContent("Rent / mortgage$1,500.00");
    const ways = screen.getByRole("region", { name: "Ways to save more" });
    const dining = screen.getByRole("checkbox", { name: /Dining \$260\.00 → \$195\.00/ });
    const shopping = screen.getByRole("checkbox", { name: /Shopping \$250\.00 → \$205\.00/ });
    expect(ways).toHaveTextContent("Saves $780.00 a year");
    expect(dining).not.toBeChecked();
    expect(shopping).not.toBeChecked();
    await user.click(dining);
    await user.click(shopping);
    expect(card).toHaveTextContent("Fits");
    expect(card).toHaveTextContent("Saves $600.00 a month. Goal met.");
    await user.click(screen.getByRole("button", { name: "Use this budget" }));
    await waitFor(async () => expect(await db.budgets.count()).toBe(1));
    const budget = (await db.budgets.toArray())[0];
    expect(budget?.method).toBe("zero_based");
    expect(budget?.take_home_cents).toBe(300000);
    const lines = new Map(
      (await db.budget_lines.toArray()).map((l) => [l.category_id, l.planned_cents]),
    );
    expect(lines.get("cat-rent")).toBe(150000);
    expect(lines.get("cat-dining")).toBe(19500);
    expect(lines.get("cat-shopping")).toBe(20500);
    expect(lines.get("cat-fun")).toBe(10000);
    expect(lines.get("cat-transport")).toBe(0); // every other category joins at $0, to edit
  });

  it("Set up my own opens the usual setup", async () => {
    const user = userEvent.setup();
    await seedThreeMonths();
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    await user.click(await screen.findByRole("button", { name: "Set up my own" }));
    expect(await screen.findByRole("heading", { name: "Your pay" })).toBeInTheDocument();
  });

  it("with no whole month yet, the usual setup", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    expect(await screen.findByRole("heading", { name: "Your pay" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Suggested budget" })).toBeNull();
  });
});
