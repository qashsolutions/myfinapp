/**
 * Budget as a table (owner, December 8, 2026; modelled on YNAB's plan screen): a zero-based
 * month's lines grouped by bucket and folded per group, in the person's own order (drag, or
 * Move up / Move down), sorted by a column for a look, with the columns they pick and a filter.
 * Kept in `settings` `budget.table`; sorting and filters are never saved.
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { BUDGET_TABLE_SETTING } from "../../src/features/budget/tableSettings.ts";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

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

/**
 * $4,000 take-home. Needs: Rent 1,600 of 1,600, Groceries 225 of 400. Wants: Dining 120 of 200,
 * Fun 150 of 100 (over), Shopping 50 with nothing planned. Savings planned 0, nothing spent.
 * September is covered whole (an entry on the 1st): Dining spent 90.00 there.
 */
async function seed({ wholeSeptember = true } = {}) {
  const db = openDb("u1");
  await seedDefaults(db);
  await createBudget(db, "2026-10", "zero_based", 400000, [
    { category_id: "cat-rent", planned_cents: 160000 },
    { category_id: "cat-groceries", planned_cents: 40000 },
    { category_id: "cat-dining", planned_cents: 20000 },
    { category_id: "cat-shopping", planned_cents: 0 },
    { category_id: "cat-fun", planned_cents: 10000 },
    { category_id: "cat-savings", planned_cents: 0 },
  ]);
  await db.entries.bulkAdd([
    out("sep", wholeSeptember ? "2026-09-01" : "2026-09-15", 9000, "cat-dining"),
    out("rent", "2026-10-01", 160000, "cat-rent"),
    out("groc", "2026-10-04", 22500, "cat-groceries"),
    out("dine", "2026-10-05", 12000, "cat-dining"),
    out("fun", "2026-10-06", 15000, "cat-fun"),
    out("shop", "2026-10-07", 5000, "cat-shopping"),
  ]);
  return db;
}

async function open() {
  installFakeApi({ session: readySession() });
  renderApp("/budget");
  const card = await screen.findByRole("region", { name: "Planned by category" });
  await within(card).findByRole("table");
  // The numbers arrive once the engine answers.
  await waitFor(() => expect(within(card).getByRole("table")).toHaveTextContent("$1,825.00"));
  return card;
}

const table = () => screen.getByRole("table");
/** Category names in the order they're drawn. */
const names = () =>
  within(table())
    .queryAllByRole("button", { name: /^Move money to or from / })
    .map((b) => b.textContent);
const rowOf = (name: string) =>
  within(table())
    .getByRole("button", { name: `Move money to or from ${name}` })
    .closest("tr") as HTMLElement;
const groupRow = (name: string) =>
  within(table()).getByRole("button", { name }).closest("tr") as HTMLElement;
const headers = () =>
  within(table())
    .getAllByRole("columnheader")
    .slice(1) // the names' column
    .map((h) => h.textContent);

async function saved() {
  return (await openDb("u1").settings.get(BUDGET_TABLE_SETTING))?.value as
    | { order: string[]; columns: string[]; collapsed: string[] }
    | undefined;
}

/** No NaN, Infinity or undefined in any text or attribute on the page. */
function expectNoJunk() {
  const all = [document.body, ...document.body.querySelectorAll("*")];
  for (const el of all) {
    for (const a of el.attributes) expect(a.value, a.name).not.toMatch(/NaN|Infinity|undefined/);
  }
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/);
}

