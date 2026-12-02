import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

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

/** $3,000 in, $3,460 out each month: over. The biggest want, dining $260, trims by $65. */
async function seedOver(rentCents: number) {
  const db = openDb("u1");
  await seedDefaults(db);
  const rows: Entry[] = [];
  for (const back of [3, 2, 1]) {
    const d = monthStart(back);
    const day = (n: string) => `${d.slice(0, 8)}${n}`;
    rows.push(
      entry(`pay${back}`, d, 300000, "cat-paycheck", "in"),
      entry(`rent${back}`, day("02"), rentCents, "cat-rent"),
      entry(`groc${back}`, day("05"), 40000, "cat-groceries"),
      entry(`dine${back}`, day("09"), 26000, "cat-dining"),
      entry(`shop${back}`, day("12"), 25000, "cat-shopping"),
      entry(`fun${back}`, day("15"), 10000, "cat-fun"),
    );
  }
  await db.entries.bulkAdd(rows);
}

/** Something to try under an Insights card (owner, December 2, 2026; invariant 133). */
describe("Insights suggests something to try", () => {
  it("running over: try the biggest trim, opening What if filled in; and a suggested budget", async () => {
    const user = userEvent.setup();
    await seedOver(250000);
    installFakeApi({ session: readySession() });
    renderApp("/insights");
    const tryIt = await screen.findByRole("link", {
      name: /Try: Dining −\$65\.00 a month · \$780\.00 a year/,
    });
    expect(tryIt).toHaveAttribute("href", "/what-if?lever=spend&category=cat-dining&amount=6500");
    expect(
      screen.getByRole("link", { name: "Try: a budget from your own months" }),
    ).toHaveAttribute("href", "/budget");
    await user.click(tryIt);
    expect(await screen.findByRole("heading", { name: "What if" })).toBeInTheDocument();
  });

  it("keeping money: the money card stays quiet", async () => {
    await seedOver(150000);
    installFakeApi({ session: readySession() });
    renderApp("/insights");
    await screen.findByRole("link", { name: "Try: a budget from your own months" });
    expect(screen.queryByRole("link", { name: /Try: Dining/ })).toBeNull();
  });
});
