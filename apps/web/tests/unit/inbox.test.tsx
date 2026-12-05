/**
 * New entries (owner, December 5, 2026): rows a statement or the bank brought in wait until the
 * person ticks them; the ones worth a look come first, with why, from what the app already knows.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { INBOX_SINCE, inboxItems } from "../../src/features/inbox/inbox.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");
const SINCE = "2026-10-01T00:00:00.000Z";

function row(
  id: string,
  date: string,
  merchant: string,
  cents: number,
  category: string | null,
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant,
    clean_description: merchant.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T10:00:00.000Z`,
    updated_at: `${date}T10:00:00.000Z`,
    ...extra,
  } as Entry;
}

// Netflix was seen in September (before the inbox started), so October's is not new.
// Corner Cafe twice on Oct 4 for the same amount: both "Twice the same day?", the first also new.
// Zed Store has no category and is new. A typed entry and a ticked one never wait.
const SEED = [
  row("old", "2026-09-03", "Netflix", 1599, "cat-subscriptions"),
  row("n1", "2026-10-03", "Netflix", 1599, "cat-subscriptions"),
  row("n2", "2026-10-04", "Corner Cafe", 450, "cat-dining"),
  row("n3", "2026-10-04", "Corner Cafe", 450, "cat-dining"),
  row("n4", "2026-10-05", "Zed Store", 1200, null),
  row("m1", "2026-10-06", "Typed lunch", 900, "cat-dining", { source: "manual" }),
  row("r1", "2026-10-07", "Ticked", 300, "cat-dining", { reviewed_at: "2026-10-07T12:00:00Z" }),
];

describe("inboxItems", () => {
  it("keeps only brought-in rows since the start, flags them, and puts flagged ones first", () => {
    const items = inboxItems(SEED, SINCE);
    expect(items.map((i) => [i.entry.id, i.flags])).toEqual([
      ["n4", ["no_category", "new_merchant"]],
      ["n2", ["duplicate", "new_merchant"]],
      ["n3", ["duplicate"]],
      ["n1", []],
    ]);
  });
});

describe("New entries", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says how many are new and to check, and each tick clears one", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd(SEED);
    await db.settings.put({ key: INBOX_SINCE, value: SINCE, updated_at: SINCE });
    installFakeApi({ session: readySession() });
    renderApp("/");
    const home = await screen.findByRole("link", { name: "Open New entries" });
    expect(home).toHaveTextContent("4 new · 3 to check");
    await user.click(home);

    const summary = await screen.findByRole("region", { name: "New entries summary" });
    expect(within(summary).getByText("Review")).toBeTruthy();
    const look = screen.getByRole("region", { name: "Worth a look" });
    expect(within(look).getAllByText("Twice the same day?")).toHaveLength(2);
    expect(within(look).getByText("No category")).toBeTruthy();

    // Netflix looks right: gone from the list
    const rest = screen.getByRole("region", { name: "The rest" });
    await user.click(within(rest).getByRole("button", { name: "Looks right" }));
    await waitFor(() => expect(summary).toHaveTextContent("3 new · 3 to check"));

    // One of the two cafe rows is the duplicate: left out of totals, and ticked
    const cafes = within(look).getAllByRole("region", { name: "Corner Cafe" });
    await user.click(
      within(cafes[1] as HTMLElement).getByRole("button", { name: "Don't count it" }),
    );
    await waitFor(() => expect(summary).toHaveTextContent("2 new · 2 to check"));
    expect((await db.entries.get("n3"))?.not_counted).toBe(true);

    await user.click(within(summary).getByRole("button", { name: "All look right" }));
    await waitFor(() => expect(summary).toHaveTextContent("Nothing new to look at."));
    expect(within(summary).getByText("Clear")).toBeTruthy();
    expect((await db.entries.get("n4"))?.reviewed_at).toBeTruthy();
  });

  it("starts quietly: rows from before the first look never wait", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd(SEED);
    installFakeApi({ session: readySession() });
    renderApp("/inbox");
    const summary = await screen.findByRole("region", { name: "New entries summary" });
    expect(summary).toHaveTextContent("Nothing new to look at.");
    expect(typeof (await db.settings.get(INBOX_SINCE))?.value).toBe("string");
  });
});
