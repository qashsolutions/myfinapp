/** Port of stackd_rules/recurring.py: recurring series detection (bills and income). */

import {
  addDays,
  addMonths,
  type Day,
  daysInMonth,
  daysInMonthOf,
  daysUntil,
  iso,
  parseDate,
  weekday,
} from "./dates.ts";
import { RuleError } from "./errors.ts";
import { cleanDescription, merchantKey } from "./fingerprint.ts";
import { assertInt, mul, roundDiv } from "./money.ts";
import { compareText } from "./text.ts";

export const INTERVALS = ["weekly", "biweekly", "monthly", "quarterly", "yearly"] as const;
export type Interval = (typeof INTERVALS)[number];
const GAPS: Record<Interval, [number, number]> = {
  weekly: [4, 10],
  biweekly: [11, 17],
  monthly: [25, 34],
  quarterly: [80, 100],
  yearly: [350, 380],
};
/** Fast-follow 8: quarterly and yearly runs count from 2 occurrences, the rest from 3. */
const MIN_RUN: Record<Interval, number> = {
  weekly: 3,
  biweekly: 3,
  monthly: 3,
  quarterly: 2,
  yearly: 2,
};
export const DIRECTIONS = ["in", "out"] as const;

/**
 * The person's own cadence (December 7, 2026): "weeks:N" every N weeks (1-52) or "months:N"
 * every N months (1-24). Set by the person, never detected.
 */
const CUSTOM_UNITS: Record<string, number> = { weeks: 52, months: 24 };

export function customInterval(interval: unknown): ["weeks" | "months", number] | null {
  if (typeof interval !== "string") return null;
  const parts = interval.split(":");
  if (parts.length !== 2) return null;
  const [unit, n] = parts as [string, string];
  if (!Object.hasOwn(CUSTOM_UNITS, unit) || n.length === 0 || n.length > 2) return null;
  for (const c of n) if (c < "0" || c > "9") return null;
  if (n[0] === "0") return null;
  const count = Number(n);
  if (count < 1 || count > (CUSTOM_UNITS[unit] as number)) return null;
  return [unit as "weeks" | "months", count];
}

export function isInterval(interval: unknown): boolean {
  return (
    (typeof interval === "string" && (INTERVALS as readonly string[]).includes(interval)) ||
    customInterval(interval) !== null
  );
}

/** Quarterly and yearly, and the person's own every 3 months or more. */
export function farApart(interval: unknown): boolean {
  if (interval === "quarterly" || interval === "yearly") return true;
  const own = customInterval(interval);
  return own !== null && own[0] === "months" && own[1] >= 3;
}

/** A cadence that keeps a day of the month. */
export function monthBased(interval: unknown): boolean {
  if (interval === "monthly" || interval === "quarterly" || interval === "yearly") return true;
  const own = customInterval(interval);
  return own !== null && own[0] === "months";
}

export interface RecurringEntry {
  id: string | null;
  date: Day;
  cents: number;
  direction: "in" | "out";
  is_transfer: boolean;
  payee: string;
}

function entry(raw: unknown): RecurringEntry {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new RuleError("invalid_entry");
  const r = raw as Record<string, unknown>;
  const date = parseDate(r.date);
  const cents = assertInt(r.amount_cents);
  if (cents < 0) throw new RuleError("invalid_amount");
  if (r.direction !== "in" && r.direction !== "out") throw new RuleError("invalid_direction");
  if (typeof r.is_transfer !== "boolean") throw new RuleError("invalid_entry");
  const id = r.id ?? null;
  if (id !== null && typeof id !== "string") throw new RuleError("invalid_entry");
  return {
    id,
    date,
    cents,
    direction: r.direction,
    is_transfer: r.is_transfer,
    payee: merchantKey(r.payee),
  };
}

export function entries(raw: unknown): RecurringEntry[] {
  if (!Array.isArray(raw)) throw new RuleError("invalid_entries");
  return raw.map(entry);
}

export function intervalOf(gapDays: number): Interval | null {
  for (const name of INTERVALS) {
    const [lo, hi] = GAPS[name];
    if (lo <= gapDays && gapDays <= hi) return name;
  }
  return null;
}

