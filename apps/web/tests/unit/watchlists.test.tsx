/**
 * Watchlists (owner, December 5, 2026): one category, merchant or tag against a monthly limit,
 * read by `budget.pace` like a budget line, with the person's usual as the suggested limit and
 * the Budget alert carrying only a tag and a level. Expected values are worked out by hand.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { WATCH_SETTING, type Watch, watchMatches } from "../../src/features/watch/watches.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

function entry(
  id: string,
  date: string,
  cents: number,
  category: string | null,
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: "Bistro Nine",
    clean_description: "BISTRO NINE",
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
    ...extra,
  } as Entry;
}

const watch = (kind: Watch["kind"], value: string): Watch => ({
  id: "w1",
  kind,
  value,
  label: value,
  limit_cents: 1000,
  created_at: "2026-10-01T00:00:00Z",
});

describe("watchMatches", () => {
  it("matches a category, a merchant ignoring case, and a tag ignoring case", () => {
    const e = entry("a", "2026-10-02", 500, "cat-dining", { tags: ["Trip"] });
    expect(watchMatches(e, watch("category", "cat-dining"))).toBe(true);
    expect(watchMatches(e, watch("category", "cat-fun"))).toBe(false);
    expect(watchMatches(e, watch("merchant", "bistro nine"))).toBe(true);
    expect(watchMatches(e, watch("merchant", "Cafe"))).toBe(false);
    expect(watchMatches(e, watch("tag", "trip"))).toBe(true);
    expect(watchMatches(e, watch("tag", "work"))).toBe(false);
  });
});

describe("Watching", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("suggests the biggest want, offers the usual as the limit, and says what's left a day", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    // Dining: July 280, August 300, September 320 (usual = 900 ÷ 3 = 300.00); October so far 250.
    // Fun: September 40, a smaller want.
    await db.entries.bulkAdd([
      entry("jul", "2026-07-01", 28000, "cat-dining"),
      entry("aug", "2026-08-03", 30000, "cat-dining"),
      entry("sep", "2026-09-04", 32000, "cat-dining"),
      entry("fun", "2026-09-05", 4000, "cat-fun"),
      entry("oct", "2026-10-06", 25000, "cat-dining"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/watch");
    const ideas = await screen.findByRole("region", { name: "Worth watching" });
    // The ideas settle once every want's month is added up.
    await waitFor(() =>
      expect(within(ideas).getAllByRole("button")[0]).toHaveTextContent(
        "Dining · $320.00 last month",
      ),
    );
    const first = within(ideas).getAllByRole("button")[0];
    await user.click(first as HTMLElement);
    expect(await screen.findByRole("heading", { level: 1, name: "Watch something" })).toBeTruthy();
    // Never a dead button: with no limit it says what's missing
    await user.click(screen.getByRole("button", { name: "Start watching" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Type a limit, like $300.");
    await user.click(await screen.findByRole("button", { name: "Your usual $300.00" }));
    await user.click(screen.getByRole("button", { name: "Start watching" }));
    // 250 of 300 = 8333 bps, under 90%: Room. 50.00 left over Oct 28–31 (4 days) = 12.50 a day.
    const card = await screen.findByRole("region", { name: "Dining" });
    await waitFor(() => expect(card).toHaveTextContent("$50.00 left · $12.50 a day"));
    expect(within(card).getByText("Room")).toBeTruthy();
    const saved = (await db.settings.get(WATCH_SETTING))?.value as Watch[];
    expect(saved).toMatchObject([{ kind: "category", value: "cat-dining", limit_cents: 30000 }]);
  });

  it("a watch past its close level schedules the Budget alert with a tag and a level only", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // 95.00 of a 100.00 limit on one merchant = 9500 bps: past 90%, under 100%. No budget at all.
    await db.entries.bulkAdd([entry("c1", "2026-10-05", 9500, "cat-dining")]);
    await db.settings.put({
      key: WATCH_SETTING,
      value: [{ ...watch("merchant", "Bistro Nine"), limit_cents: 10000 }],
      updated_at: "2026-10-01T00:00:00Z",
    });
    const api = installFakeApi({ session: readySession() });
    renderApp("/budget");
    await screen.findByRole("navigation", { name: "Primary" });
    const body = () =>
      api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
        ?.body as { items: Array<Record<string, unknown>> } | undefined;
    const items = () => body()?.items.filter((i) => i.type === "budget_pace") ?? [];
    await waitFor(() => expect(items()).toHaveLength(1), { timeout: 4000 });
    expect(String(items()[0]?.dedupe_key)).toMatch(/^budget:2026-10:[a-p]{16}:9000$/);
    expect(JSON.stringify(body())).not.toMatch(/Bistro|BISTRO|watch|w1|9500|95\.00|10000/);
    // Budget shows it, so the alert lands somewhere that says which
    const onBudget = await screen.findByRole("region", { name: "Watching" });
    await waitFor(() => expect(onBudget).toHaveTextContent("Close"));
  });

  it("Home leads with the watch closest to its limit", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // 95.00 of 100.00 = 9500 bps (Close); 5.00 left over Oct 28–31 = 1.25 a day.
    await db.entries.bulkAdd([entry("c1", "2026-10-05", 9500, "cat-dining")]);
    await db.settings.put({
      key: WATCH_SETTING,
      value: [{ ...watch("merchant", "Bistro Nine"), limit_cents: 10000 }],
      updated_at: "2026-10-01T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await screen.findByRole("link", { name: "Open Watching" });
    await waitFor(() => expect(card).toHaveTextContent("Close"));
    expect(card).toHaveTextContent("Bistro Nine: $5.00 left · $1.25 a day");
  });
});
