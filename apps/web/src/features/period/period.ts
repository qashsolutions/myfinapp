import { addDays, iso, monthBounds, parseDate } from "@stackd/rules/dates";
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
 * (the next one in `paydays`, else `next`); through `asOf` when no next payday is known. Null
 * when no payday has come yet.
 */
export function payPeriod(asOf: string, paydays: string[], next: string | null): PeriodSpan | null {
  const sorted = [...new Set(paydays)].sort(compareText);
  const past = sorted.filter((d) => compareText(d, asOf) <= 0);
  const start = past[past.length - 1];
  if (!start) return null;
  const after =
    sorted.find((d) => compareText(d, start) > 0) ??
    (next && compareText(next, start) > 0 ? next : null);
  const end = after ? iso(addDays(parseDate(after), -1)) : asOf;
  return { kind: "pay", start, end };
}

/**
 * The span This month shows: the person's choice, else pay to pay when a payday is known, else
 * the calendar month. Pay to pay with no payday yet falls back to the calendar month.
 */
export function resolvePeriod(
  choice: PeriodChoice | null,
  asOf: string,
  paydays: string[],
  next: string | null,
): PeriodSpan {
  if (choice?.kind === "own") return { kind: "own", start: choice.start, end: choice.end };
  if (choice?.kind === "month") return calendarMonth(asOf);
  return payPeriod(asOf, paydays, next) ?? calendarMonth(asOf);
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
