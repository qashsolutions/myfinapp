/**
 * The new Recurring (owner, December 7, 2026, after Monarch's November update): two plans from
 * one merchant are two bills, each told apart by its price, and a bill can repeat on the
 * person's own cadence, every N weeks or months, through the forecast and the year's cost.
 * Made-up merchants and amounts.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Entry, openDb, type StackdDb, seedDefaults } from "../../src/data/db.ts";
import { upcomingItems, yearlyCost } from "../../src/engine/bridge.ts";
import { intervalText } from "../../src/features/forecast/intervals.ts";
import { rollForward, seriesInput } from "../../src/features/forecast/useRecurring.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-01T12:00:00");
let n = 0;

function charge(date: string, cents: number, merchant = "STREAMCO"): Entry {
  n += 1;
  return {
    id: `c${n}`,
    date,
    amount_cents: cents,
    direction: "out",
    merchant,
    clean_description: merchant,
    raw_description: merchant,
    category_id: "cat-subscriptions",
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

describe("The new Recurring", () => {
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

  it("two plans from one merchant are two bills; saying no to one keeps the other", async () => {
    for (const m of ["06", "07", "08", "09"])
      await db.entries.bulkAdd([charge(`2026-${m}-05`, 299), charge(`2026-${m}-20`, 999)]);
    const user = userEvent.setup();
    renderApp("/bills");
    await waitFor(() =>
      expect(screen.getAllByRole("region", { name: "Suggestion: Streamco" })).toHaveLength(2),
    );
    const rows = screen.getAllByRole("region", { name: "Suggestion: Streamco" });
    expect(rows[0]).toHaveTextContent("$2.99 · monthly");
    expect(rows[1]).toHaveTextContent("$9.99 · monthly");
    await user.click(within(rows[0] as HTMLElement).getByRole("button", { name: "Not a bill" }));
    await waitFor(() =>
      expect(screen.getAllByRole("region", { name: "Suggestion: Streamco" })).toHaveLength(1),
    );
    expect(screen.getByRole("region", { name: "Suggestion: Streamco" })).toHaveTextContent("$9.99");
    const dismissed = await db.recurring_series.toArray();
    expect(dismissed).toMatchObject([
      { status: "dismissed", expected_cents: 299, price_band: true },
    ]);
  });

  it("a bill on its own cadence: every 7 weeks, checked, saved, read back", async () => {
    const user = userEvent.setup();
    renderApp("/bills");
    await user.click(await screen.findByRole("button", { name: "+ Add a bill" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a bill or income" });
    await user.type(within(sheet).getByLabelText("Name"), "Groomer");
    await user.type(within(sheet).getByLabelText("Amount"), "65.00");
    await user.click(within(sheet).getByRole("radio", { name: "Your own" }));
    await user.type(within(sheet).getByLabelText("Next date"), "2026-10-22");
    await user.type(within(sheet).getByLabelText("Every"), "60");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Every: 1 to 52 weeks.");
    expect(within(sheet).getByLabelText("Every")).toHaveFocus();
    await user.clear(within(sheet).getByLabelText("Every"));
    await user.type(within(sheet).getByLabelText("Every"), "7");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    await waitFor(async () =>
      expect(await db.recurring_series.toArray()).toMatchObject([
        { label: "Groomer", interval: "weeks:7", expected_cents: 6500, day: null },
      ]),
    );
    expect(await screen.findByText(/Every 7 weeks/)).toBeInTheDocument();
  });

  it("own cadences in the forecast, the year's cost and the next date", async () => {
    const groom = {
      id: "g",
      payee: "GROOMER",
      label: "Groomer",
      kind: "bill" as const,
      expected_cents: 6500,
      interval: "weeks:7" as const,
      next_date: "2026-10-22",
      status: "confirmed" as const,
      source: "manual" as const,
      account_id: null,
      day: null,
      created_at: "x",
      updated_at: "x",
    };
    const water = {
      ...groom,
      id: "w",
      payee: "WATER",
      interval: "months:2" as const,
      next_date: "2026-10-31",
      day: 31,
    };
    const up = await upcomingItems([seriesInput(groom), seriesInput(water)], [], "2026-10-20", 140);
    expect(up.items.map((i) => `${i.date} ${i.series_id}`)).toEqual([
      "2026-10-22 g",
      "2026-10-31 w",
      "2026-12-10 g",
      "2026-12-31 w",
      "2027-01-28 g",
      "2027-02-28 w",
    ]);
    const cost = await yearlyCost([
      { id: "g", label: "Groomer", interval: "weeks:7", expected_cents: 4900 },
    ]);
    expect(cost.yearly_cents).toBe(36400);
    expect(
      await rollForward(
        { interval: "weeks:7", next_date: "2026-09-01", days: null } as never,
        "2026-10-01",
      ),
    ).toBe("2026-10-20");
    expect(intervalText("weeks:7")).toBe("Every 7 weeks");
    expect(intervalText("months:1")).toBe("Every month");
    expect(intervalText("months:25")).toBe("months:25");
  });
});
