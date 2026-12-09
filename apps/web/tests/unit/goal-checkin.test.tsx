/**
 * Goal check-in (owner request, December 9, 2026; spec "Goal check-in"): a look at every goal on
 * the person's schedule, monthly in the first week by default. The periods and windows, the
 * schedule sheet, every action, Home (the Your month card when monthly, the `checkin` card
 * otherwise), and the destructive cases. Made-up goals and amounts only.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Entry, type Goal, openDb, seedDefaults } from "../../src/data/db.ts";
import { parseEvery } from "../../src/features/goals/CheckinScreen.tsx";
import {
  CHECKIN_HOME_SETTING,
  CHECKIN_SETTING,
  checkinPeriod,
  doneKey,
  lookedKey,
  readCheckin,
  SUGGESTED_CHECKIN,
} from "../../src/features/goals/checkin.ts";
import { addGoalEvent, createGoal } from "../../src/features/goals/useGoals.ts";
import { SEARCH_ENTRIES } from "../../src/features/search/searchIndex.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

const DEC_3 = new Date("2026-12-03T12:00:00");
const MAX = Number.MAX_SAFE_INTEGER;
let made = 0;
const nextStamp = () => new Date(new Date("2026-10-01T12:00:00").getTime() + 1000 * ++made);

async function goal(title: string, over: Partial<Goal> = {}): Promise<Goal> {
  return createGoal(
    openDb("u1"),
    {
      kind: "save",
      title,
      target_cents: 101000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-01",
      end_date: "2027-06-30",
      baseline_cents: null,
      group_id: null,
      ...over,
    } as Parameters<typeof createGoal>[1],
    nextStamp(),
  );
}

async function setting(key: string, value: unknown) {
  await openDb("u1").settings.put({ key, value, updated_at: "2026-10-01T00:00:00Z" });
}

function entry(id: string, date: string, cents: number, direction: "in" | "out", category: string) {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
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
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  } as Entry;
}

async function open(path = "/goals/check-in") {
  installFakeApi({ session: readySession() });
  const view = renderApp(path);
  await screen.findByRole("navigation", { name: "Primary" });
  return view;
}

type User = ReturnType<typeof userEvent.setup>;

/** A goal's Change sheet: everything but Keep lives there. */
async function changeSheet(user: User, row: HTMLElement, title: string) {
  await user.click(within(row).getByRole("button", { name: "Change" }));
  return screen.findByRole("dialog", { name: `Change ${title}` });
}

/** Change, then one of its actions (the sheet closes, then the action runs). */
async function choose(user: User, row: HTMLElement, title: string, action: string) {
  const sheet = await changeSheet(user, row, title);
  await user.click(within(sheet).getByRole("button", { name: action }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: `Change ${title}` })).toBeNull());
}

async function summary() {
  return screen.findByRole("region", { name: "Your check-in" });
}

/** Nothing on screen, in text or attributes, reads NaN, Infinity or undefined. */
function noBadNumbers() {
  const bad = /NaN|Infinity|undefined/;
  expect(document.body.textContent ?? "").not.toMatch(bad);
  for (const el of document.body.querySelectorAll("*"))
    for (const a of el.attributes) expect(`${a.name}=${a.value}`).not.toMatch(bad);
}