/**
 * One step on, back on the series' own day of the month (1-31, clamped) when it has one, so a
 * short month never drifts it earlier (see Python's step_keeping_day).
 */
export function stepKeepingDay(day: Day, interval: unknown, keep: number | null): Day {
  const stepped = step(day, interval);
  if (keep === null || !monthBased(interval)) return stepped;
  return { ...stepped, d: Math.min(keep, daysInMonth(stepped)) };
}

export function step(day: Day, interval: unknown): Day {
  if (interval === "weekly") return addDays(day, 7);
  if (interval === "biweekly") return addDays(day, 14);
  if (interval === "monthly") return addMonths(day, 1);
  if (interval === "quarterly") return addMonths(day, 3);
  if (interval === "yearly") return addMonths(day, 12);
  const own = customInterval(interval);
  if (own !== null) return own[0] === "weeks" ? addDays(day, 7 * own[1]) : addMonths(day, own[1]);
  throw new RuleError("invalid_interval");
}

export function medianCents(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const n = ordered.length;
  if (n % 2) return ordered[(n - 1) / 2] as number;
  return roundDiv((ordered[n / 2 - 1] as number) + (ordered[n / 2] as number), 2);
}

export function withinTenPercent(cents: number, reference: number): boolean {
  return mul(9, reference) <= mul(10, cents) && mul(10, cents) <= mul(11, reference);
}

export interface Series {
  payee: string;
  kind: "bill" | "income";
  direction: "in" | "out";
  expected_cents: number;
  /** "semimonthly" (twice a month) is a suggestion only: it is confirmed as one monthly series
   * per day. */
  interval: Interval | typeof SEMIMONTHLY;
  /** A monthly, quarterly or yearly run's usual day of the month (31 = the last day). */
  day: number | null;
  /** Twice a month: the two days (31 = the last day), sorted. */
  days: number[] | null;
  last_date: string;
  next_date: string;
  occurrences: number;
  entry_ids: string[];
  /** Two or more plans from one merchant, told apart by price (December 7, 2026); only when true. */
  price_band?: true;
}

export const LAST_DAY = 31;
// Twice a month (October 29, 2026, invariant 49): pay on two fixed days of the month, moved a few
// days by weekends and holidays.
export const SEMIMONTHLY = "semimonthly";
const SEMIMONTHLY_GAPS: [number, number] = [10, 20];
const SEMIMONTHLY_MIN_RUN = 4; // 4+ paydays 10-20 days apart: signed off by the owner, October 29, 2026

/** The day of the month a date stands for: its own, or 31 when it is the month's last day. */
export function dayOfMonth(day: Day): number {
  return day.d === daysInMonth(day) ? LAST_DAY : day.d;
}

/** The run's most common day of the month; a tie goes to the one the latest occurrence had. */
export function usualDay(run: RecurringEntry[]): number {
  const counts = new Map<number, number>();
  const lastSeen = new Map<number, number>();
  run.forEach((e, index) => {
    const d = dayOfMonth(e.date);
    counts.set(d, (counts.get(d) ?? 0) + 1);
    lastSeen.set(d, index);
  });
  let best: number | null = null;
  for (const [d, n] of counts) {
    if (
      best === null ||
      n > (counts.get(best) as number) ||
      (n === counts.get(best) && (lastSeen.get(d) as number) > (lastSeen.get(best) as number))
    )
      best = d;
  }
  return best as number;
}

function target(y: number, m: number, keep: number): Day {
  return { y, m, d: Math.min(keep, daysInMonthOf(y, m)) };
}

/** Days between a payday and its due date; 0 when a weekend moved it to the Friday before or
 * the Monday after. */
function offBy(day: Day, due: Day): number {
  const gap = daysUntil(due, day);
  const wd = weekday(due); // Monday 0 ... Sunday 6
  if (wd === 5 && (gap === -1 || gap === 2)) return 0;
  if (wd === 6 && (gap === -2 || gap === 1)) return 0;
  return Math.abs(gap);
}

