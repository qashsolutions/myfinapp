/**
 * Lower a bill (owner, December 5, 2026): Bills names the biggest bill a year (recurring.yearly_cost)
 * and plain steps to ask for less; It worked opens the bill to change its amount; Not now hides it
 * for the month.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, type RecurringSeries, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-28T12:00:00");

const bill = (id: string, label: string, cents: number, interval: string): RecurringSeries =>
  ({
    id,
    payee: label.toUpperCase(),
    label,
    kind: "bill",
    expected_cents: cents,
    interval,
    next_date: "2026-11-05",
    status: "confirmed",
    source: "manual",
    account_id: null,
  }) as RecurringSeries;

describe("Lower a bill", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the biggest bill a year, shows how to ask, and Not now hides it", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    // Internet 115.00 a month = 1,380.00 a year; car insurance 600.00 twice a year is quarterly
    // here at 300.00 = 1,200.00 a year: Internet leads.
    await db.recurring_series.bulkAdd([
      bill("net", "Fastnet Internet", 11500, "monthly"),
      bill("car", "Car Insurance", 30000, "quarterly"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/bills");
    const card = await screen.findByRole("region", { name: "Lower a bill" });
    expect(card).toHaveTextContent("Fastnet Internet costs $1,380.00 a year. Ask for less.");
    await user.click(within(card).getByRole("button", { name: "How to ask" }));
    const sheet = await screen.findByRole("dialog", { name: "Lower Fastnet Internet" });
    expect(within(sheet).getByText("Call and ask for that price.")).toBeTruthy();
    expect(within(sheet).getByText("Return equipment you don't use.")).toBeTruthy();
    await user.click(within(sheet).getByRole("radio", { name: "Insurance" }));
    expect(within(sheet).getByText("Get two other quotes first.")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(within(card).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Lower a bill" })).toBeNull());
    expect((await db.settings.get("bills.lower_hidden"))?.value).toBe("2026-10");
  });
});