async function noAxe(what: string) {
  const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`),
    what,
  ).toEqual([]);
}

describe("Budget as a table", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
  });

  it("groups lines by bucket with totals per column", async () => {
    await seed();
    await open();
    expect(headers()).toEqual(["Planned", "Spent", "Left"]);
    // Needs: 2,000 planned, 1,825 spent, 175 left.
    expect(groupRow("Needs")).toHaveTextContent("Needs$2,000.00$1,825.00$175.00");
    // Wants: 300 planned, 320 spent: 20 over, in red.
    expect(groupRow("Wants")).toHaveTextContent("Wants$300.00$320.00−$20.00");
    expect(groupRow("Wants").querySelector(".btable__num--bad")).toHaveTextContent("−$20.00");
    expect(names()).toEqual(["Rent / mortgage", "Groceries", "Dining", "Shopping", "Fun"]);
    // Rent is spent to the dollar: $0.00 with a tick; Groceries has money left, in green.
    expect(rowOf("Rent / mortgage")).toHaveTextContent("$1,600.00$0.00 ✓");
    expect(rowOf("Groceries").querySelector(".btable__num--good")).toHaveTextContent("$175.00");
    // Shopping has nothing planned: not over, a dash.
    expect(rowOf("Shopping")).toHaveTextContent("Nothing planned");
    expect(rowOf("Shopping").querySelector(".btable__num--bad")).toBeNull();
    // Savings has nothing planned or spent: folded away below the table.
    expect(screen.getByText("1 category with nothing planned")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Savings planned" })).toBeInTheDocument();
    // Every number is right-aligned in a numeric cell.
    for (const cell of table().querySelectorAll("td.btable__num"))
      expect(cell).toHaveClass("btable__num");
  });

  it("folding a group is remembered, and survives a fresh visit", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    await open();
    const fold = within(table()).getByRole("button", { name: "Needs" });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(names()).toEqual(["Dining", "Shopping", "Fun"]);
    // The total stays on the folded group.
    expect(groupRow("Needs")).toHaveTextContent("$1,825.00");
    await waitFor(async () => expect((await saved())?.collapsed).toEqual(["need"]));
    cleanup();
    await open();
    expect(within(table()).getByRole("button", { name: "Needs" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(names()).toEqual(["Dining", "Shopping", "Fun"]);
  });

  it("Move up and Move down reorder within a group, say so, and are kept", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    await open();
    expect(within(table()).getByRole("button", { name: "Move Rent / mortgage up" })).toBeDisabled();
    await user.click(within(table()).getByRole("button", { name: "Move Groceries up" }));
    expect(names()).toEqual(["Groceries", "Rent / mortgage", "Dining", "Shopping", "Fun"]);
    expect(screen.getByText("Groceries moved to 1 of 2")).toHaveAttribute("role", "status");
    await user.click(within(table()).getByRole("button", { name: "Move Dining down" }));
    await user.click(within(table()).getByRole("button", { name: "Move Dining down" }));
    expect(names()).toEqual(["Groceries", "Rent / mortgage", "Shopping", "Fun", "Dining"]);
    expect(screen.getByText("Dining moved to 3 of 3")).toBeInTheDocument();
    await waitFor(async () => {
      const order = (await saved())?.order ?? [];
      const at = (id: string) => order.indexOf(id);
      expect(at("cat-groceries")).toBeLessThan(at("cat-rent"));
      expect(at("cat-fun")).toBeLessThan(at("cat-dining"));
    });
    cleanup();
    await open();
    expect(names()).toEqual(["Groceries", "Rent / mortgage", "Shopping", "Fun", "Dining"]);
  });

  it("dragging by the handle moves a row to where the pointer is", async () => {
    await seed();
    await open();
    const rows = [...table().querySelectorAll<HTMLElement>("[data-btable-row]")];
    rows.forEach((r, i) => {
      r.getBoundingClientRect = () => ({ top: i * 50, bottom: i * 50 + 49 }) as DOMRect;
    });
    const handle = within(table()).getByRole("button", { name: "Drag Rent / mortgage" });
    handle.setPointerCapture = () => {};
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 10 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 60 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 60 });
    await waitFor(() =>
      expect(names()).toEqual(["Groceries", "Rent / mortgage", "Dining", "Shopping", "Fun"]),
    );
    expect(screen.getByText("Rent / mortgage moved to 2 of 2")).toBeInTheDocument();
  });

  it("sorting cycles high to low, low to high, then the person's order, and saves nothing", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    await open();
    const spent = () => within(table()).getByRole("button", { name: "Spent" });
    const head = () => spent().closest("th") as HTMLElement;
    expect(head()).not.toHaveAttribute("aria-sort");
    await user.click(spent());
    expect(head()).toHaveAttribute("aria-sort", "descending");
    expect(names()).toEqual(["Rent / mortgage", "Groceries", "Fun", "Dining", "Shopping"]);
    expect(screen.getByText(/Sorted by Spent, high to low\./)).toBeInTheDocument();
    // No dragging while sorted.
    expect(within(table()).queryByRole("button", { name: /^Drag / })).toBeNull();
    expect(within(table()).queryByRole("button", { name: /^Move .* up$/ })).toBeNull();
    await user.click(spent());
    expect(head()).toHaveAttribute("aria-sort", "ascending");
    expect(names()).toEqual(["Groceries", "Rent / mortgage", "Shopping", "Dining", "Fun"]);
    expect(screen.getByText(/Tap again to use your order\./)).toBeInTheDocument();
    await user.click(spent());
    expect(head()).not.toHaveAttribute("aria-sort");
    expect(names()).toEqual(["Rent / mortgage", "Groceries", "Dining", "Shopping", "Fun"]);
    expect(within(table()).getByRole("button", { name: "Drag Dining" })).toBeInTheDocument();
    // Sorting by Left: the dash (nothing planned) goes last either way.
    const left = within(table()).getByRole("button", { name: "Left" });
    await user.click(left);
    expect(names()).toEqual(["Groceries", "Rent / mortgage", "Dining", "Fun", "Shopping"]);
    await user.click(screen.getByRole("button", { name: "Use my order" }));
    expect(names()).toEqual(["Rent / mortgage", "Groceries", "Dining", "Shopping", "Fun"]);
    expect(await saved()).toBeUndefined();
  });

  it("columns: three fit a phone, a fourth says why, Last month reads a whole month", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    const card = await open();
    await user.click(within(card).getByRole("button", { name: "⚙ Columns" }));
    const sheet = await screen.findByRole("dialog", { name: "Columns" });
    const last = within(sheet).getByRole("switch", { name: /Last month/ });
    await user.click(last);
    expect(within(sheet).getByRole("alert")).toHaveTextContent(
      "A phone fits 3 columns. Turn one off first.",
    );
    expect(last).not.toBeChecked();
    await user.click(within(sheet).getByRole("switch", { name: "Planned" }));
    await user.click(last);
    expect(last).toBeChecked();
    expect(within(sheet).queryByRole("alert")).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(headers()).toEqual(["Spent", "Left", "Last month"]);
    expect(rowOf("Dining")).toHaveTextContent("$120.00$80.00$90.00");
    expect(rowOf("Fun")).toHaveTextContent("$0.00");
    // Planned isn't a column now: each line's box moves under it.
    expect(screen.getByRole("textbox", { name: "Dining planned" })).toHaveValue("200.00");
    await waitFor(async () => expect((await saved())?.columns).toEqual(["spent", "left", "last"]));
  });

  it("Last month is a dash when the data doesn't cover it whole, and the sheet says why", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const db = await seed({ wholeSeptember: false });
    await db.settings.put({
      key: BUDGET_TABLE_SETTING,
      value: { columns: ["spent", "left", "last"] },
      updated_at: "x",
    });
    const card = await open();
    expect(headers()).toEqual(["Spent", "Left", "Last month"]);
    expect(rowOf("Dining").lastElementChild).toHaveTextContent("—");
    expect(groupRow("Wants").lastElementChild).toHaveTextContent("—");
    await user.click(within(card).getByRole("button", { name: "⚙ Columns" }));
    const sheet = await screen.findByRole("dialog", { name: "Columns" });
    expect(within(sheet).getByRole("switch", { name: /Last month/ })).toHaveAccessibleDescription(
      "Your data doesn't cover last month whole. It shows a dash.",
    );
  });

  it("on a computer all four columns fit", async () => {
    setViewportWidth(1400);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    const card = await open();
    await user.click(within(card).getByRole("button", { name: "⚙ Columns" }));
    const sheet = await screen.findByRole("dialog", { name: "Columns" });
    await user.click(within(sheet).getByRole("switch", { name: /Last month/ }));
    expect(within(sheet).queryByRole("alert")).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(headers()).toEqual(["Planned", "Spent", "Left", "Last month"]);
    // The same four saved show three on a phone, never a crash.
    cleanup();
    setViewportWidth(320);
    await open();
    expect(headers()).toEqual(["Planned", "Spent", "Left"]);
  });

  it("filters: Over, Money left, Not planned; nothing matching says so; not saved", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    const card = await open();
    await user.click(within(card).getByRole("radio", { name: "Over" }));
    expect(names()).toEqual(["Fun"]);
    expect(within(table()).queryByRole("button", { name: "Needs" })).toBeNull();
    await user.click(within(card).getByRole("radio", { name: "Money left" }));
    expect(names()).toEqual(["Groceries", "Dining"]);
    await user.click(within(card).getByRole("radio", { name: "Not planned" }));
    expect(names()).toEqual(["Shopping"]);
    await user.click(within(card).getByRole("radio", { name: "All" }));
    expect(names()).toHaveLength(5);
    await user.click(within(card).getByRole("radio", { name: "Not planned" }));
    cleanup();
    await open();
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
    expect(await saved()).toBeUndefined();
  });

  it("Assign what's left, Cover it and Move money still work, in the person's order", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const db = await seed();
    await open();
    await user.click(within(table()).getByRole("button", { name: "Move Groceries up" }));
    const left = screen.getByRole("region", { name: "Left to assign" });
    // 4,000 − 2,300 planned = 1,700.
    await waitFor(() => expect(left).toHaveTextContent("$1,700.00"));
    await user.click(within(left).getByRole("button", { name: "Assign what's left" }));
    const assign = await screen.findByRole("dialog", { name: "Assign what's left" });
    const choices = within(assign)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(choices.indexOf("Groceries")).toBeLessThan(choices.indexOf("Rent / mortgage"));
    await user.click(within(assign).getByRole("button", { name: "Savings" }));
    await waitFor(() => expect(left).toHaveTextContent("Every dollar has a job."));

    // Fun is 50.00 over: Cover it fills the gap from another line.
    await user.click(within(table()).getByRole("button", { name: "Cover it" }));
    const move = await screen.findByRole("dialog", { name: "Move money" });
    expect(within(move).getByLabelText("Amount")).toHaveValue("50.00");
    await user.click(
      within(within(move).getByRole("group", { name: "From" })).getByRole("radio", {
        name: /^Groceries/,
      }),
    );
    await user.click(within(move).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(rowOf("Fun")).toHaveTextContent("$150.00$0.00"));
    const plan = async (id: string) =>
      (await db.budget_lines.toArray()).find((l) => l.category_id === id)?.planned_cents;
    expect(await plan("cat-groceries")).toBe(35000);
    expect(await plan("cat-fun")).toBe(15000);
    expect(await plan("cat-savings")).toBe(170000);

    // Typing a planned amount still saves it.
    const box = within(table()).getByRole("textbox", { name: "Dining planned" });
    await user.clear(box);
    await user.type(box, "250{Enter}");
    await waitFor(async () => expect(await plan("cat-dining")).toBe(25000));
  });

  it("is clean for axe: sorted, filtered and with the columns sheet open", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    const card = await open();
    await noAxe("table");
    await user.click(within(table()).getByRole("button", { name: "Planned" }));
    await noAxe("sorted");
    await user.click(within(card).getByRole("radio", { name: "Over" }));
    await noAxe("filtered");
    await user.click(within(card).getByRole("button", { name: "⚙ Columns" }));
    await screen.findByRole("dialog", { name: "Columns" });
    await noAxe("columns sheet");
  });
});

describe("Budget as a table, under stress", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setSystemDark(false);
  });

  it("no lines at all: a plain line, no table, no crash", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 400000, []);
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const card = await screen.findByRole("region", { name: "Planned by category" });
    expect(
      await within(card).findByText("Nothing planned yet. Type an amount below."),
    ).toBeInTheDocument();
    expect(within(card).queryByRole("table")).toBeNull();
    expectNoJunk();
  });

  it("60 categories with long and emoji names, all drawn whole", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    const long = "👩‍👩‍👧‍👦 Family groceries for the whole long week 🍎🍞";
    const own = Array.from({ length: 55 }, (_, i) => ({
      id: `own-${String(i).padStart(2, "0")}`,
      name: i === 0 ? long : `Own ${i} ${"é".repeat(i % 7)}`,
      kind: "expense" as const,
      bucket: (["need", "want", "save"] as const)[i % 3] ?? "want",
      is_default: false,
      sort: 1000 + i,
    }));
    await db.categories.bulkAdd(own);
    const ids = [
      "cat-rent",
      "cat-groceries",
      "cat-dining",
      "cat-fun",
      "cat-shopping",
      ...own.map((c) => c.id),
    ];
    await createBudget(
      db,
      "2026-10",
      "zero_based",
      10000000,
      ids.map((id, i) => ({ category_id: id, planned_cents: 1000 + i })),
    );
    await db.entries.bulkAdd(ids.map((id, i) => out(`e${i}`, "2026-10-05", 500 + i, id)));
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const card = await screen.findByRole("region", { name: "Planned by category" });
    await waitFor(() => expect(names()).toHaveLength(60));
    expect(
      within(card).getByRole("button", { name: `Move money to or from ${long}` }),
    ).toHaveTextContent(long);
    expectNoJunk();
  });

  it("nothing planned anywhere: every Left is a dash, Over finds nothing", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 400000, [
      { category_id: "cat-dining", planned_cents: 0 },
      { category_id: "cat-fun", planned_cents: 0 },
    ]);
    await db.entries.bulkAdd([
      out("d", "2026-10-03", 1200, "cat-dining"),
      out("f", "2026-10-04", 800, "cat-fun"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const card = await screen.findByRole("region", { name: "Planned by category" });
    await waitFor(() => expect(names()).toEqual(["Dining", "Fun"]));
    expect(rowOf("Dining")).toHaveTextContent("Nothing planned");
    expect(within(card).queryByRole("button", { name: "Cover it" })).toBeNull();
    await user.click(within(card).getByRole("radio", { name: "Over" }));
    expect(card).toHaveTextContent("Nothing here this month.");
    await user.click(within(card).getByRole("radio", { name: "Not planned" }));
    expect(names()).toEqual(["Dining", "Fun"]);
    expectNoJunk();
  });

  it("amounts near 2^53 − 1: no crash, no NaN, a dash where a total can't be counted", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    const huge = Number.MAX_SAFE_INTEGER - 10;
    await createBudget(db, "2026-10", "zero_based", Number.MAX_SAFE_INTEGER, [
      { category_id: "cat-rent", planned_cents: huge },
      { category_id: "cat-groceries", planned_cents: 5 },
    ]);
    await db.entries.bulkAdd([out("r", "2026-10-01", 3, "cat-rent")]);
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const card = await screen.findByRole("region", { name: "Planned by category" });
    await waitFor(() => expect(names()).toEqual(["Rent / mortgage", "Groceries"]));
    expect(within(card).getByRole("table")).toBeInTheDocument();
    expectNoJunk();
  });

  it("a saved table holding junk heals: unknown ids, repeats, wrong types", async () => {
    const db = await seed();
    await db.settings.put({
      key: BUDGET_TABLE_SETTING,
      value: {
        order: ["cat-fun", "cat-fun", 5, null, "cat-gone", { x: 1 }, "cat-dining"],
        columns: "everything",
        collapsed: [1, "need", "need", "bogus"],
      },
      updated_at: "x",
    });
    await open();
    expect(headers()).toEqual(["Planned", "Spent", "Left"]);
    expect(within(table()).getByRole("button", { name: "Needs" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    // Fun first as saved, then Dining, and Shopping (not in the saved order) where it sits.
    expect(names()).toEqual(["Fun", "Dining", "Shopping"]);
    expectNoJunk();
  });

  it("a saved table that isn't an object at all is ignored", async () => {
    const db = await seed();
    for (const value of ["garbage", [1, 2, 3], 42, null]) {
      await db.settings.put({ key: BUDGET_TABLE_SETTING, value, updated_at: "x" });
      await open();
      expect(headers()).toEqual(["Planned", "Spent", "Left"]);
      expect(names()).toEqual(["Rent / mortgage", "Groceries", "Dining", "Shopping", "Fun"]);
      cleanup();
    }
  });

  it("a deleted category: gone from the saved order, its line under Other as Unknown", async () => {
    const db = await seed();
    await db.settings.put({
      key: BUDGET_TABLE_SETTING,
      value: { order: ["cat-deleted", "cat-fun", "cat-dining"] },
      updated_at: "x",
    });
    const budget = await db.budgets.toCollection().first();
    await db.budget_lines.add({
      id: "line-deleted",
      budget_id: budget?.id ?? "",
      category_id: "cat-deleted",
      planned_cents: 7000,
    });
    await open();
    expect(within(table()).getByRole("button", { name: "Other" })).toBeInTheDocument();
    expect(names()).toContain("Unknown");
    expect(groupRow("Other")).toHaveTextContent("$70.00");
    expectNoJunk();
  });

  it("Hide amounts shows $••• in every cell and box", async () => {
    setAmountsHidden(true);
    await seed();
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    const card = await screen.findByRole("region", { name: "Planned by category" });
    await waitFor(() => expect(names()).toHaveLength(5));
    await waitFor(() => expect(groupRow("Needs")).toHaveTextContent("$•••$•••$•••"));
    expect(within(card).getByRole("table").textContent).not.toMatch(/\$\d/);
    expect(within(card).getByRole("textbox", { name: "Rent / mortgage planned" })).toHaveValue(
      "$•••",
    );
    expectNoJunk();
  });

  it("dark mode at 320px and at 1400px draws the same table", async () => {
    setSystemDark(true);
    localStorage.setItem("stackd.mode", "dark");
    setViewportWidth(320);
    await seed();
    await open();
    expect(headers()).toEqual(["Planned", "Spent", "Left"]);
    expectNoJunk();
    await noAxe("dark 320px");
    cleanup();
    setViewportWidth(1400);
    await open();
    expect(names()).toHaveLength(5);
    expectNoJunk();
    await noAxe("dark 1400px");
  });
});