function nearest(day: Day, keep: number): [number, Day] {
  let best: [number, Day] | null = null;
  for (const month of [addMonths(day, -1), day, addMonths(day, 1)]) {
    const due = target(month.y, month.m, keep);
    const off = offBy(day, due);
    if (best === null || off < best[0] || (off === best[0] && daysUntil(best[1], due) < 0))
      best = [off, due];
  }
  return best as [number, Day];
}

/** [off-by total, day] for one half of a twice-a-month run; a tie goes to the later day. */
function bestDay(half: Day[]): [number, number] {
  let best: [number, number] | null = null;
  for (let keep = 1; keep <= LAST_DAY; keep += 1) {
    const total = half.reduce((sum, d) => sum + nearest(d, keep)[0], 0);
    if (best === null || total <= best[0]) best = [total, keep];
  }
  return best as [number, number];
}

function everyTwoWeeksOffBy(run: Day[]): number {
  const first = run[0] as Day;
  const offsets = run.map((d, i) => daysUntil(first, d) - 14 * i);
  const sorted = [...offsets].sort((a, b) => a - b);
  const middle = sorted[Math.floor((sorted.length - 1) / 2)] as number;
  return offsets.reduce((sum, o) => sum + Math.abs(o - middle), 0);
}

function semimonthly(
  items: RecurringEntry[],
): { run: RecurringEntry[]; days: number[]; next: Day } | null {
  const [lo, hi] = SEMIMONTHLY_GAPS;
  let start = items.length - 1;
  while (start > 0) {
    const gap = daysUntil(
      (items[start - 1] as RecurringEntry).date,
      (items[start] as RecurringEntry).date,
    );
    if (gap < lo || gap > hi) break;
    start -= 1;
  }
  const run = items.slice(start);
  if (run.length < SEMIMONTHLY_MIN_RUN) return null;
  const days = run.map((e) => e.date);
  const [offA, dayA] = bestDay(days.filter((_, i) => i % 2 === 0));
  const [offB, dayB] = bestDay(days.filter((_, i) => i % 2 === 1));
  if (dayA === dayB || offA + offB >= everyTwoWeeksOffBy(days)) return null;
  const keeps = [dayA, dayB].sort((a, b) => a - b);
  const lastKeep = (run.length - 1) % 2 === 0 ? dayA : dayB;
  const due = nearest(days[days.length - 1] as Day, lastKeep)[1];
  const after = addMonths(due, 1);
  let next: Day | null = null;
  for (const month of [due, after]) {
    for (const keep of keeps) {
      const t = target(month.y, month.m, keep);
      if (daysUntil(due, t) > 0 && (next === null || daysUntil(t, next) > 0)) next = t;
    }
  }
  return { run, days: keeps, next: next as Day };
}

/**
 * A run has stopped when two charges in a row are missing: its last charge is more than twice
 * the interval's longest gap before today (November 29, 2026).
 */
function stopped(last: Day, today: Day, intervalHiDays: number): boolean {
  return daysUntil(last, today) > 2 * intervalHiDays;
}

/**
 * What a run charges now, or null when it isn't one price (November 29, 2026: a price rise of
 * more than 10% dropped the whole bill). The stretch = the longest run of charges up to the
 * latest that are all within 10% of the latest. It is the price when it is the whole run, or
 * the charges before it were one steady price over at least the interval's minimum run (a
 * single rise or fall), or it holds at least three charges itself. The price is its median.
 */
function currentPrice(run: RecurringEntry[], minRun: number): number | null {
  const latest = (run[run.length - 1] as RecurringEntry).cents;
  let k = run.length - 1;
  while (k > 0 && withinTenPercent((run[k - 1] as RecurringEntry).cents, latest)) k -= 1;
  const stretch = run.slice(k);
  const before = run.slice(0, k);
  const price = medianCents(stretch.map((e) => e.cents));
  if (before.length === 0) return price;
  // A price change: the steady run before it is a whole run itself; a new price alone needs
  // three charges (two look-alike purchases a quarter apart are not a bill; November 29, 2026).
  const usual = medianCents(before.map((e) => e.cents));
  if (before.length >= minRun && before.every((e) => withinTenPercent(e.cents, usual)))
    return price;
  return stretch.length >= Math.max(3, minRun) ? price : null;
}

