import { addDays, addMonths, iso, monthBounds, parseDate } from "@stackd/rules/dates";
import { compareText } from "../../lib/order.ts";

/**
 * Your period (owner, December 14, 2026): This month on Home runs over the person's own stretch,
 * not only the calendar. Pay from Nov 28 belongs with Dec 1–15, so December never reads as
 * "nothing came in". Kept in `settings` `home.period`; synced like other settings.
 */
export const PERIOD_KEY = "home.period";

export type PeriodChoice =
  | { kind: "month" }
  | { kind: "pay" }
  | { kind: "own"; start: string; end: string };

export interface PeriodSpan {
  kind: PeriodChoice["kind"];
  start: string;
  end: string;
  /** A month of whole pay periods: each one, first to last (`reconcile` adds them up). */
  periods?: Array<{ start: string; end: string }>;
}

/** How often pay comes: the paycheck's own schedule. */
export type PayInterval = "weekly" | "biweekly" | "semimonthly" | "monthly";

/**
 * The payday one pay interval after `day` (invariant 147, M11): weekly 7 days, every two weeks
 * 14, monthly the same day next month, twice a month the other half (the 1st half's day + 15,
 * else next month's day − 15). Null without a known interval.
 */
function nextPayAfter(day: string, interval: PayInterval | null): string | null {
  const d = parseDate(day);
  if (interval === "weekly") return iso(addDays(d, 7));
  if (interval === "biweekly") return iso(addDays(d, 14));
  if (interval === "monthly") return iso(addMonths(d, 1));
  if (interval === "semimonthly")
    return Number(day.slice(8, 10)) <= 15
      ? iso(addDays(d, 15))
      : iso(addMonths(addDays(d, -15), 1));
  return null;
}

const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** A saved choice, or null when none was made (or it is damaged): the default applies. */
export function readPeriod(raw: unknown): PeriodChoice | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === "month" || r.kind === "pay") return { kind: r.kind };
  if (
    r.kind === "own" &&
    typeof r.start === "string" &&
    typeof r.end === "string" &&
    DATE.test(r.start) &&
    DATE.test(r.end) &&
    compareText(r.start, r.end) <= 0
  )
    return { kind: "own", start: r.start, end: r.end };
  return null;
}

/** The calendar month holding `asOf`. */
export function calendarMonth(asOf: string): PeriodSpan {
  const [start, end] = monthBounds(parseDate(asOf));
  return { kind: "month", start: iso(start), end: iso(end) };
}

/**
 * Pay to pay: from the latest payday on or before `asOf` to the day before the payday after it
 * (the next one in `paydays`, else `next`, else one pay interval on); through `asOf` only when
 * none of those is known. Null when no payday has come yet.
 */
export function payPeriod(
  asOf: string,
  paydays: string[],
  next: string | null,
  interval: PayInterval | null = null,
): PeriodSpan | null {
  const sorted = [...new Set(paydays)].sort(compareText);
  const past = sorted.filter((d) => compareText(d, asOf) <= 0);
  const start = past[past.length - 1];
  if (!start) return null;
  const after =
    sorted.find((d) => compareText(d, start) > 0) ??
    (next && compareText(next, start) > 0 ? next : null) ??
    nextPayAfter(start, interval);
  const end = after ? iso(addDays(parseDate(after), -1)) : asOf;
  return { kind: "pay", start, end };
}

/**
 * A month as its pay periods (owner, December 15, 2026): every pay period that starts in the
 * calendar month holding `asOf`, whole, even when it ends in the next month. Paydays past the
 * known ones are stepped on by the pay interval. Null when no payday falls in the month.
 */
export function monthOfPay(
  asOf: string,
  paydays: string[],
  next: string | null,
  interval: PayInterval | null = null,
): PeriodSpan | null {
  const month = calendarMonth(asOf);
  const days = [...new Set([...paydays, ...(next ? [next] : [])])].sort(compareText);
  // Step on from the last known payday until one lands past the month.
  let last = days[days.length - 1];
  while (last && compareText(last, month.end) <= 0) {
    const step = nextPayAfter(last, interval);
    if (!step) break;
    days.push(step);
    last = step;
  }
  const starts = days.filter(
    (d) => compareText(d, month.start) >= 0 && compareText(d, month.end) <= 0,
  );
  if (starts.length === 0) return null;
  const periods = starts.map((start) => {
    const after = days.find((d) => compareText(d, start) > 0) ?? nextPayAfter(start, interval);
    return { start, end: after ? iso(addDays(parseDate(after), -1)) : month.end };
  });
  const first = periods[0] as { start: string; end: string };
  const final = periods[periods.length - 1] as { start: string; end: string };
  return { kind: "month", start: first.start, end: final.end, periods };
}

/**
 * The span This month shows: the person's choice, else pay to pay when a payday is known, else
 * the calendar month. A month with paydays is its whole pay periods (`monthOfPay`); pay to pay
 * with no payday yet falls back to the calendar month.
 */
export function resolvePeriod(
  choice: PeriodChoice | null,
  asOf: string,
  paydays: string[],
  next: string | null,
  interval: PayInterval | null = null,
): PeriodSpan {
  if (choice?.kind === "own") return { kind: "own", start: choice.start, end: choice.end };
  if (choice?.kind === "month")
    return monthOfPay(asOf, paydays, next, interval) ?? calendarMonth(asOf);
  return payPeriod(asOf, paydays, next, interval) ?? calendarMonth(asOf);
}

/** Own dates as typed: "start" or "end" names the first box that's wrong. */
export function ownFromText(
  start: string,
  end: string,
): { start: string; end: string } | { error: string; field: "start" | "end" } {
  if (!DATE.test(start)) return { error: "Pick a start date.", field: "start" };
  if (!DATE.test(end)) return { error: "Pick an end date.", field: "end" };
  if (compareText(start, end) > 0)
    return { error: "The end comes before the start.", field: "end" };
  return { start, end };
}
