/**
 * Planned spending (owner, December 5, 2026): a purchase set aside ahead joins the forecast as a
 * one-off bill on its day, so the balance line and Safe to spend count it now.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { PLANNED_SETTING, plannedItems, readPlanned } from "../../src/features/forecast/planned.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

describe("plannedItems", () => {
  it("keeps plans from today through the end, as one-off bills", () => {
    const list = readPlanned([
      { id: "a", label: "Car service", cents: 12000, date: "2026-10-15" },
      { id: "b", label: "Past", cents: 5000, date: "2026-10-01" },
      { id: "c", label: "Far", cents: 5000, date: "2027-02-01" },
      { id: "d", label: "Bad", cents: -1, date: "2026-10-15" },
    ]);
    expect(plannedItems(list, "2026-10-10", "2026-11-08")).toEqual([
      {
        date: "2026-10-15",
        series_id: "planned:a",
        payee: "Car service",
        kind: "bill",
        amount_cents: 12000,
        matched: false,
        entry_id: null,
      },
    ]);
  });
});

describe("Planned on Next 30 days", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a plan lowers the forecast's low point by its amount and shows in Upcoming", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-10-10",
      balance_cents: 100000,
      source: "user",
      created_at: "2026-10-10T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    const card = await screen.findByRole("region", { name: "Planned" });
    await waitFor(async () => expect(await db.forecasts.get("2026-10-10")).toBeTruthy());
    const before = (await db.forecasts.get("2026-10-10"))?.lowest_cents ?? 0;
    await user.click(within(card).getByRole("button", { name: "Plan a purchase" }));
    await user.click(within(card).getByRole("button", { name: "Set it aside" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("Say what it's for.");
    await user.type(within(card).getByLabelText("What for"), "Car service");
    await user.type(within(card).getByLabelText("Amount"), "120");
    await user.clear(within(card).getByLabelText("When"));
    await user.type(within(card).getByLabelText("When"), "2026-10-15");
    await user.click(within(card).getByRole("button", { name: "Set it aside" }));
    await waitFor(() =>
      expect(card).toHaveTextContent("$120.00 set aside · Safe to spend counts it"),
    );
    expect(readPlanned((await db.settings.get(PLANNED_SETTING))?.value)).toMatchObject([
      { label: "Car service", cents: 12000, date: "2026-10-15" },
    ]);
    await waitFor(async () =>
      expect((await db.forecasts.get("2026-10-10"))?.lowest_cents).toBe(before - 12000),
    );
    expect(await screen.findByText("Planned · set aside ahead")).toBeTruthy();
  });
});