/**
 * A payee's charges split by price (December 7, 2026): in price order, a charge joins the band
 * whose first price it is within 10% of, else starts a new one; each band back in date order.
 */
export function priceBands(items: RecurringEntry[]): RecurringEntry[][] {
  const byPrice = [...items].sort(
    (a, b) =>
      a.cents - b.cents ||
      compareText(iso(a.date), iso(b.date)) ||
      compareText(a.id ?? "", b.id ?? ""),
  );
  const bands: RecurringEntry[][] = [];
  for (const e of byPrice) {
    const last = bands[bands.length - 1];
    if (last && withinTenPercent(e.cents, (last[0] as RecurringEntry).cents)) last.push(e);
    else bands.push([e]);
  }
  return bands.map((b) =>
    b.sort(
      (a, c) =>
        compareText(iso(a.date), iso(c.date)) ||
        a.cents - c.cents ||
        compareText(a.id ?? "", c.id ?? ""),
    ),
  );
}

/** The one run at a standard interval in date-ordered charges, or null. */
function runSeries(items: RecurringEntry[], todayDay: Day): Series | null {
  const lastGap = daysUntil(
    (items[items.length - 2] as RecurringEntry).date,
    (items[items.length - 1] as RecurringEntry).date,
  );
  const interval = intervalOf(lastGap);
  if (interval === null) return null;
  const [lo, hi] = GAPS[interval];
  let start = items.length - 2;
  while (start > 0) {
    const gap = daysUntil(
      (items[start - 1] as RecurringEntry).date,
      (items[start] as RecurringEntry).date,
    );
    if (gap < lo || gap > hi) break;
    start -= 1;
  }
  const run = items.slice(start);
  if (run.length < MIN_RUN[interval]) return null;
  const last = (run[run.length - 1] as RecurringEntry).date;
  if (stopped(last, todayDay, hi)) return null;
  const expected = currentPrice(run, MIN_RUN[interval]);
  if (expected === null) return null;
  const first = run[0] as RecurringEntry;
  // A month-based bill keeps its usual day (October 29, 2026, invariant 49).
  const keep =
    interval === "monthly" || interval === "quarterly" || interval === "yearly"
      ? usualDay(run)
      : null;
  return {
    payee: first.payee,
    kind: first.direction === "in" ? "income" : "bill",
    direction: first.direction,
    expected_cents: expected,
    interval,
    day: keep,
    days: null,
    last_date: iso(last),
    next_date: iso(stepKeepingDay(last, interval, keep)),
    occurrences: run.length,
    entry_ids: run.map((e) => e.id).filter((id): id is string => id !== null),
  };
}

