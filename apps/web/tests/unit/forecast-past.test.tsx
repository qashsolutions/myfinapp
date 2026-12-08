import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import type { Projection } from "../../src/engine/bridge.ts";
import { formatCents } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

function entry(id: string, date: string, cents: number, direction: "in" | "out" = "out"): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: `Shop ${id}`,
    clean_description: `SHOP ${id}`.toUpperCase(),
    raw_description: null,
    category_id: direction === "out" ? "cat-dining" : null,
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

async function seed(anchorDate: string) {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    entry("a", "2026-10-02", 1000),
    entry("b", "2026-10-07", 4500),
    entry("c", "2026-10-09", 20000, "in"),
  ]);
  await db.balance_anchors.add({
    id: "anchor-1",
    account_id: "acct-cash",
    as_of: anchorDate,
    balance_cents: 210000,
    source: "user",
    created_at: `${anchorDate}T00:00:00Z`,
  });
  return db;
}

function chart(): HTMLElement {
  const card = screen.getByRole("region", { name: "Estimated balance" });
  return within(card).getByRole("img", { name: /balance/i });
}

function pointsOf(line: Element | undefined): number {
  return line?.getAttribute("points")?.split(" ").length ?? 0;
}

describe("Next 30 days: the month so far beside the estimate ahead", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows ahead only by default, as before", async () => {
    await seed("2026-10-05");
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const card = await screen.findByRole("region", { name: "Estimated balance" });
    expect(await within(card).findByRole("radio", { name: "Ahead" })).toBeChecked();
    expect(within(card).getByRole("radio", { name: "Past and ahead" })).not.toBeChecked();
    expect(chart()).toHaveAccessibleName(/^Estimated balance over the next 30 days\./);
    expect(within(card).queryByText(/End of month/)).not.toBeInTheDocument();
    expect(chart().querySelector("polygon")).toBeNull();
  });

  it("draws the days since the anchor, says the month's end, and remembers the choice", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const db = await seed("2026-10-05");
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const card = await screen.findByRole("region", { name: "Estimated balance" });
    await user.click(await within(card).findByRole("radio", { name: "Past and ahead" }));
    expect(localStorage.getItem("stackd.forecast.view")).toBe("past");
    // Oct 5 (the anchor) through Oct 9: the days before the anchor are not drawn.
    await waitFor(() =>
      expect(chart()).toHaveAccessibleName(/^Balance since Oct 5, then estimated ahead\./),
    );
    // Five past days plus today's point, solid, with a fill under it.
    expect(pointsOf(chart().querySelectorAll("polyline")[0])).toBe(6);
    expect(chart().querySelector("polygon")).not.toBeNull();
    const stored = await db.forecasts.get("2026-10-10");
    const projection = (stored?.payload as { projection: Projection } | undefined)
      ?.projection as Projection;
    // Today's point, where the past line ends: 210,000 − 4,500 + 20,000.
    expect(projection.days[0]?.balance_cents).toBe(225500);
    const end = projection.days.find((d) => d.date === "2026-10-31");
    expect(end).toBeDefined();
    expect(within(card).getByText(/^End of month:/)).toHaveTextContent(
      `End of month: ${formatCents(end?.balance_cents ?? 0)}`,
    );
  });

  it("starts on the 1st when the anchor is older, and opens in the saved view", async () => {
    localStorage.setItem("stackd.forecast.view", "past");
    await seed("2026-09-20");
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const card = await screen.findByRole("region", { name: "Estimated balance" });
    expect(await within(card).findByRole("radio", { name: "Past and ahead" })).toBeChecked();
    await waitFor(() =>
      expect(chart()).toHaveAccessibleName(/^Balance since Oct 1, then estimated ahead\./),
    );
    // Oct 1 through Oct 9, then today.
    expect(pointsOf(chart().querySelectorAll("polyline")[0])).toBe(10);
  });
});
