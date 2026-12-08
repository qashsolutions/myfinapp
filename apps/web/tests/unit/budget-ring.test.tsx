/**
 * Budget as Bars or a Ring (owner, December 8, 2026): Bars is the screen as it was; Ring adds one
 * card on top with Left / Spent / Planned and the share used, split by bucket or by category.
 * The choice is remembered on this device in `stackd.budget.view`.
 */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { BUDGET_VIEW_KEY } from "../../src/features/budget/BudgetRing.tsx";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-20T12:00:00");

function out(id: string, date: string, cents: number, category: string): Entry {
  const stamp = `${date}T10:00:00.000Z`;
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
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
    created_at: stamp,
    updated_at: stamp,
  } as Entry;
}

/** $4,000.00 take-home on 50/30/20; rent and dining as given. */
async function seedBuckets(rent: number, dining: number) {
  const db = openDb("u1");
  await seedDefaults(db);
  await createBudget(db, "2026-10", "50_30_20", 400000);
  await db.entries.bulkAdd([
    out("rent", "2026-10-01", rent, "cat-rent"),
    out("dining", "2026-10-05", dining, "cat-dining"),
  ]);
  return db;
}

async function open() {
  installFakeApi({ session: readySession() });
  renderApp("/budget");
  await screen.findByRole("navigation", { name: "Primary" });
  return screen.findByRole("radio", { name: "Bars" });
}

const ring = () => screen.findByRole("region", { name: "This month's budget" });

describe("Budget: bars or a ring", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts on Bars, with the bucket cards and no ring", async () => {
    await seedBuckets(100000, 20000);
    const bars = await open();
    expect(bars).toBeChecked();
    expect(screen.getByRole("radio", { name: "Ring" })).not.toBeChecked();
    expect(await screen.findByRole("region", { name: "Needs 50%" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "This month's budget" })).toBeNull();
  });

  it("Ring shows Left, Spent, Planned and the share used, and keeps the detail", async () => {
    const user = userEvent.setup();
    await seedBuckets(100000, 20000);
    await open();
    await user.click(screen.getByRole("radio", { name: "Ring" }));
    const card = await ring();
    // 1,200.00 spent of 4,000.00: 3,000 bps → 30%.
    expect(card).toHaveTextContent("Room");
    expect(card).toHaveTextContent("Left$2,800.00");
    expect(card).toHaveTextContent("Spent$1,200.00");
    expect(card).toHaveTextContent("Planned$4,000.00");
    await waitFor(() => expect(card).toHaveTextContent("30%"));
    const img = within(card).getByRole("img");
    expect(img).toHaveAccessibleName("$1,200.00 spent of $4,000.00 planned, 30%. $2,800.00 left.");
    // One arc per bucket with spending: needs and wants.
    expect(img.querySelectorAll(".budget-ring__arc--need")).toHaveLength(1);
    expect(img.querySelectorAll(".budget-ring__arc--want")).toHaveLength(1);
    expect(img.querySelectorAll(".budget-ring__arc--save")).toHaveLength(0);
    // The bucket cards still show under it.
    expect(screen.getByRole("region", { name: "Needs 50%" })).toBeInTheDocument();
    expect(localStorage.getItem(BUDGET_VIEW_KEY)).toBe("ring");
  });

  it("over plan: the ring is full and red, the word is Over", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    await seedBuckets(450000, 20000);
    await open();
    const card = await ring();
    // 4,700.00 of 4,000.00: 11,750 bps → 117.5, half-even → 118%.
    expect(card).toHaveTextContent("Over");
    expect(card).toHaveTextContent("Over$700.00");
    expect(card).not.toHaveTextContent("Left");
    await waitFor(() => expect(card).toHaveTextContent("118%"));
    const img = within(card).getByRole("img");
    expect(img.querySelector(".budget-ring__track--over")).not.toBeNull();
    expect(img.querySelectorAll(".budget-ring__arc")).toHaveLength(0);
  });

  it("remembers the choice on this device", async () => {
    const user = userEvent.setup();
    await seedBuckets(100000, 20000);
    await open();
    await user.click(screen.getByRole("radio", { name: "Ring" }));
    await ring();
    cleanup();
    renderApp("/budget");
    expect(await screen.findByRole("radio", { name: "Ring" })).toBeChecked();
    await ring();
    await user.click(screen.getByRole("radio", { name: "Bars" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "This month's budget" })).toBeNull(),
    );
    expect(localStorage.getItem(BUDGET_VIEW_KEY)).toBe("bars");
  });

  it("zero-based: planned is the lines, the arc is split by category", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 400000, [
      { category_id: "cat-rent", planned_cents: 100000 },
      { category_id: "cat-dining", planned_cents: 30000 },
    ]);
    await db.entries.bulkAdd([
      out("rent", "2026-10-01", 100000, "cat-rent"),
      out("dining", "2026-10-05", 15000, "cat-dining"),
    ]);
    await open();
    const card = await ring();
    // 1,150.00 of 1,300.00: 8,846 bps → 88%.
    expect(card).toHaveTextContent("Left$150.00");
    expect(card).toHaveTextContent("Spent$1,150.00");
    expect(card).toHaveTextContent("Planned$1,300.00");
    await waitFor(() => expect(card).toHaveTextContent("88%"));
    const img = within(card).getByRole("img");
    expect(img.querySelectorAll(".budget-ring__arc")).toHaveLength(2);
    // The lines still show under it.
    expect(screen.getByRole("region", { name: "Planned by category" })).toBeInTheDocument();
  });
});