export function detect(rawEntries: unknown, asOf: unknown): { series: Series[] } {
  const todayDay = parseDate(asOf);
  const today = iso(todayDay);
  const rows = entries(rawEntries).filter((e) => !e.is_transfer && iso(e.date) <= today);
  const groups = new Map<string, RecurringEntry[]>();
  for (const e of rows) {
    const key = `${e.payee}\u0000${e.direction}`;
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  const series: Series[] = [];
  // Python sorts the (payee, direction) tuples: compare the parts, never the joined key.
  const order = [...groups.entries()].sort(
    ([, [a]], [, [b]]) =>
      compareText((a as RecurringEntry).payee, (b as RecurringEntry).payee) ||
      compareText((a as RecurringEntry).direction, (b as RecurringEntry).direction),
  );
  for (const [key] of order) {
    const items = groups.get(key) as RecurringEntry[];
    items.sort(
      (a, b) =>
        compareText(iso(a.date), iso(b.date)) ||
        a.cents - b.cents ||
        compareText(a.id ?? "", b.id ?? ""),
    );
    if (items.length < 2) continue;
    const twice = semimonthly(items);
    if (
      twice !== null &&
      stopped(
        (twice.run[twice.run.length - 1] as RecurringEntry).date,
        todayDay,
        SEMIMONTHLY_GAPS[1],
      )
    )
      continue; // paid twice a month until it stopped
    if (twice !== null) {
      const run = twice.run;
      const expected = medianCents(run.map((e) => e.cents));
      if (run.every((e) => withinTenPercent(e.cents, expected))) {
        const first = run[0] as RecurringEntry;
        series.push({
          payee: first.payee,
          kind: first.direction === "in" ? "income" : "bill",
          direction: first.direction,
          expected_cents: expected,
          interval: SEMIMONTHLY,
          day: null,
          days: twice.days,
          last_date: iso((run[run.length - 1] as RecurringEntry).date),
          next_date: iso(twice.next),
          occurrences: run.length,
          entry_ids: run.map((e) => e.id).filter((id): id is string => id !== null),
        });
        continue;
      }
    }
    const one = runSeries(items, todayDay);
    if (one !== null) {
      series.push(one);
      continue;
    }
    // Nothing as one run: two or more plans from one merchant, each its own price (December 7,
    // 2026). Two or more bands that are runs at once are plans of their own, each marked
    // `price_band`.
    // Every band's run needs three charges at least, as a new price does (December 7, 2026,
    // found by the engines' parity fuzz): two charges a band split apart are never a bill.
    const found: Series[] = [];
    for (const band of priceBands(items)) {
      if (band.length < 3) continue;
      const run = runSeries(band, todayDay);
      if (run !== null && run.occurrences >= Math.max(3, MIN_RUN[run.interval as Interval]))
        found.push(run);
    }
    if (found.length >= 2) {
      for (const run of found) series.push({ ...run, price_band: true });
    } else if (found.length === 1) series.push(found[0] as Series);
  }
  return { series };
}

export const PER_YEAR: Record<Interval, number> = {
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  quarterly: 4,
  yearly: 1,
};

const MAX_SAFE_CENTS = Number.MAX_SAFE_INTEGER;

/**
 * What a charge costs a year: × PER_YEAR, or for the person's own cadence every N weeks 52 ÷ N
 * and every N months 12 ÷ N times a year, half-even. Past 2^53 − 1: invalid_amount.
 */
export function perYearCents(cents: number, interval: unknown): number {
  let yearly: number;
  if (typeof interval === "string" && Object.hasOwn(PER_YEAR, interval)) {
    yearly = cents * PER_YEAR[interval as Interval]; // checked below
  } else {
    const own = customInterval(interval);
    if (own === null) throw new RuleError("invalid_interval");
    if (mul(cents, 52) > BigInt(MAX_SAFE_CENTS)) throw new RuleError("invalid_amount");
    yearly = roundDiv(cents * (own[0] === "weeks" ? 52 : 12), own[1]);
  }
  if (!Number.isSafeInteger(yearly)) throw new RuleError("invalid_amount");
  return yearly;
}

export interface YearlyItem {
  id: string;
  label: string;
  yearly_cents: number;
  monthly_cents: number;
}

/** Port of recurring.yearly_cost: what each recurring charge costs a year, highest first. */
export function yearlyCost(raw: unknown): {
  items: YearlyItem[];
  yearly_cents: number;
  monthly_cents: number;
} {
  if (!Array.isArray(raw)) throw new RuleError("invalid_series");
  const items: YearlyItem[] = [];
  for (const s of raw) {
    if (typeof s !== "object" || s === null || Array.isArray(s))
      throw new RuleError("invalid_series");
    const r = s as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.label !== "string")
      throw new RuleError("invalid_series");
    if (!isInterval(r.interval)) throw new RuleError("invalid_interval");
    const cents = assertInt(r.expected_cents, "invalid_amount");
    if (cents < 0) throw new RuleError("invalid_amount");
    const yearly = perYearCents(cents, r.interval);
    items.push({
      id: r.id,
      label: r.label,
      yearly_cents: yearly,
      monthly_cents: roundDiv(yearly, 12),
    });
  }
  items.sort(
    (a, b) =>
      b.yearly_cents - a.yearly_cents || compareText(a.label, b.label) || compareText(a.id, b.id),
  );
  const total = items.reduce((sum, i) => sum + i.yearly_cents, 0);
  if (!Number.isSafeInteger(total)) throw new RuleError("invalid_amount");
  return { items, yearly_cents: total, monthly_cents: roundDiv(total, 12) };
}

