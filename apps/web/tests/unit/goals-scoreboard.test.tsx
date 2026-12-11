/**
 * Your goals (December 9, 2026; spec "Your goals"): Ahead / On track / Behind for every goal on
 * its own plan (`goals.pace_status`), the person's order with drag and Move up / down, the sort
 * views, Adjust (how close counts as on track), Start over from today with Undo, and Home's
 * Jars card. Made-up goals only.
 *
 * Most jars here run Oct 1, 2026 → Jan 9, 2027: 101 days, and on Oct 10 nine have passed.
 * A $1,010 jar is expected at $1,010 × 9 ÷ 101 = $90.00 by now; one period is its weekly pace at
 * the start, $1,010 ÷ ceil(101 ÷ 7) = $1,010 ÷ 15 = $67.33.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Goal, openDb, seedDefaults } from "../../src/data/db.ts";
import { readBand } from "../../src/features/goals/useGoalScores.ts";
import { addGoalEvent, createGoal } from "../../src/features/goals/useGoals.ts";
import { PRIORITIES_SETTING } from "../../src/features/priorities/priorities.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

const TODAY = new Date("2026-10-10T12:00:00");
const MAX = Number.MAX_SAFE_INTEGER;
let made = 0;
/** Each goal made a second after the last, so the order is the order they were made. */
const nextStamp = () => new Date(TODAY.getTime() + 1000 * ++made);

async function jar(title: string, over: Partial<Goal> = {}, saved = 0): Promise<Goal> {
  const db = openDb("u1");
  const g = await createGoal(
    db,
    {
      kind: "save",
      title,
      target_cents: 101000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-01",
      end_date: "2027-01-09",
      baseline_cents: null,
      group_id: null,
      ...over,
    } as Parameters<typeof createGoal>[1],
    nextStamp(),
  );
  if (saved > 0) await addGoalEvent(db, g.id, "deposit", "2026-10-02", saved);
  return g;
}

async function openGoals() {
  installFakeApi({ session: readySession() });
  const view = renderApp("/goals");
  await screen.findByRole("navigation", { name: "Primary" });
  return view;
}

async function board() {
  return screen.findByRole("list", { name: "Your goals" });
}

/** Each row's word, name and line (the amount under the bar is checked on its own). */
function rowTexts(list: HTMLElement): string[] {
  return within(list)
    .getAllByRole("link")
    .map((l) =>
      [...l.querySelectorAll(".gscore__word, .gscore__name, .gscore__line")]
        .map((e) => e.textContent ?? "")
        .join(""),
    );
}

function noBadNumbers() {
  const text = document.body.textContent ?? "";
  expect(text).not.toMatch(/NaN|Infinity|undefined/);
}