describe("checkinPeriod and the saved schedule", () => {
  const monthly = SUGGESTED_CHECKIN;
  const at = (every: string, n = 1, window_days = 7) =>
    readCheckin({ every, n, window_days, anchor: null });

  it("monthly, the first week: due on the 3rd, not on the 10th", () => {
    expect(checkinPeriod(monthly, "2026-12-03", "2026-12-03")).toEqual({
      key: "2026-12",
      start: "2026-12-01",
      end: "2026-12-31",
      due_until: "2026-12-07",
      in_window: true,
      next_start: "2027-01-01",
    });
    expect(checkinPeriod(monthly, "2026-12-07", "x").in_window).toBe(true);
    expect(checkinPeriod(monthly, "2026-12-08", "x").in_window).toBe(false);
    expect(checkinPeriod(monthly, "2026-12-10", "x").in_window).toBe(false);
  });

  it("quarters and years, across the year's end", () => {
    const q = at("quarter");
    expect(checkinPeriod(q, "2026-10-03", "x")).toMatchObject({
      key: "2026-Q4",
      start: "2026-10-01",
      end: "2026-12-31",
      in_window: true,
    });
    expect(checkinPeriod(q, "2026-11-05", "x").in_window).toBe(false);
    expect(checkinPeriod(q, "2026-12-31", "x").next_start).toBe("2027-01-01");
    expect(checkinPeriod(q, "2027-01-01", "x")).toMatchObject({ key: "2027-Q1", in_window: true });
    const y = at("year", 1, 14);
    expect(checkinPeriod(y, "2026-12-31", "x")).toMatchObject({
      key: "2026",
      end: "2026-12-31",
      in_window: false,
      next_start: "2027-01-01",
    });
    expect(checkinPeriod(y, "2027-01-14", "x")).toMatchObject({
      key: "2027",
      due_until: "2027-01-14",
      in_window: true,
    });
    expect(checkinPeriod(y, "2027-01-15", "x").in_window).toBe(false);
  });

  it("Feb 29, 2028, and an own month counted from the 31st", () => {
    expect(checkinPeriod(monthly, "2028-02-29", "x")).toMatchObject({
      key: "2028-02",
      end: "2028-02-29",
      next_start: "2028-03-01",
    });
    const m = at("months", 1);
    // From Jan 31: Feb's period starts on the 29th (the month is shorter), Mar's on the 31st.
    expect(checkinPeriod(m, "2028-02-29", "2028-01-31")).toMatchObject({
      key: "1m-2028-02-29",
      start: "2028-02-29",
      end: "2028-03-30",
      in_window: true,
    });
    expect(checkinPeriod(m, "2028-03-30", "2028-01-31").start).toBe("2028-02-29");
    expect(checkinPeriod(m, "2028-03-31", "2028-01-31").start).toBe("2028-03-31");
    const m3 = at("months", 3);
    expect(checkinPeriod(m3, "2027-01-10", "2026-10-15")).toMatchObject({
      key: "3m-2026-10-15",
      end: "2027-01-14",
    });
    expect(checkinPeriod(m3, "2027-01-15", "2026-10-15").key).toBe("3m-2027-01-15");
  });

  it("own weeks: from the anchor, before it, and a window longer than the period", () => {
    const w2 = at("weeks", 2);
    expect(checkinPeriod(w2, "2026-12-20", "2026-12-01")).toMatchObject({
      key: "2w-2026-12-15",
      start: "2026-12-15",
      end: "2026-12-28",
      due_until: "2026-12-21",
      in_window: true,
    });
    expect(checkinPeriod(w2, "2026-12-22", "2026-12-01").in_window).toBe(false);
    // Before the anchor: the period that holds today, counted back.
    expect(checkinPeriod(at("weeks", 1), "2026-12-01", "2026-12-10").start).toBe("2026-11-26");
    // A 14-day window on a one-week period: due all week, never past its end.
    expect(checkinPeriod(at("weeks", 1, 14), "2026-12-09", "2026-12-03")).toMatchObject({
      due_until: "2026-12-09",
      in_window: true,
    });
  });

  it("junk or old values heal to the suggested ones", () => {
    for (const raw of [null, undefined, "monthly", 7, [], { every: "fortnight" }])
      expect(readCheckin(raw)).toEqual(SUGGESTED_CHECKIN);
    expect(readCheckin({ every: "weeks", n: 0 })).toEqual(SUGGESTED_CHECKIN);
    expect(readCheckin({ every: "weeks", n: 53 })).toEqual(SUGGESTED_CHECKIN);
    expect(readCheckin({ every: "months", n: 25 })).toEqual(SUGGESTED_CHECKIN);
    expect(readCheckin({ every: "months", n: 1.5 })).toEqual(SUGGESTED_CHECKIN);
    for (const window_days of [0, 61, "7", 2.5, -1, MAX])
      expect(readCheckin({ every: "quarter", window_days }).window_days).toBe(7);
    expect(readCheckin({ every: "weeks", n: 6, window_days: 3, anchor: "2026-02-30" })).toEqual({
      every: "weeks",
      n: 6,
      window_days: 3,
      anchor: null,
    });
  });

  it("an own schedule reads plainly, and says what's wrong", () => {
    expect(parseEvery("6 weeks")).toEqual({ value: "weeks:6" });
    expect(parseEvery("2 Months")).toEqual({ value: "months:2" });
    expect(parseEvery("3w")).toEqual({ value: "weeks:3" });
    expect(parseEvery("53 weeks")).toEqual({ error: "Every: 1 to 52 weeks." });
    expect(parseEvery("0 weeks")).toEqual({ error: "Every: 1 to 52 weeks." });
    expect(parseEvery("25 months")).toEqual({ error: "Every: 1 to 24 months." });
    expect(parseEvery("soon")).toEqual({ error: "Enter like 6 weeks or 2 months." });
  });

  it("the screen can be found in search", () => {
    const e = SEARCH_ENTRIES.find((x) => x.path === "/goals/check-in");
    expect(e?.label).toBe("Goal check-in");
  });
});

