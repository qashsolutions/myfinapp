/**
 * Covered until on Home (December 8, 2026): how many days the money lasts before the forecast
 * first dips below the cushion, drawn as a bar or as the days, the choice kept on this device.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { PLANNED_SETTING } from "../../src/features/forecast/planned.ts";
import { COVERED_VIEW_KEY } from "../../src/features/home/CoveredCard.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

async function seed({ anchor = true, planCents = 0 } = {}) {
  const db = openDb("u1");
  await seedDefaults(db);
  if (anchor)
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-10-10",
      balance_cents: 100000,
      source: "user",
      created_at: "2026-10-10T00:00:00Z",
    });
  // Pay is known, so the forecast may call a day short.
  await db.settings.put({
    key: "pay",
    value: {
      amount_cents: 245000,
      frequency: "biweekly",
      next_payday: "2026-10-30",
      monthly_cents: 530833,
    },
    updated_at: "2026-10-09T00:00:00Z",
  });
  if (planCents > 0)
    await db.settings.put({
      key: PLANNED_SETTING,
      value: [{ id: "p1", label: "Car repair", cents: planCents, date: "2026-10-22" }],
      updated_at: "2026-10-09T00:00:00Z",
    });
  return db;
}

async function findCard() {
  return screen.findByRole("region", { name: "Covered until" });
}

describe("Covered until on Home (December 8, 2026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    try {
      localStorage.removeItem(COVERED_VIEW_KEY);
    } catch {
      /* none */
    }
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts the days until the first short day and names it", async () => {
    // $1,000 today; a $1,500 repair on Oct 22 takes it below the cushion: 12 days.
    await seed({ planCents: 150000 });
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await findCard();
    expect(within(card).getByText("Short")).toBeInTheDocument();
    expect(card).toHaveTextContent("12 days");
    expect(card).toHaveTextContent("Covered until Oct 22. An estimate from your own history.");
    expect(
      within(card).getByRole("link", { name: "Covered until, open Next 30 days" }),
    ).toHaveAttribute("href", "/forecast");
    expect(within(card).getByRole("img")).toHaveAccessibleName("Covered 12 of 30 days");
  });

  it("says Covered through the whole window with no short day", async () => {
    await seed();
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await findCard();
    expect(within(card).getByText("Covered")).toBeInTheDocument();
    expect(card).toHaveTextContent("30+ days");
    expect(card).toHaveTextContent("Covered past Nov 9.");
  });

  it("is hidden with no balance to start from", async () => {
    await seed({ anchor: false });
    installFakeApi({ session: readySession() });
    renderApp("/");
    await screen.findByRole("link", { name: "Open the next 30 days" });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Open the next 30 days" })).toHaveTextContent(
        "Add your balance",
      ),
    );
    expect(screen.queryByRole("region", { name: "Covered until" })).toBeNull();
  });

  it("switches to Days, and remembers it", async () => {
    const user = userEvent.setup();
    await seed({ planCents: 150000 });
    installFakeApi({ session: readySession() });
    const { unmount } = renderApp("/");
    let card = await findCard();
    expect(within(card).getByRole("radio", { name: "Bar" })).toBeChecked();
    await user.click(within(card).getByRole("radio", { name: "Days" }));
    expect(within(card).getByRole("img")).toHaveAccessibleName(
      "12 of 31 days covered, short from Oct 22",
    );
    // One cell a day: 12 green, then red from Oct 22.
    const cells = card.querySelectorAll(".covered__day");
    expect(cells).toHaveLength(31);
    expect(card.querySelectorAll(".covered__day--ok")).toHaveLength(12);
    expect(cells[0]).toHaveClass("covered__day--today");
    expect(localStorage.getItem(COVERED_VIEW_KEY)).toBe("days");

    unmount();
    renderApp("/");
    card = await findCard();
    expect(within(card).getByRole("radio", { name: "Days" })).toBeChecked();
    expect(card.querySelectorAll(".covered__day")).toHaveLength(31);
  });

  it("a card that appears above it never draws it anew (one list on Home, December 9, 2026)", async () => {
    // Home drew its first three cards and the rest as two lists around the backup tip, so a
    // card that came into view above moved Covered from one list to the other and React made it
    // from scratch: it blinked and forgot Days. Money flow appears once the month has money.
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const db = await seed();
    await db.settings.put({
      key: "home.layout",
      value: { order: ["worth", "flow", "covered", "kept"], hidden: [] },
      updated_at: "2026-10-09T00:00:00Z",
    });
    installFakeApi({ session: readySession() });
    renderApp("/");
    const before = await findCard();
    await user.click(within(before).getByRole("radio", { name: "Days" }));
    await db.entries.bulkAdd(
      (["in", "out"] as const).map((direction, n) => ({
        id: `e${n}`,
        date: "2026-10-05",
        amount_cents: direction === "in" ? 300000 : 20000,
        direction,
        merchant: direction === "in" ? "ACME PAYROLL" : "CORNER CAFE",
        clean_description: direction === "in" ? "ACME PAYROLL" : "CORNER CAFE",
        raw_description: null,
        category_id: direction === "in" ? "cat-paycheck" : "cat-dining",
        account_id: "acct-cash",
        source: "manual",
        receipt_id: null,
        import_id: null,
        is_transfer: false,
        transfer_pair_id: null,
        split_parent_id: null,
        is_recurring: false,
        created_at: "2026-10-05T00:00:00Z",
        updated_at: "2026-10-05T00:00:00Z",
      })),
    );
    await screen.findByRole("region", { name: "Money flow" });
    const after = await findCard();
    expect(after).toBe(before);
    expect(within(after).getByRole("radio", { name: "Days" })).toBeChecked();
  });
});