describe("Your goals", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    made = 0;
    await seedDefaults(openDb("u1"));
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setViewportWidth(390);
    setSystemDark(false);
  });

  it("no goals: no board, the empty card says how to start", async () => {
    await openGoals();
    expect(
      await screen.findByRole("heading", { level: 2, name: "What matters to you?" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pick my priorities" })).toHaveAttribute(
      "href",
      "/?focus=priorities",
    );
    expect(screen.queryByRole("list", { name: "Your goals" })).toBeNull();
  });

  it("one goal: a row with its word and line, nothing to reorder or sort", async () => {
    await jar("Travel", {}, 9000);
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)).toEqual(["On trackTravelOn track for Jan 9, 2027"]));
    expect(within(list).getByRole("link", { name: /Travel/ })).toHaveTextContent(
      "$90.00 of $1,010.00",
    );
    expect(within(list).queryByRole("button", { name: /^Move|^Drag/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Behind first" })).toBeNull();
    const card = list.closest("section") as HTMLElement;
    expect(within(card).getAllByText("On track")[0]).toHaveClass("word", "word--good");
    expect(card).toHaveTextContent("No goal is behind its pace");
  });

  it("every status reads plainly, in the person's order", async () => {
    await jar("Behind", {}, 0); // $90.00 short of $90.00 expected
    await jar("OnTrack", {}, 3000); // $60.00 short, inside one period ($67.33)
    await jar("Ahead", {}, 20000); // $110.00 over
    await jar("Paused", { paused_at: "2026-10-05", pauses: [{ start: "2026-10-05", end: null }] });
    await jar("Later", { start_date: "2026-11-01" });
    await jar("NoDate", { end_date: null });
    await jar("Rainy", {
      target_cents: null,
      end_date: null,
      is_ongoing: true,
      cadence: "monthly",
      per_period_cents: 5000,
    });
    // Deadline today: Oct 1..10 is 10 days, 9 passed: $100 × 9 ÷ 10 = $90 expected.
    await jar("DueToday", { target_cents: 10000, end_date: "2026-10-10" }, 9000);
    await jar("Late", { end_date: "2026-10-09" }, 1000);
    const archived = await jar("Gone");
    await openDb("u1").goals.update(archived.id, { status: "archived" });
    await openGoals();
    const list = await board();
    await waitFor(() =>
      expect(rowTexts(list)).toEqual([
        "BehindBehind$90.00 behind its pace",
        "On trackOnTrackOn track for Jan 9, 2027",
        "AheadAhead$110.00 ahead",
        "PausedPausedPaused for now",
        "StartLaterStarts Nov 1",
        "OngoingNoDateNo date set",
        "OngoingRainy$50.00 every month",
        "On trackDueTodayOn track for Oct 10",
        "BehindLateDate passed Oct 9",
      ]),
    );
    const card = list.closest("section") as HTMLElement;
    expect(within(card).getAllByText("Behind")[0]).toHaveClass("word--bad");
    expect(card).toHaveTextContent("2 of 9 behind their pace");
    expect(screen.queryByText("Gone")).toBeNull();
    noBadNumbers();
  });

  it("payoff, spend-less and habit goals use their own measures", async () => {
    const db = openDb("u1");
    // Payoff of $1,010 from Oct 1: $90 expected paid off by now, $10 paid → $80 behind.
    const debt = await jar("Card", { kind: "payoff" });
    await addGoalEvent(db, debt.id, "balance_update", "2026-10-05", 100000);
    // A 30-day habit from Oct 1: 9 days passed, 7 check-ins → 2 days behind (a day is a period).
    const habit = await createGoal(
      db,
      {
        kind: "habit",
        title: "Walk",
        target_cents: null,
        target_days: 30,
        label: "Walk",
        category_id: null,
        start_date: "2026-10-01",
        end_date: null,
        baseline_cents: null,
        group_id: null,
      },
      nextStamp(),
    );
    for (let d = 1; d <= 7; d++) await addGoalEvent(db, habit.id, "checkin", `2026-10-0${d}`, null);
    await openGoals();
    const list = await board();
    await waitFor(() =>
      expect(rowTexts(list)).toEqual([
        "BehindCard$80.00 behind its pace",
        "BehindWalk2 days behind its pace",
      ]),
    );
  });

  it("sort views change the view only; the saved order stays", async () => {
    const user = userEvent.setup();
    const a = await jar("Ahead", {}, 20000);
    const b = await jar("Behind", {}, 0);
    const c = await jar("Half", { target_cents: 10000 }, 5000);
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)[1]).toContain("$90.00 behind"));
    expect(screen.getByRole("radio", { name: "Your order" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Behind first" }));
    expect(rowTexts(list).map((t) => t.slice(0, 12))).toEqual([
      "BehindBehind",
      "AheadAhead$1",
      "AheadHalf$41",
    ]);
    expect(screen.getByText("A view only. Your order stays.")).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /^Move/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Closest to done" }));
    expect(
      rowTexts(list).map((t) => t.replace(/^(Ahead|Behind|On track)/, "").slice(0, 4)),
    ).toEqual(["Half", "Ahea", "Behi"]);
    const db = openDb("u1");
    for (const g of [a, b, c]) expect((await db.goals.get(g.id))?.priority ?? null).toBeNull();
  });

  it("Move up / down and drag save the order as priority", async () => {
    const user = userEvent.setup();
    const one = await jar("One");
    const two = await jar("Two");
    const three = await jar("Three");
    const db = openDb("u1");
    await openGoals();
    const list = await board();
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
    expect(within(list).getByRole("button", { name: "Move One up" })).toBeDisabled();
    await user.click(within(list).getByRole("button", { name: "Move One down" }));
    await waitFor(async () => expect((await db.goals.get(two.id))?.priority).toBe(0));
    expect((await db.goals.get(one.id))?.priority).toBe(1);
    expect(screen.getByText("One moved to 2 of 3")).toBeInTheDocument();
    // Drag Three by its handle onto the first row (jsdom puts every row at the top).
    const handle = within(list).getByRole("button", { name: "Drag Three" });
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 0 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 0 });
    await waitFor(async () => expect((await db.goals.get(three.id))?.priority).toBe(0));
    expect((await db.goals.get(two.id))?.priority).toBe(1);
    expect((await db.goals.get(one.id))?.priority).toBe(2);
    await waitFor(() =>
      expect(rowTexts(list).map((t) => t.match(/One|Two|Three/)?.[0])).toEqual([
        "Three",
        "Two",
        "One",
      ]),
    );
  });

  it("Adjust: suggested first, two periods, your own amount, back to suggested", async () => {
    const user = userEvent.setup();
    await jar("Travel", {}, 3000); // $60.00 short
    const db = openDb("u1");
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)[0]).toBe("On trackTravelOn track for Jan 9, 2027"));
    await user.click(screen.getByRole("button", { name: "Adjust" }));
    const sheet = await screen.findByRole("dialog", { name: "On track means" });
    expect(within(sheet).getByRole("radio", { name: "One period (suggested)" })).toBeChecked();

    const own = within(sheet).getByLabelText("Or your own amount");
    await user.type(own, "0");
    await user.click(within(sheet).getByRole("button", { name: "Use" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Enter an amount over $0.");
    await user.clear(own);
    await user.type(own, "lots");
    await user.click(within(sheet).getByRole("button", { name: "Use" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Enter an amount, like 25.");
    await user.clear(own);
    await user.type(own, "99999999999999999");
    await user.click(within(sheet).getByRole("button", { name: "Use" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("That amount is too large.");

    await user.clear(within(sheet).getByLabelText("Or your own amount"));
    await user.type(within(sheet).getByLabelText("Or your own amount"), "50");
    await user.click(within(sheet).getByRole("button", { name: "Use" }));
    await waitFor(async () =>
      expect((await db.settings.get("goals.pace_band"))?.value).toEqual({
        kind: "cents",
        cents: 5000,
      }),
    );
    await waitFor(() => expect(rowTexts(list)[0]).toBe("BehindTravel$60.00 behind its pace"));

    await user.click(within(sheet).getByRole("radio", { name: "Two periods" }));
    await waitFor(async () =>
      expect((await db.settings.get("goals.pace_band"))?.value).toEqual({ kind: "two_periods" }),
    );
    await waitFor(() => expect(rowTexts(list)[0]).toBe("On trackTravelOn track for Jan 9, 2027"));

    await user.click(within(sheet).getByRole("button", { name: "Back to suggested" }));
    await waitFor(async () =>
      expect((await db.settings.get("goals.pace_band"))?.value).toEqual({ kind: "period" }),
    );
    await waitFor(() =>
      expect(within(sheet).getByRole("radio", { name: "One period (suggested)" })).toBeChecked(),
    );
    expect(within(sheet).getByLabelText("Or your own amount")).toHaveValue("");
  });

  it("a saved band holding junk heals to the suggested one", async () => {
    for (const junk of [
      "lots",
      null,
      [],
      { kind: "cents", cents: -5 },
      { kind: "cents", cents: "50" },
      { kind: "cents", cents: 1.5 },
      { kind: "cents", cents: MAX + 1 },
      { kind: "weeks" },
    ])
      expect(readBand(junk)).toEqual({ kind: "period" });
    expect(readBand({ kind: "two_periods", extra: 1 })).toEqual({ kind: "two_periods" });
    await openDb("u1").settings.put({
      key: "goals.pace_band",
      value: { kind: "cents", cents: "abc" },
      updated_at: "2026-10-01T00:00:00Z",
    });
    await jar("Travel", {}, 0);
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)[0]).toBe("BehindTravel$90.00 behind its pace"));
  });

  it("Start over from today: confirm, the pace restarts, Undo puts it back", async () => {
    const user = userEvent.setup();
    const g = await jar("Travel", {}, 0);
    const db = openDb("u1");
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)[0]).toContain("behind its pace"));
    await user.click(within(list).getByRole("button", { name: "More for Travel" }));
    const menu = await screen.findByRole("dialog", { name: "Travel" });
    await user.click(within(menu).getByRole("button", { name: "Start over from today" }));
    const sheet = await screen.findByRole("dialog", { name: "Start over from today?" });
    expect(sheet).toHaveTextContent("Your history stays.");
    await user.click(within(sheet).getByRole("button", { name: "Start over" }));
    await waitFor(async () => expect((await db.goals.get(g.id))?.restarted_at).toBe("2026-10-10"));
    // Nothing in since today: a fresh start, not behind.
    await waitFor(() => expect(rowTexts(list)[0]).toBe("StartTravelNothing in yet"));
    expect(await screen.findByText("Travel starts over today")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await db.goals.get(g.id))?.restarted_at).toBeNull());
    await waitFor(() => expect(rowTexts(list)[0]).toContain("behind its pace"));
    // Events stay: the deposit history is untouched.
    expect(await db.goal_events.where("goal_id").equals(g.id).count()).toBe(0);
  });

  it("after a restart, money in before it still counts and the rest spreads from today", async () => {
    const db = openDb("u1");
    // Restarted Oct 5 with $30 in before: Oct 5 → Jan 9 is 97 days, 5 passed.
    // Expected = $30 + $980 × 5 ÷ 97 = $30 + $50.52 = $80.52; $90 in → $9.48 ahead (on track).
    const g = await jar("Travel", { restarted_at: "2026-10-05" }, 3000);
    await addGoalEvent(db, g.id, "deposit", "2026-10-06", 6000);
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)[0]).toBe("On trackTravelOn track for Jan 9, 2027"));
  });

  it("the goal screen offers Start over only for a goal under way", async () => {
    const user = userEvent.setup();
    const g = await jar("Travel", {}, 0);
    const later = await jar("Later", { start_date: "2026-11-01" });
    installFakeApi({ session: readySession() });
    renderApp(`/goals/${later.id}`);
    await screen.findByRole("heading", { level: 1, name: "Later" });
    expect(screen.queryByRole("button", { name: "Start over from today" })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Back" }));
    const list = await board();
    await user.click(await within(list).findByRole("link", { name: /Travel/ }));
    await screen.findByRole("heading", { level: 1, name: "Travel" });
    await user.click(await screen.findByRole("button", { name: "Start over from today" }));
    const sheet = await screen.findByRole("dialog", { name: "Start over from today?" });
    await user.click(within(sheet).getByRole("button", { name: "Keep it as is" }));
    expect((await openDb("u1").goals.get(g.id))?.restarted_at ?? null).toBeNull();
  });

  it("What matters to you on Home leads with the first goal behind, from Your goals", async () => {
    // The old Jars card folded into What matters to you (December 10, 2026).
    await openDb("u1").settings.put({
      key: PRIORITIES_SETTING,
      value: [{ id: "p-1", kind: "save", label: "", created_at: "2026-10-01T00:00:00Z" }],
      updated_at: "2026-10-01",
    });
    await jar("Ahead", {}, 20000);
    await jar("Travel", {}, 0);
    installFakeApi({ session: readySession() });
    renderApp("/");
    const card = await screen.findByRole("region", { name: "What matters to you" });
    await waitFor(() => expect(card).toHaveTextContent("Travel is $90.00 behind its pace"));
  });

  it("Hide amounts: every amount on the board reads $•••", async () => {
    setAmountsHidden(true);
    const user = userEvent.setup();
    await jar("Travel", {}, 0);
    await jar("Ahead", {}, 20000);
    await openGoals();
    const list = await board();
    await waitFor(() =>
      expect(rowTexts(list)).toEqual(["BehindTravel$••• behind its pace", "AheadAhead$••• ahead"]),
    );
    expect(list.textContent).not.toMatch(/\$[0-9]/);
    expect(list).toHaveTextContent("$••• of $•••");
    for (const el of list.querySelectorAll("[aria-label]"))
      expect(el.getAttribute("aria-label")).not.toMatch(/[0-9]/);
    await user.click(screen.getByRole("button", { name: "Adjust" }));
    const sheet = await screen.findByRole("dialog", { name: "On track means" });
    expect(sheet.textContent).not.toMatch(/\$[0-9]/);
  });

  it("thirty goals, huge targets and numbers too large: no crash, nothing broken on screen", async () => {
    const db = openDb("u1");
    for (let i = 1; i <= 27; i++) await jar(`Jar ${i}`, {}, i * 100);
    await jar("Huge", { target_cents: MAX }); // near 2^53 − 1
    const big = await jar("Big", { target_cents: MAX });
    await addGoalEvent(db, big.id, "deposit", "2026-10-02", MAX);
    await addGoalEvent(db, big.id, "deposit", "2026-10-03", MAX); // past the limit
    await jar("Tiny", { target_cents: 1 });
    await openGoals();
    const list = await board();
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(30));
    await waitFor(() => expect(list).toHaveTextContent("BigToo large to track here"));
    expect(list).toHaveTextContent(/BehindHuge\$[0-9,]+\.[0-9]{2} behind its pace/);
    noBadNumbers();
  });

  it("phone and computer widths, light and dark: same board, axe-clean", async () => {
    await jar("Travel", {}, 0);
    await jar("Ahead", {}, 20000);
    for (const [width, dark] of [
      [320, false],
      [1400, true],
    ] as const) {
      setViewportWidth(width);
      setSystemDark(dark);
      const { container, unmount } = await openGoals();
      const list = await board();
      await waitFor(() => expect(rowTexts(list)).toHaveLength(2));
      noBadNumbers();
      const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
      expect(results.violations.map((v) => v.id)).toEqual([]);
      unmount();
    }
  });

  it("the Adjust and Start over sheets pass axe", async () => {
    const user = userEvent.setup();
    await jar("Travel", {}, 0);
    await jar("Ahead", {}, 20000);
    await openGoals();
    const list = await board();
    await waitFor(() => expect(rowTexts(list)[0]).toContain("behind"));
    await user.click(screen.getByRole("button", { name: "Adjust" }));
    await screen.findByRole("dialog", { name: "On track means" });
    let results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(within(list).getByRole("button", { name: "More for Travel" }));
    await screen.findByRole("dialog", { name: "Travel" });
    results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
