/** Search and Not sorted on Transactions. Values worked out by hand. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

function row(
  id: string,
  date: string,
  merchant: string,
  cents: number,
  direction: "in" | "out",
  category: string,
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant,
    clean_description: merchant.toUpperCase(),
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

describe("Transactions: search and Not sorted (December 8, 2026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function seed() {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([
      row("pay", "2026-10-01", "Acme Payroll", 300000, "in", "cat-paycheck"),
      row("rent", "2026-10-02", "Oak Street Apts", 150000, "out", "cat-rent"),
      row("cafe", "2026-10-05", "Corner Cafe", 6000, "out", "cat-dining"),
      { ...row("odd", "2026-10-09", "Mystery Shop", 4000, "out", "x"), category_id: null },
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/money?view=transactions");
    return screen.findByRole("region", { name: "Summary" });
  }

  it("search narrows the list and its totals by words or an exact amount", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const summary = await seed();
    await waitFor(() => expect(summary).toHaveTextContent("Money out$1,600.00"));
    const box = screen.getByRole("searchbox", { name: "Search this month" });
    await user.type(box, "corner");
    await waitFor(() => expect(summary).toHaveTextContent("Money out$60.00"));
    const list = screen.getByRole("region", { name: "Transactions" });
    expect(within(list).getByText("Corner Cafe")).toBeInTheDocument();
    expect(within(list).queryByText("Oak Street Apts")).toBeNull();
    await user.clear(box);
    await user.type(box, "$1,500");
    const txList = () => screen.getByRole("region", { name: "Transactions" });
    await waitFor(() => expect(within(txList()).getByText("Oak Street Apts")).toBeInTheDocument());
    expect(within(txList()).queryByText("Corner Cafe")).toBeNull();
    await user.clear(box);
    await user.type(box, "zzzz");
    expect(await screen.findByText("Nothing matches. Try other words.")).toBeInTheDocument();
  });

  it("Not sorted shows only entries with no category, with a way to sort them", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seed();
    const chip = await screen.findByRole("button", { name: "Not sorted (1)" });
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    const list = screen.getByRole("region", { name: "Transactions" });
    await waitFor(() => expect(within(list).queryByText("Corner Cafe")).toBeNull());
    expect(within(list).getByText("Mystery Shop")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sort them one by one" })).toHaveAttribute(
      "href",
      "/review",
    );
  });
});