const CHECK_THRESHOLDS = [
  "subscription_ask_days",
  "subscription_renewal_days",
  "trial_max_cents",
  "trial_window_days",
] as const;
type CheckThresholds = Record<(typeof CHECK_THRESHOLDS)[number], number>;

function checkThresholds(raw: unknown): CheckThresholds {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new RuleError("invalid_thresholds");
  const out = {} as CheckThresholds;
  for (const key of CHECK_THRESHOLDS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
      throw new RuleError("invalid_thresholds");
    out[key] = value;
  }
  return out;
}

function kindTable(raw: unknown): Array<[string, string]> {
  if (!Array.isArray(raw)) throw new RuleError("invalid_kinds");
  return raw.map((row) => {
    if (typeof row !== "object" || row === null || Array.isArray(row))
      throw new RuleError("invalid_kinds");
    const { match, kind } = row as Record<string, unknown>;
    if (typeof match !== "string" || typeof kind !== "string" || kind === "")
      throw new RuleError("invalid_kinds");
    const cleaned = cleanDescription(match);
    if (cleaned === "") throw new RuleError("invalid_kinds");
    return [cleaned, kind] as [string, string];
  });
}

function isWordChar(ch: string): boolean {
  return (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9");
}

/**
 * Port of recurring.contains_word: `word` inside `text` as a whole word (the characters just
 * before and after it, when there are any, are not A-Z or 0-9). Only ASCII is ever compared, so
 * UTF-16 positions give the same answer as Python's code points.
 */
export function containsWord(text: string, word: string): boolean {
  if (word === "") return false; // never a word (and indexOf("") would never end)
  let start = text.indexOf(word);
  while (start !== -1) {
    const end = start + word.length;
    const beforeOk = start === 0 || !isWordChar(text.charAt(start - 1));
    const afterOk = end === text.length || !isWordChar(text.charAt(end));
    if (beforeOk && afterOk) return true;
    start = text.indexOf(word, start + 1);
  }
  return false;
}

/**
 * Which word decides (invariant 50, October 29, 2026; the same rule as categorize): of the words
 * found as a whole word in the cleaned text or its merchant key, the longest (in code points); a
 * tie goes to the earlier one. Returns its value, or null.
 */
export function longestWord(
  clean: string,
  key: string,
  words: Array<[string, string]>,
): string | null {
  let best: [number, string] | null = null;
  for (const [word, value] of words) {
    const length = Array.from(word).length;
    if (
      (containsWord(clean, word) || containsWord(key, word)) &&
      (best === null || length > best[0])
    )
      best = [length, value];
  }
  return best === null ? null : best[1];
}

/** The person's "Other": no kind, whatever the table says. */
export const OTHER_KIND = "other";

function ownKind(raw: unknown, known: Set<string>): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string" || raw === "") throw new RuleError("invalid_kind");
  if (raw !== OTHER_KIND && !known.has(raw)) throw new RuleError("invalid_kind");
  return raw;
}

/** Port of recurring._own_kinds: the person's own kind ids (their names stay on the device). */
function ownKinds(raw: unknown, builtin: Set<string>): Set<string> {
  const out = new Set<string>();
  if (raw === null || raw === undefined) return out;
  if (!Array.isArray(raw)) throw new RuleError("invalid_own_kinds");
  for (const kind of raw) {
    if (typeof kind !== "string" || kind === "" || kind === OTHER_KIND)
      throw new RuleError("invalid_own_kinds");
    if (builtin.has(kind) || out.has(kind)) throw new RuleError("invalid_own_kinds");
    out.add(kind);
  }
  return out;
}

/** Port of recurring._own_words: cleaned like the table's, each naming a known kind. */
function ownWords(raw: unknown, known: Set<string>): Array<[string, string]> {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw new RuleError("invalid_own_words");
  return raw.map((row) => {
    if (typeof row !== "object" || row === null || Array.isArray(row))
      throw new RuleError("invalid_own_words");
    const { match, kind } = row as Record<string, unknown>;
    if (typeof match !== "string" || typeof kind !== "string")
      throw new RuleError("invalid_own_words");
    const cleaned = cleanDescription(match);
    if (cleaned === "") throw new RuleError("invalid_own_words");
    if (!known.has(kind)) throw new RuleError("invalid_kind");
    return [cleaned, kind] as [string, string];
  });
}