describe("Goal check-in", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEC_3);
    made = 0;
    await seedDefaults(openDb("u1"));
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setViewportWidth(390);
    setSystemDark(false);
  });

  it("no goals: the screen says so with + New, and nothing to finish", async () => {
    await open();
    expect(await screen.findByText("No goals to check yet. Start one below.")).toBeVisible();
    expect(screen.getByRole("link", { name: "+ New" })).toHaveAttribute("href", "/goals/new");
    expect(screen.queryByRole("button", { name: "Done for now" })).toBeNull();
    noBadNumbers();
  });

  it("due on the 3rd, each goal in the person's order with this period's change", async () => {
    const travel = await goal("Travel");
    await addGoalEvent(openDb("u1"), travel.id, "deposit", "2026-11-02", 5000);
    await addGoalEvent(openDb("u1"), travel.id, "deposit", "2026-12-02", 4000);
    const card = await goal("Card", { kind: "payoff", target_cents: 200000 });
    await addGoalEvent(openDb("u1"), card.id, "balance_update", "2026-11-20", 180000);
    await addGoalEvent(openDb("u1"), card.id, "balance_update", "2026-12-01", 150000);
    const walk = await goal("Walk", {
      kind: "habit",
      target_cents: null,
      target_days: 30,
      start_date: "2026-11-20",
      end_date: null,
    });
    await addGoalEvent(openDb("u1"), walk.id, "checkin", "2026-11-30", null);
    await addGoalEvent(openDb("u1"), walk.id, "checkin", "2026-12-01", null);
    await addGoalEvent(openDb("u1"), walk.id, "checkin", "2026-12-02", null);
    await goal("Dining", {
      kind: "spend_less",
      target_cents: 29000,
      category_id: "cat-dining",
      baseline_cents: 30000,
      start_date: "2026-12-01",
      end_date: "2026-12-31",
    });
    await openDb("u1").entries.add(entry("lunch", "2026-12-02", 1250, "out", "cat-dining"));
    await open();
    const top = await summary();
    expect(within(top).getByText("Due")).toHaveClass("word--warn");
    expect(top).toHaveTextContent("Due by Dec 7");
    expect(top).toHaveTextContent("Monthly, first week");
    const names = await screen.findAllByRole("region", { name: /^(Travel|Card|Walk|Dining)$/ });
    expect(names.map((n) => n.querySelector("h2")?.textContent)).toEqual([
      "Travel",
      "Card",
      "Walk",
      "Dining",
    ]);
    const travelCard = screen.getByRole("region", { name: "Travel" });
    await waitFor(() => expect(travelCard).toHaveTextContent("This period: +$40.00 saved"));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Card" })).toHaveTextContent(
        "This period: $300.00 paid off",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Walk" })).toHaveTextContent(
        "This period: 2 check-ins",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Dining" })).toHaveTextContent(
        "This month: $12.50 spent",
      ),
    );
    // A habit has no amount or date to change; a payoff has a date, never an amount.
    // Each card has Keep and Change only; the Change sheet holds the rest.
    const user = userEvent.setup();
    const walkCard = screen.getByRole("region", { name: "Walk" });
    expect(
      within(walkCard)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Keep", "Change"]);
    let sheet = await changeSheet(user, walkCard, "Walk");
    expect(within(sheet).queryByRole("button", { name: "Change amount" })).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "Change date" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Pause" })).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Done with it" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change Walk" })).toBeNull());
    const cardCard = screen.getByRole("region", { name: "Card" });
    sheet = await changeSheet(user, cardCard, "Card");
    expect(within(sheet).queryByRole("button", { name: "Change amount" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Change date" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change Card" })).toBeNull());
    const travelSheet = await changeSheet(user, travelCard, "Travel");
    expect(within(travelSheet).getByRole("button", { name: "Change amount" })).toBeVisible();
    expect(within(travelSheet).getByRole("button", { name: "Change date" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change Travel" })).toBeNull());
    expect(screen.getByRole("link", { name: "Change your order" })).toHaveAttribute(
      "href",
      "/goals",
    );
    expect(
      screen.getByRole("link", { name: "See Your month: the rest of your month" }),
    ).toHaveAttribute("href", "/month-review");
    noBadNumbers();
  });

  it("not due on the 10th: Next, with the next start", async () => {
    vi.setSystemTime(new Date("2026-12-10T12:00:00"));
    await goal("Travel");
    await open();
    const top = await summary();
    expect(within(top).getByText("Next")).toBeVisible();
    expect(top).toHaveTextContent("Next one Jan 1");
  });

  it("Done for now marks the month, Undo takes it back, and next month is due again", async () => {
    await goal("Travel");
    const user = userEvent.setup();
    const view = await open();
    await user.click(await screen.findByRole("button", { name: "Done for now" }));
    const top = await summary();
    await waitFor(() => expect(within(top).getByText("Done")).toBeVisible());
    expect(top).toHaveTextContent("Done for December 2026");
    expect((await openDb("u1").settings.get(doneKey("2026-12")))?.value).toBe(true);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(within(top).getByText("Due")).toBeVisible());
    await user.click(screen.getByRole("button", { name: "Done for now" }));
    await waitFor(() => expect(within(top).getByText("Done")).toBeVisible());
    view.unmount();
    vi.setSystemTime(new Date("2027-01-02T12:00:00"));
    await open();
    const next = await summary();
    expect(within(next).getByText("Due")).toBeVisible();
    expect(next).toHaveTextContent("Due by Jan 7");
  });

  it("Keep marks a goal looked at for this period", async () => {
    const travel = await goal("Travel");
    const user = userEvent.setup();
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await user.click(within(row).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(row).toHaveTextContent("Looked at ✓"));
    expect((await openDb("u1").settings.get(lookedKey("2026-12")))?.value).toEqual([travel.id]);
  });

  it("Change amount: the builder's check, then the new amount", async () => {
    const travel = await goal("Travel");
    const user = userEvent.setup();
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await choose(user, row, "Travel", "Change amount");
    const sheet = await screen.findByRole("dialog", { name: "How much?" });
    const box = within(sheet).getByRole("textbox", { name: "Or any amount" });
    await user.type(box, "lots");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Enter an amount like 1,500.",
    );
    await user.clear(box);
    await user.type(box, "0");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Enter an amount like 1,500.",
    );
    await user.clear(box);
    await user.type(box, "2,000");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    await waitFor(async () =>
      expect((await openDb("u1").goals.get(travel.id))?.target_cents).toBe(200000),
    );
    await waitFor(() => expect(row).toHaveTextContent("Looked at ✓"));
  });

  it("Change date: no date in the past or before it starts; a chip saves at once", async () => {
    const travel = await goal("Travel");
    const later = await goal("Later", { start_date: "2027-03-01", end_date: "2027-09-01" });
    const user = userEvent.setup();
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await choose(user, row, "Travel", "Change date");
    let sheet = await screen.findByRole("dialog", { name: "By when?" });
    fireEvent.change(within(sheet).getByLabelText("Or pick a date"), {
      target: { value: "2026-11-01" },
    });
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Pick a date after today.");
    await user.click(within(sheet).getByRole("radio", { name: "In 3 months" }));
    await waitFor(async () =>
      expect((await openDb("u1").goals.get(travel.id))?.end_date).toBe("2027-03-03"),
    );
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "By when?" })).toBeNull());
    // A goal that starts later: a date before its start is refused.
    const laterRow = screen.getByRole("region", { name: "Later" });
    await choose(user, laterRow, "Later", "Change date");
    sheet = await screen.findByRole("dialog", { name: "By when?" });
    fireEvent.change(within(sheet).getByLabelText("Or pick a date"), {
      target: { value: "2027-01-15" },
    });
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Pick a date after it starts.",
    );
    expect((await openDb("u1").goals.get(later.id))?.end_date).toBe("2027-09-01");
  });

  it("Pause and Resume", async () => {
    const travel = await goal("Travel");
    const user = userEvent.setup();
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await choose(user, row, "Travel", "Pause");
    await waitFor(() => expect(within(row).getByText("Paused")).toBeVisible());
    expect((await openDb("u1").goals.get(travel.id))?.paused_at).toBe("2026-12-03");
    await choose(user, row, "Travel", "Resume");
    await waitFor(async () =>
      expect((await openDb("u1").goals.get(travel.id))?.paused_at).toBeNull(),
    );
  });

  it("Start over from today, with Undo", async () => {
    const travel = await goal("Travel"); // nothing in since Oct 1: behind its pace
    const user = userEvent.setup();
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await waitFor(() => expect(within(row).getByText("Behind")).toBeVisible());
    await choose(user, row, "Travel", "Start over");
    const sheet = await screen.findByRole("dialog", { name: "Start over from today?" });
    await user.click(within(sheet).getByRole("button", { name: "Start over" }));
    await waitFor(async () =>
      expect((await openDb("u1").goals.get(travel.id))?.restarted_at).toBe("2026-12-03"),
    );
    await waitFor(() => expect(row).toHaveTextContent("Looked at ✓"));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(async () =>
      expect((await openDb("u1").goals.get(travel.id))?.restarted_at).toBeNull(),
    );
  });

  it("Done with it: a sheet says history stays; it leaves the list; Undo brings it back", async () => {
    const travel = await goal("Travel");
    await goal("Car");
    const user = userEvent.setup();
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await choose(user, row, "Travel", "Done with it");
    const sheet = await screen.findByRole("dialog", { name: "Done with this goal?" });
    expect(sheet).toHaveTextContent("It leaves your list. Its history stays.");
    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    expect((await openDb("u1").goals.get(travel.id))?.status).toBe("active");
    await choose(user, row, "Travel", "Done with it");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Done with this goal?" })).getByRole(
        "button",
        { name: "Done with it" },
      ),
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Travel" })).toBeNull());
    expect((await openDb("u1").goals.get(travel.id))?.status).toBe("archived");
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("region", { name: "Travel" })).toBeVisible();
    expect((await openDb("u1").goals.get(travel.id))?.status).toBe("active");
  });

  it("the schedule: suggested first, the others, your own with its limits, Back to suggested", async () => {
    await goal("Travel");
    const user = userEvent.setup();
    await open("/goals/check-in?adjust=1");
    const sheet = await screen.findByRole("dialog", { name: "Your check-in" });
    expect(await within(sheet).findByRole("radio", { name: "Monthly (suggested)" })).toBeChecked();
    expect(within(sheet).getByRole("radio", { name: "First week (suggested)" })).toBeChecked();
    await user.click(within(sheet).getByText("Quarterly", { exact: true }));
    await waitFor(async () =>
      expect(readCheckin((await openDb("u1").settings.get(CHECKIN_SETTING))?.value).every).toBe(
        "quarter",
      ),
    );
    await waitFor(() =>
      expect(within(sheet).getByRole("radio", { name: "Quarterly" })).toBeChecked(),
    );
    const every = within(sheet).getByRole("textbox", { name: "Or your own, like 6 weeks" });
    const everyRow = every.closest(".own-choice") as HTMLElement;
    await user.type(every, "60 weeks");
    await user.click(within(everyRow).getByRole("button", { name: "Use" }));
    expect(within(everyRow).getByRole("alert")).toHaveTextContent("Every: 1 to 52 weeks.");
    await user.clear(every);
    await user.type(every, "6 weeks");
    await user.click(within(everyRow).getByRole("button", { name: "Use" }));
    await waitFor(async () =>
      expect((await openDb("u1").settings.get(CHECKIN_SETTING))?.value).toEqual({
        every: "weeks",
        n: 6,
        window_days: 7,
        anchor: "2026-12-03",
      }),
    );
    await waitFor(() =>
      expect(within(sheet).getByRole("textbox", { name: /Or your own/ })).toHaveValue("6 weeks"),
    );
    const days = within(sheet).getByRole("textbox", { name: "Your own number of days" });
    const daysRow = days.closest(".own-choice") as HTMLElement;
    await user.type(days, "0");
    await user.click(within(daysRow).getByRole("button", { name: "Use" }));
    expect(within(daysRow).getByRole("alert")).toHaveTextContent("Within: 1 to 60 days.");
    await user.clear(days);
    await user.type(days, "10");
    await user.click(within(daysRow).getByRole("button", { name: "Use" }));
    await waitFor(async () =>
      expect(
        readCheckin((await openDb("u1").settings.get(CHECKIN_SETTING))?.value).window_days,
      ).toBe(10),
    );
    await user.click(within(sheet).getByRole("button", { name: "Back to suggested" }));
    await waitFor(async () => {
      const s = readCheckin((await openDb("u1").settings.get(CHECKIN_SETTING))?.value);
      expect([s.every, s.window_days]).toEqual(["month", 7]);
    });
    await waitFor(() =>
      expect(within(sheet).getByRole("radio", { name: "Monthly (suggested)" })).toBeChecked(),
    );
    await user.click(within(sheet).getByRole("switch", { name: /Don't remind me on Home/ }));
    await waitFor(async () =>
      expect((await openDb("u1").settings.get(CHECKIN_HOME_SETTING))?.value).toBe(false),
    );
  });

  it("monthly: the Your month card gets Check in on goals, then Goals checked ✓", async () => {
    await goal("Travel");
    await openDb("u1").entries.bulkAdd([
      entry("pay-nov", "2026-11-01", 300000, "in", "cat-paycheck"),
      entry("rent-nov", "2026-11-02", 150000, "out", "cat-rent"),
    ]);
    const user = userEvent.setup();
    const view = await open("/");
    const check = await screen.findByRole("link", { name: "Check in on goals" });
    const card = check.closest("section") as HTMLElement;
    expect(within(card).getByRole("heading", { name: "Your month" })).toBeVisible();
    expect(
      await within(card).findByRole("link", {
        name: /See Your month: November 2026: \$1,500.00 kept/,
      }),
    ).toHaveAttribute("href", "/month-review");
    // Never a second card in the first week.
    expect(screen.queryByRole("link", { name: /Goal check-in, due/ })).toBeNull();
    await user.click(check);
    await user.click(await screen.findByRole("button", { name: "Done for now" }));
    await waitFor(async () =>
      expect((await openDb("u1").settings.get(doneKey("2026-12")))?.value).toBe(true),
    );
    view.unmount();
    await open("/");
    expect(await screen.findByRole("link", { name: "Goals checked ✓" })).toBeVisible();
  });

  it("monthly with no month to show: the card is the check-in alone, gone once done", async () => {
    await goal("Travel");
    await open("/");
    const check = await screen.findByRole("link", { name: "Check in on goals" });
    const card = check.closest("section") as HTMLElement;
    expect(within(card).getByText("Due")).toBeVisible();
    expect(within(card).queryByRole("link", { name: /See Your month/ })).toBeNull();
    await setting(doneKey("2026-12"), true);
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Check in on goals" })).toBeNull(),
    );
    expect(screen.queryByRole("link", { name: "Goals checked ✓" })).toBeNull();
  });

  it("no goals or Home switched off: nothing on Home", async () => {
    await open("/");
    await screen.findByRole("link", { name: /Kept this month/ });
    expect(screen.queryByRole("link", { name: "Check in on goals" })).toBeNull();
  });

  it("Home switched off: no action on Home; the screen still opens", async () => {
    await goal("Travel");
    await setting(CHECKIN_HOME_SETTING, false);
    await open("/");
    await screen.findByRole("link", { name: /Kept this month/ });
    expect(screen.queryByRole("link", { name: "Check in on goals" })).toBeNull();
  });

  it("quarterly: Home's Goal check-in card only while due and not done", async () => {
    vi.setSystemTime(new Date("2026-10-03T12:00:00"));
    await goal("Travel");
    await setting(CHECKIN_SETTING, { every: "quarter", n: 1, window_days: 7, anchor: null });
    const view = await open("/");
    const card = await screen.findByRole("link", { name: "Goal check-in, due by Oct 7" });
    expect(card).toHaveTextContent("1 goal to look at");
    expect(card).toHaveAttribute("href", "/goals/check-in");
    // The monthly action is not on Your month for a quarterly schedule.
    expect(screen.queryByRole("link", { name: "Check in on goals" })).toBeNull();
    await setting(doneKey("2026-Q4"), true);
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Goal check-in, due/ })).toBeNull(),
    );
    view.unmount();
    vi.setSystemTime(new Date("2026-11-05T12:00:00"));
    await open("/");
    await screen.findByRole("link", { name: /Kept this month/ });
    expect(screen.queryByRole("link", { name: /Goal check-in, due/ })).toBeNull();
  });

  it("quarterly: The rest of your quarter opens Money in & out on the last 3 months", async () => {
    await goal("Travel");
    await setting(CHECKIN_SETTING, { every: "quarter", n: 1, window_days: 7, anchor: null });
    const user = userEvent.setup();
    await open();
    await user.click(
      await screen.findByRole("link", {
        name: "See the last 3 months: the rest of your quarter",
      }),
    );
    expect(await screen.findByRole("radio", { name: "the last 3 months" })).toBeChecked();
  });

  it("the Goals tab has a small Check in link while due", async () => {
    await goal("Travel");
    await open("/goals");
    expect(await screen.findByRole("link", { name: "Check in" })).toHaveAttribute(
      "href",
      "/goals/check-in",
    );
    expect(screen.getByText(/due by Dec 7/)).toBeVisible();
  });

  it("paused, reached, archived and challenge goals: only goals in progress or paused", async () => {
    await goal("Paused", { paused_at: "2026-11-01", pauses: [{ start: "2026-11-01", end: null }] });
    const reached = await goal("Reached", { target_cents: 1000 });
    await openDb("u1").goals.update(reached.id, { status: "reached" });
    const gone = await goal("Gone");
    await openDb("u1").goals.update(gone.id, { status: "archived" });
    await goal("Group", { group_id: "grp-1" });
    const fresh = await goal("Fresh", { start_date: "2026-12-02" });
    await addGoalEvent(openDb("u1"), fresh.id, "deposit", "2026-12-02", 2500);
    await open();
    const rows = await screen.findAllByRole("region", {
      name: /^(Paused|Fresh|Reached|Gone|Group)$/,
    });
    expect(rows.map((r) => r.querySelector("h2")?.textContent)).toEqual(["Paused", "Fresh"]);
    const user = userEvent.setup();
    const sheet = await changeSheet(user, rows[0] as HTMLElement, "Paused");
    expect(within(sheet).getByRole("button", { name: "Resume" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(rows[1]).toHaveTextContent("This period: +$25.00 saved"));
  });

  it("25 goals, huge amounts, and Hide amounts with no number showing", async () => {
    for (let i = 0; i < 25; i++) await goal(`G${i}`);
    const huge = await goal("Huge", { target_cents: MAX });
    // Two deposits past 2^53 − 1 together: too large to add up, said plainly.
    await addGoalEvent(openDb("u1"), huge.id, "deposit", "2026-12-01", MAX - 1);
    await addGoalEvent(openDb("u1"), huge.id, "deposit", "2026-12-02", MAX - 1);
    const big = await goal("Big", { target_cents: MAX });
    await addGoalEvent(openDb("u1"), big.id, "deposit", "2026-12-01", MAX - 1);
    setAmountsHidden(true);
    await open();
    await waitFor(() =>
      expect(screen.getAllByRole("region", { name: /^G[0-9]+$/ })).toHaveLength(25),
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Huge" })).toHaveTextContent(
        "This period: too large to show",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Big" })).toHaveTextContent(
        "This period: +$••• saved",
      ),
    );
    expect(document.body.textContent).not.toMatch(/\$[0-9]/);
    for (const el of document.body.querySelectorAll("[aria-label]"))
      expect(el.getAttribute("aria-label")).not.toMatch(/\$[0-9]/);
    noBadNumbers();
  });

  it("Hide amounts on Home's Your month card, labels too", async () => {
    await goal("Travel");
    await openDb("u1").entries.bulkAdd([
      entry("pay-nov", "2026-11-01", 300000, "in", "cat-paycheck"),
    ]);
    setAmountsHidden(true);
    await open("/");
    expect(
      await screen.findByRole("link", { name: "See Your month: November 2026: $••• kept" }),
    ).toBeVisible();
    for (const el of document.body.querySelectorAll("[aria-label]"))
      expect(el.getAttribute("aria-label")).not.toMatch(/\$[0-9]/);
  });

  it("junk settings still open a working screen", async () => {
    await goal("Travel");
    await setting(CHECKIN_SETTING, { every: "weeks", n: "six", window_days: "x", anchor: 5 });
    await setting(doneKey("2026-12"), "yes");
    await setting(lookedKey("2026-12"), { not: "a list" });
    await setting(CHECKIN_HOME_SETTING, "maybe");
    await open();
    const top = await summary();
    expect(within(top).getByText("Due")).toBeVisible();
    expect(top).toHaveTextContent("Monthly, first week");
    expect(await screen.findByRole("region", { name: "Travel" })).not.toHaveTextContent("Looked");
    noBadNumbers();
  });

  it.each([
    [320, false],
    [1400, true],
  ])("at %ipx (dark %s): no axe violations, nothing broken", async (width, dark) => {
    setViewportWidth(width);
    setSystemDark(dark);
    const travel = await goal("Travel");
    await addGoalEvent(openDb("u1"), travel.id, "deposit", "2026-12-02", 4000);
    await goal("Walk", {
      kind: "habit",
      target_cents: null,
      target_days: 14,
      start_date: "2026-12-01",
      end_date: null,
    });
    await open();
    const row = await screen.findByRole("region", { name: "Travel" });
    await waitFor(() => expect(row).toHaveTextContent("This period: +$40.00 saved"));
    const results = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    noBadNumbers();
  });
});
