import { addDays, addMonths, type Day, daysUntil, iso, parseDate } from "@stackd/rules/dates";
import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import type { Goal, GoalEvent, StackdDb } from "../../data/db.ts";
import { goalProgress } from "../../engine/bridge.ts";
import {
  dayOf,
  formatDay,
  formatMonth,
  formatMonthAbbr,
  formatMonthShort,
} from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { progressRuleInput } from "./useGoals.ts";

/**
 * Goal check-in (owner request, December 9, 2026; spec "Goal check-in"): a look at every goal on
 * the person's own schedule. Monthly in the first week is the suggested one; they can pick
 * quarterly, yearly or their own every N weeks / N months, and how many days at the start of
 * each period count as "due". Kept in `settings` (synced like other settings); nothing is ever
 * sent, pushed or emailed (owner: no nagging).
 */

export const CHECKIN_SETTING = "goals.checkin";
/** "Show on Home" (true unless switched off); the screen stays reachable either way. */
export const CHECKIN_HOME_SETTING = "goals.checkin.home";
export const CHECKIN_PATH = "/goals/check-in";

export type CheckinEvery = "month" | "quarter" | "year" | "weeks" | "months";

export interface CheckinSchedule {
  every: CheckinEvery;
  /** For "weeks" (1–52) and "months" (1–24); 1 otherwise. */
  n: number;
  /** Days at the start of each period when the check-in is due (1–60). */
  window_days: number;
  /** An own schedule counts from the day the person first set one (else null). */
  anchor: string | null;
}

export const SUGGESTED_WINDOW = 7;
export const WINDOW_CHOICES = [3, 14];
export const MAX_WINDOW = 60;
export const MAX_WEEKS = 52;
export const MAX_MONTHS = 24;

export const SUGGESTED_CHECKIN: CheckinSchedule = {
  every: "month",
  n: 1,
  window_days: SUGGESTED_WINDOW,
  anchor: null,
};

const whole = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function validDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    return iso(parseDate(v));
  } catch {
    return null;
  }
}

/** A saved schedule, healed: anything junk or old reads as the suggested part it replaces. */
export function readCheckin(raw: unknown): CheckinSchedule {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return SUGGESTED_CHECKIN;
  const r = raw as Record<string, unknown>;
  const window_days = whole(r.window_days, 1, MAX_WINDOW) ? r.window_days : SUGGESTED_WINDOW;
  const anchor = validDate(r.anchor);
  if (r.every === "month" || r.every === "quarter" || r.every === "year")
    return { every: r.every, n: 1, window_days, anchor };
  if (r.every === "weeks" && whole(r.n, 1, MAX_WEEKS))
    return { every: "weeks", n: r.n, window_days, anchor };
  if (r.every === "months" && whole(r.n, 1, MAX_MONTHS))
    return { every: "months", n: r.n, window_days, anchor };
  return { ...SUGGESTED_CHECKIN, window_days, anchor };
}

export function isSuggested(s: CheckinSchedule): boolean {
  return s.every === "month" && s.window_days === SUGGESTED_WINDOW;
}

/** Save a schedule. An own one keeps the day one was first set, else counts from today. */
export async function saveCheckin(
  db: StackdDb,
  next: Omit<CheckinSchedule, "anchor">,
  today: string,
): Promise<void> {
  const before = readCheckin((await db.settings.get(CHECKIN_SETTING))?.value);
  const own = next.every === "weeks" || next.every === "months";
  const anchor = before.anchor ?? (own ? today : null);
  await db.settings.put({
    key: CHECKIN_SETTING,
    value: { ...next, anchor },
    updated_at: new Date().toISOString(),
  });
}

/** Back to suggested: monthly, the first week. The anchor (when own was set) is kept. */
export async function backToSuggested(db: StackdDb, today: string): Promise<void> {
  await saveCheckin(db, { every: "month", n: 1, window_days: SUGGESTED_WINDOW }, today);
}

export async function setCheckinHome(db: StackdDb, on: boolean): Promise<void> {
  await db.settings.put({
    key: CHECKIN_HOME_SETTING,
    value: on,
    updated_at: new Date().toISOString(),
  });
}