function charges(raw: unknown): Array<[Day, number]> {
  if (!Array.isArray(raw)) throw new RuleError("invalid_charges");
  return raw.map((c) => {
    if (typeof c !== "object" || c === null || Array.isArray(c))
      throw new RuleError("invalid_charges");
    const r = c as Record<string, unknown>;
    const cents = assertInt(r.cents, "invalid_amount");
    if (cents < 0) throw new RuleError("invalid_amount");
    return [parseDate(r.date), cents] as [Day, number];
  });
}

function answeredSince(checked: Day | null, day: Day): boolean {
  return checked !== null && daysUntil(day, checked) >= 0;
}

export interface SubscriptionCheckItem {
  id: string;
  label: string;
  kind: string | null;
  ask: boolean;
  price_rise: { from_cents: number; to_cents: number; date: string } | null;
  renewal: { date: string; cents: number } | null;
  trial_turned_charge: { trial_cents: number; cents: number; date: string } | null;
  yearly_cents: number;
  monthly_cents: number;
}

export interface SubscriptionCheck {
  items: SubscriptionCheckItem[];
  duplicates: Array<{ kind: string; count: number; monthly_total_cents: number; ids: string[] }>;
  by_kind: Array<{
    kind: string | null;
    count: number;
    yearly_cents: number;
    monthly_cents: number;
    ids: string[];
  }>;
}

