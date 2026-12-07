/**
 * Budget's Year view (owner, December 7, 2026, after Monarch's year-to-date progress): the year
 * so far against the plan, each month's spent against its plan with a tap to see both and open
 * it, and each part of the plan for the year. Months without a budget count for nothing. Made-up.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

function out(id: string, date: string, cents: number, category: string): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: "Made Up",
    clean_description: "MADE UP",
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
    created_at: `${date}T10:00:00.000Z`,
    updated_at: `${date}T10:00:00.000Z`,
  } as Entry;
}

describe("Budget: the Year view", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("zero-based: the year so far, each month, and each category for the year", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // August and September planned 300.00 dining + 1,000.00 rent; October the same.
    for (const m of ["2026-08", "2026-09", "2026-10"])
      await createBudget(db, m, "zero_based", 400000, [
        { category_id: "cat-dining", planned_cents: 30000 },
        { category_id: "cat-rent", planned_cents: 100000 },
      ]);
    await db.entries.bulkAdd([
      out("a1", "2026-08-03", 100000, "cat-rent"),
      out("a2", "2026-08-12", 25000, "cat-dining"),
      out("s1", "2026-09-03", 100000, "cat-rent"),
      out("s2", "2026-09-12", 41000, "cat-dining"),
      out("o1", "2026-10-03", 100000, "cat-rent"),
      out("o2", "2026-10-05", 5000, "cat-dining"),
      // after today: not counted yet
      out("o3", "2026-10-20", 9900, "cat-dining"),
      // July had no budget: its spending counts for nothing here
      out("j1", "2026-07-03", 77700, "cat-dining"),
    ]);
    installFakeApi({ session: readySession() });
    const user = userEvent.setup();
    renderApp("/budget");
    await user.click(await screen.findByRole("radio", { name: "Year" }));
    const year = await screen.findByRole("group", { name: "2026 so far" });
    // spent 1,250 + 1,410 + 1,050 = 3,710.00 of 1,300 × 3 = 3,900.00
    await waitFor(() => expect(year).toHaveTextContent("$3,710.00 of $3,900.00"));
    expect(year).toHaveTextContent("On track");
    expect(year).toHaveTextContent("3 months with a plan");
    expect(within(year).getByRole("button", { name: "July 2026: no budget" })).toBeDisabled();
    await user.click(
      within(year).getByRole("button", {
        name: "September 2026: $1,410.00 spent of $1,300.00 planned",
      }),
    );
    expect(within(year).getByRole("status")).toHaveTextContent(
      "September 2026: $1,410.00 spent of $1,300.00 planned.",
    );
    const byCategory = screen.getByRole("region", { name: "By category this year" });
    expect(byCategory).toHaveTextContent("Dining$710.00 of $900.00");
    expect(byCategory).toHaveTextContent("$3,000.00 of $3,000.00");
    await user.click(within(year).getByRole("button", { name: "Open September" }));
    expect(await screen.findByText("September 2026")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Month" })).toBeChecked();
  });

  it("50/30/20: by part of the plan; a year with no budget says so; Today comes back", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    await db.entries.add(out("o1", "2026-10-03", 250000, "cat-rent"));
    installFakeApi({ session: readySession() });
    const user = userEvent.setup();
    renderApp("/budget");
    await user.click(await screen.findByRole("radio", { name: "Year" }));
    const year = await screen.findByRole("group", { name: "2026 so far" });
    // needs + wants planned: 2,000 + 1,200 = 3,200.00; spent 2,500.00 on needs
    await waitFor(() => expect(year).toHaveTextContent("$2,500.00 of $3,200.00"));
    const plan = screen.getByRole("region", { name: "Your plan this year" });
    expect(plan).toHaveTextContent("Needs$2,500.00 of $2,000.00");
    expect(screen.queryByRole("region", { name: "By category this year" })).toBeNull();
    // Earlier stops at the first year with a budget
    expect(screen.getByRole("button", { name: "Previous year" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
  });
});
