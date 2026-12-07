/**
 * Split rules and saved views (owner, December 7, 2026, after Monarch's November update): every
 * charge from a merchant split the same way, fixed amounts first and the rest by percent, to
 * the cent; and Transactions' filters saved under a name. Made-up merchants and amounts.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { AppRoutes } from "../../src/app/routes.tsx";
import { ThemeProvider } from "../../src/app/ThemeProvider.tsx";
import { type Entry, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";
import { SessionProvider } from "../../src/features/auth/useSession.tsx";
import {
  applySplitRules,
  saveSplitRule,
  sharesFor,
} from "../../src/features/entries/splitRules.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-15T12:00:00");
let n = 0;

function out(date: string, cents: number, merchant: string, category: string): Entry {
  n += 1;
  return {
    id: `e${n}`,
    date,
    amount_cents: cents,
    direction: "out",
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: merchant.toUpperCase(),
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

const RULE = {
  fixed: [{ category_id: "cat-dining", cents: 2000 }],
  percents: [
    { category_id: "cat-groceries", bps: 6000 },
    { category_id: "cat-shopping", bps: 4000 },
  ],
};

describe("Split rules", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fixed first, the rest by percent, to the cent; too big a fixed part leaves it whole", async () => {
    // 100.01: 20.00 dining; 80.01 → 60% 48.006 → 48.00 (+1 leftover cent) and 40% 32.004 → 32.00
    expect(Object.fromEntries((await sharesFor(RULE, 10001, "cat-groceries")) ?? [])).toEqual({
      "cat-dining": 2000,
      "cat-groceries": 4801,
      "cat-shopping": 3200,
    });
    expect(await sharesFor(RULE, 1500, "cat-groceries")).toBeNull();
    // only fixed parts: the rest stays with the charge's own category
    expect(
      Object.fromEntries(
        (await sharesFor({ fixed: RULE.fixed, percents: [] }, 5000, "cat-groceries")) ?? [],
      ),
    ).toEqual({ "cat-dining": 2000, "cat-groceries": 3000 });
  });

  it("set from an entry: it splits that one, then the earlier ones when asked", async () => {
    await db.entries.bulkAdd([
      out("2026-10-12", 10000, "Big Box", "cat-groceries"),
      out("2026-09-12", 5000, "Big Box", "cat-groceries"),
      out("2026-10-10", 900, "Corner Cafe", "cat-dining"),
    ]);
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <SessionProvider>
          <MemoryRouter initialEntries={["/entries/e1/split-rule"]}>
            <AppRoutes />
          </MemoryRouter>
        </SessionProvider>
      </ThemeProvider>,
    );
    const form = await screen.findByRole("region", { name: "Split rule" });
    await user.selectOptions(within(form).getByLabelText("Part 1 category"), "cat-dining");
    await user.type(within(form).getByLabelText("Part 1 amount"), "20.00");
    const pct = within(form).getByLabelText("Part 2 percent");
    await user.clear(pct);
    await user.type(pct, "60");
    await user.click(within(form).getByRole("button", { name: "Save rule" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("The percents must add up to 100.");
    await user.click(within(form).getByRole("button", { name: "Add a part" }));
    await user.selectOptions(within(form).getByLabelText("Part 3 category"), "cat-shopping");
    await user.type(within(form).getByLabelText("Part 3 percent"), "40");
    await waitFor(() =>
      expect(within(form).getByRole("status")).toHaveTextContent(
        "This $100.00: Dining $20.00 · Groceries $48.00 · Shopping $32.00",
      ),
    );
    await user.click(within(form).getByRole("button", { name: "Save rule" }));
    const done = await screen.findByRole("region", { name: "Split rule saved" });
    expect(done).toHaveTextContent("This one is split.");
    expect(await db.entries.get("e1")).toMatchObject({
      amount_cents: 4800,
      category_id: "cat-groceries",
    });
    const parts = (await db.entries.toArray()).filter((e) => e.split_parent_id === "e1");
    expect(parts.map((p) => [p.category_id, p.amount_cents]).sort()).toEqual([
      ["cat-dining", 2000],
      ["cat-shopping", 3200],
    ]);
    await user.click(within(done).getByRole("button", { name: "Also split 1 earlier one" }));
    expect(await within(done).findByRole("status")).toHaveTextContent("1 earlier one split.");
    // 50.00: 20.00 dining, 30.00 → 18.00 groceries, 12.00 shopping
    expect(await db.entries.get("e2")).toMatchObject({ amount_cents: 1800 });
    // Another merchant is never touched
    expect(await db.entries.get("e3")).toMatchObject({ amount_cents: 900 });
  });

  it("new rows from an import or a sync are split as they arrive; transfers and parts never", async () => {
    await saveSplitRule(db, { merchant: "Big Box", clean_description: "BIG BOX" }, RULE);
    const charge = out("2026-10-13", 10000, "Big Box", "cat-groceries");
    const transfer = { ...out("2026-10-14", 10000, "Big Box", "cat-groceries"), is_transfer: true };
    await db.entries.bulkAdd([charge, transfer]);
    expect(await applySplitRules(db, ["e1", "e2"])).toBe(1);
    expect(await db.entries.get("e1")).toMatchObject({ amount_cents: 4800 });
    expect(await db.entries.get("e2")).toMatchObject({ amount_cents: 10000 });
    // Asked again: it already has parts, so nothing changes
    expect(await applySplitRules(db, ["e1"])).toBe(0);
  });
});

describe("Saved views on Transactions", () => {
  let db: StackdDb;
  beforeEach(async () => {
    n = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("filter, save under a name, reopen in one tap, remove", async () => {
    await db.entries.bulkAdd([
      out("2026-10-10", 900, "Corner Cafe", "cat-dining"),
      out("2026-10-11", 4500, "Grocer", "cat-groceries"),
    ]);
    const user = userEvent.setup();
    renderApp("/money?view=transactions");
    const list = await screen.findByRole("region", { name: "Transactions" });
    await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(1));
    await user.selectOptions(screen.getByLabelText("Category"), "cat-dining");
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Transactions" })).not.toHaveTextContent("Grocer"),
    );
    await user.click(screen.getByRole("button", { name: "Save this view" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Name it, up to 24 letters.");
    await user.type(screen.getByLabelText("View name"), "Eating out");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const views = await screen.findByRole("group", { name: "Saved views" });
    expect(within(views).getByRole("button", { name: "Eating out" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("region", { name: "Transactions" })).toHaveTextContent("Grocer");
    await user.click(within(views).getByRole("button", { name: "Eating out" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Transactions" })).not.toHaveTextContent("Grocer"),
    );
    await user.click(screen.getByRole("button", { name: "Remove “Eating out”" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Saved views" })).toBeNull());
  });
});