/** Port of recurring.subscription_check: facts from the person's own charges, and when to ask. */
export function subscriptionCheck(
  asOf: unknown,
  subscriptions: unknown,
  kinds: unknown,
  thresholds: unknown,
  ownWordsRaw: unknown = null,
  ownKindsRaw: unknown = null,
): SubscriptionCheck {
  const today = parseDate(asOf);
  const limits = checkThresholds(thresholds);
  const table = kindTable(kinds);
  const builtin = new Set(table.map(([, k]) => k));
  const known = new Set([...builtin, ...ownKinds(ownKindsRaw, builtin)]);
  // The person's words first, so their call wins over the table; a kind set by hand wins over both.
  // Within each, the longest word found wins, ties by order (invariant 50).
  const mine = ownWords(ownWordsRaw, known);
  if (!Array.isArray(subscriptions)) throw new RuleError("invalid_series");
  const items: SubscriptionCheckItem[] = [];
  for (const raw of subscriptions) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new RuleError("invalid_series");
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.label !== "string" || typeof r.payee !== "string")
      throw new RuleError("invalid_series");
    if (!isInterval(r.interval)) throw new RuleError("invalid_interval");
    const interval = r.interval as string;
    const expected = assertInt(r.expected_cents, "invalid_amount");
    if (expected < 0) throw new RuleError("invalid_amount");
    const yearly = perYearCents(expected, interval);
    const nextDate = parseDate(r.next_date);
    const checked =
      r.checked_at === null || r.checked_at === undefined ? null : parseDate(r.checked_at);
    // Python sorts the (date, cents) tuples.
    const list = charges(r.charges)
      .filter(([d]) => daysUntil(d, today) >= 0)
      .sort((a, b) => compareText(iso(a[0]), iso(b[0])) || a[1] - b[1]);

    // A trial: the first charge is at most trial_max_cents and the next one, larger, follows
    // within trial_window_days. That step up is the trial ending, never a price rise.
    const [c0, c1] = list;
    const trialPair =
      c0 !== undefined &&
      c1 !== undefined &&
      c0[1] <= limits.trial_max_cents &&
      c1[1] > c0[1] &&
      daysUntil(c0[0], c1[0]) <= limits.trial_window_days;
    const trial =
      trialPair && c0 && c1 && !answeredSince(checked, c1[0])
        ? { trial_cents: c0[1], cents: c1[1], date: iso(c1[0]) }
        : null;
    // A price rise: the most recent charge above the one before it, shown while every charge
    // since is at that new price and no Keep came on or after the day it went up (see Python).
    let rise: SubscriptionCheckItem["price_rise"] = null;
    let up = -1;
    for (let i = list.length - 1; i > 0; i -= 1) {
      if ((list[i] as [Day, number])[1] > (list[i - 1] as [Day, number])[1]) {
        up = i;
        break;
      }
    }
    if (up > 0 && !(trialPair && up === 1)) {
      const before = list[up - 1] as [Day, number];
      const raised = list[up] as [Day, number];
      const latest = list[list.length - 1] as [Day, number];
      if (latest[1] === raised[1] && !answeredSince(checked, raised[0]))
        rise = { from_cents: before[1], to_cents: latest[1], date: iso(raised[0]) };
    }
    let renewal: SubscriptionCheckItem["renewal"] = null;
    if (farApart(interval)) {
      let due = nextDate;
      while (daysUntil(due, today) > 0) due = stepKeepingDay(due, interval, nextDate.d);
      if (daysUntil(today, due) <= limits.subscription_renewal_days)
        renewal = { date: iso(due), cents: expected };
    }
    const lastCharge = list.length ? (list[list.length - 1] as [Day, number])[0] : null;
    const ask =
      checked === null ||
      daysUntil(checked, today) >= limits.subscription_ask_days ||
      (renewal !== null && lastCharge !== null && !answeredSince(checked, lastCharge)) ||
      rise !== null ||
      trial !== null;
    const own = ownKind(r.own_kind, known);
    let kind: string | null;
    if (own !== null) kind = own === OTHER_KIND ? null : own;
    else {
      // The cleaned payee or its merchant key ("UBER *EATS" reads as UBER EATS).
      const clean = cleanDescription(r.payee);
      const key = merchantKey(r.payee);
      kind = longestWord(clean, key, mine) ?? longestWord(clean, key, table);
    }
    items.push({
      id: r.id,
      label: r.label,
      kind,
      ask,
      price_rise: rise,
      renewal,
      trial_turned_charge: trial,
      yearly_cents: yearly,
      monthly_cents: roundDiv(yearly, 12),
    });
  }
  items.sort(
    (a, b) =>
      b.yearly_cents - a.yearly_cents || compareText(a.label, b.label) || compareText(a.id, b.id),
  );
  const groups = new Map<string, SubscriptionCheckItem[]>();
  for (const i of items) {
    if (i.kind === null) continue;
    const g = groups.get(i.kind);
    if (g) g.push(i);
    else groups.set(i.kind, [i]);
  }
  const duplicates: SubscriptionCheck["duplicates"] = [];
  for (const [kind, members] of groups) {
    if (members.length < 2) continue;
    const total = members.reduce((s, m) => s + m.yearly_cents, 0);
    if (!Number.isSafeInteger(total)) throw new RuleError("invalid_amount");
    duplicates.push({
      kind,
      count: members.length,
      monthly_total_cents: roundDiv(total, 12),
      ids: members.map((m) => m.id),
    });
  }
  duplicates.sort(
    (a, b) => b.monthly_total_cents - a.monthly_total_cents || compareText(a.kind, b.kind),
  );
  // Where the money goes, by kind (see Python): the no-kind row is kind null, last on a tie.
  const held = new Map<string | null, SubscriptionCheckItem[]>();
  for (const i of items) {
    const g = held.get(i.kind);
    if (g) g.push(i);
    else held.set(i.kind, [i]);
  }
  const byKind: SubscriptionCheck["by_kind"] = [];
  for (const [kind, members] of held) {
    const total = members.reduce((s, m) => s + m.yearly_cents, 0);
    if (!Number.isSafeInteger(total)) throw new RuleError("invalid_amount");
    byKind.push({
      kind,
      count: members.length,
      yearly_cents: total,
      monthly_cents: roundDiv(total, 12),
      ids: members.map((m) => m.id),
    });
  }
  byKind.sort(
    (a, b) =>
      b.yearly_cents - a.yearly_cents ||
      Number(a.kind === null) - Number(b.kind === null) ||
      compareText(a.kind ?? "", b.kind ?? ""),
  );
  return { items, duplicates, by_kind: byKind };
}