export interface CheckinPeriod {
  /** The done key's tail: "2026-12", "2026-Q4", "2026", "2w-2026-12-01", "3m-2026-10-15". */
  key: string;
  start: string;
  end: string;
  /** The last day the check-in is due (the window's end, never past the period's end). */
  due_until: string;
  /** Today is inside the window. */
  in_window: boolean;
  /** The next period's first day. */
  next_start: string;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const before = (a: Day, b: Day) => compareText(iso(a), iso(b)) < 0;

/**
 * The period `today` falls in, with its window (pure; the engine's own date steps). A month,
 * a calendar quarter (Jan, Apr, Jul, Oct), a calendar year, or every N weeks / N months counted
 * from `anchor` (the day the person first set an own schedule; else their first goal's day).
 */
export function checkinPeriod(s: CheckinSchedule, today: string, anchor: string): CheckinPeriod {
  const d = parseDate(today);
  let start: Day;
  let next: Day;
  let key: string;
  if (s.every === "month") {
    start = { y: d.y, m: d.m, d: 1 };
    next = addMonths(start, 1);
    key = `${d.y}-${pad2(d.m)}`;
  } else if (s.every === "quarter") {
    const q = Math.floor((d.m - 1) / 3);
    start = { y: d.y, m: q * 3 + 1, d: 1 };
    next = addMonths(start, 3);
    key = `${d.y}-Q${q + 1}`;
  } else if (s.every === "year") {
    start = { y: d.y, m: 1, d: 1 };
    next = addMonths(start, 12);
    key = String(d.y);
  } else if (s.every === "weeks") {
    const a = parseDate(anchor);
    const len = 7 * s.n;
    const k = Math.floor(daysUntil(a, d) / len);
    start = addDays(a, k * len);
    next = addDays(start, len);
    key = `${s.n}w-${iso(start)}`;
  } else {
    const a = parseDate(anchor);
    let k = Math.floor((d.y * 12 + d.m - (a.y * 12 + a.m)) / s.n);
    start = addMonths(a, k * s.n);
    if (before(d, start)) {
      k -= 1;
      start = addMonths(a, k * s.n);
    }
    next = addMonths(a, (k + 1) * s.n);
    key = `${s.n}m-${iso(start)}`;
  }
  const end = addDays(next, -1);
  const windowEnd = addDays(start, s.window_days - 1);
  const dueUntil = before(end, windowEnd) ? end : windowEnd;
  return {
    key,
    start: iso(start),
    end: iso(end),
    due_until: iso(dueUntil),
    in_window: daysUntil(start, d) < s.window_days,
    next_start: iso(next),
  };
}

export function doneKey(periodKey: string): string {
  return `goals.checkin.done.${periodKey}`;
}

export function lookedKey(periodKey: string): string {
  return `goals.checkin.looked.${periodKey}`;
}

export async function markCheckinDone(db: StackdDb, periodKey: string, done: boolean) {
  await db.settings.put({
    key: doneKey(periodKey),
    value: done,
    updated_at: new Date().toISOString(),
  });
}

/** Keep (or any action on a goal): it was looked at this period. */
export async function markLooked(db: StackdDb, periodKey: string, goalId: string) {
  await db.transaction("rw", db.settings, async () => {
    const now = (await db.settings.get(lookedKey(periodKey)))?.value;
    const ids = Array.isArray(now) ? now.filter((x): x is string => typeof x === "string") : [];
    if (ids.includes(goalId)) return;
    await db.settings.put({
      key: lookedKey(periodKey),
      value: [...ids, goalId],
      updated_at: new Date().toISOString(),
    });
  });
}

/** How often, in words: "Monthly", "Every 3 weeks". */
export function everyText(s: CheckinSchedule): string {
  switch (s.every) {
    case "month":
      return "Monthly";
    case "quarter":
      return "Quarterly";
    case "year":
      return "Yearly";
    case "weeks":
      return s.n === 1 ? "Every week" : `Every ${s.n} weeks`;
    default:
      return s.n === 1 ? "Every month" : `Every ${s.n} months`;
  }
}

/** "First week", "First 3 days". */
export function windowText(days: number): string {
  return days === SUGGESTED_WINDOW ? "First week" : days === 1 ? "First day" : `First ${days} days`;
}

/** The period in words: "December 2026", "Oct to Dec 2026", "2026", "Dec 1 to Dec 14". */
export function periodText(s: CheckinSchedule, p: CheckinPeriod): string {
  if (s.every === "month") return formatMonth(p.start);
  if (s.every === "year") return p.start.slice(0, 4);
  if (s.every === "quarter") return `${formatMonthAbbr(p.start)} to ${formatMonthShort(p.end)}`;
  return `${formatDay(p.start)} to ${formatDay(p.end)}`;
}

/** The person's own goals a check-in looks at: in progress or paused, never a challenge's. */
export function checkinGoals(goals: Goal[]): Goal[] {
  return goals.filter((g) => g.group_id === null && g.status === "active");
}

export interface CheckinState {
  schedule: CheckinSchedule;
  home: boolean;
  period: CheckinPeriod | null;
  done: boolean;
  looked: string[];
  goalCount: number;
}

/** The first goal's day, else today: where an own schedule counts from without an anchor. */
function fallbackAnchor(goals: Goal[], today: string): string {
  const days = goals.map((g) => validDate(dayOf(g.created_at))).filter((x) => x !== null);
  days.sort(compareText);
  return days[0] ?? today;
}

export async function readCheckinState(db: StackdDb, today: string): Promise<CheckinState> {
  const [raw, home, all] = await Promise.all([
    db.settings.get(CHECKIN_SETTING),
    db.settings.get(CHECKIN_HOME_SETTING),
    db.goals.toArray(),
  ]);
  const schedule = readCheckin(raw?.value);
  const goals = checkinGoals(all);
  let period: CheckinPeriod | null = null;
  try {
    period = checkinPeriod(
      schedule,
      today,
      schedule.anchor ??
        fallbackAnchor(
          all.filter((g) => g.group_id === null),
          today,
        ),
    );
  } catch {
    period = null; // a date past the calendar's end: nothing is due
  }
  const [done, looked] = period
    ? await Promise.all([
        db.settings.get(doneKey(period.key)),
        db.settings.get(lookedKey(period.key)),
      ])
    : [undefined, undefined];
  return {
    schedule,
    home: home?.value !== false,
    period,
    done: done?.value === true,
    looked: Array.isArray(looked?.value)
      ? (looked.value as unknown[]).filter((x): x is string => typeof x === "string")
      : [],
    goalCount: goals.length,
  };
}

/** The check-in, live; undefined while reading. */
export function useCheckin(today: string): CheckinState | undefined {
  const { db } = useDb();
  return useLiveQuery(() => readCheckinState(db, today), [db, today]);
}

/** Home asks only while the window is open, it isn't done, and there are goals to look at. */
export function dueOnHome(s: CheckinState | undefined): boolean {
  return Boolean(s?.home && s.period?.in_window && !s.done && s.goalCount > 0);
}

export interface PeriodChange {
  kind: "saved" | "paid" | "checkins" | "spent";
  value: number;
}

/**
 * What changed in a goal this period, through `goals.progress`: its count over the events up to
 * today, less its count over the events before the period began. (The count never depends on
 * the target, so an ongoing jar stands in its amount each period.) Spend-less: this month's
 * spend in its category. Null when it can't be worked out (too large).
 */
export async function periodChange(
  goal: Goal,
  events: GoalEvent[],
  periodStart: string,
  today: string,
  spend: number,
): Promise<PeriodChange | null> {
  if (goal.kind === "spend_less") return { kind: "spent", value: spend };
  const stand: Goal = {
    ...goal,
    target_cents: goal.target_cents ?? goal.per_period_cents ?? 1,
    target_days: goal.target_days ?? 1,
    end_date: goal.kind === "habit" ? goal.end_date : null,
  };
  try {
    const upTo = events.filter((e) => compareText(e.date, today) <= 0);
    const earlier = upTo.filter((e) => compareText(e.date, periodStart) < 0);
    const now = await goalProgress(...progressRuleInput(stand, upTo, spend), today);
    const then = await goalProgress(...progressRuleInput(stand, earlier, spend), today);
    const value = now.current - then.current;
    if (!Number.isSafeInteger(value)) return null;
    return {
      kind: goal.kind === "save" ? "saved" : goal.kind === "payoff" ? "paid" : "checkins",
      value,
    };
  } catch {
    return null;
  }
}
