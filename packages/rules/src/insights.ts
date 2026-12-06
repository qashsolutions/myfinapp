/**
 * Port of stackd_rules/insights.py (fast-follow 8): safe to spend, categories running above
 * usual, quarterly / yearly bills ahead, and last year's high months coming up again. Integer
 * cents, UTC day numbers, every rounding through roundDiv.
 */

import { addDays, addMonths, type Day, daysInMonth, daysUntil, iso, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { cleanDescription } from "./fingerprint.ts";
import { assertInt, mul, roundDiv } from "./money.ts";
import { INTERVALS, step } from "./recurring.ts";
import { compareText, trimSpaces } from "./text.ts";

const LUMPY = new Set(["quarterly", "yearly"]);

function threshold(thresholds: unknown, key: string): number {
  if (typeof thresholds !== "object" || thresholds === null || Array.isArray(thresholds))
    throw new RuleError("invalid_thresholds");
  const value = (thresholds as Record<string, unknown>)[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    throw new RuleError("invalid_thresholds");
  return value;
}

function key(day: Day): string {
  return iso(day).slice(0, 10);
}

function monthKey(day: Day): string {
  return iso(day).slice(0, 7);
}

function monthStart(day: Day): Day {
  return { y: day.y, m: day.m, d: 1 };
}

function withDay(day: Day, d: number): Day {
  return { y: day.y, m: day.m, d };
}

function cmp(a: Day, b: Day): number {
  const ka = key(a);
  const kb = key(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

// --- safe to spend -------------------------------------------------------------------------

export interface SafeToSpend {
  safe_cents: number;
  per_day_cents: number;
  until: string;
  days: number;
  lowest_cents: number;
  lowest_date: string;
  /** The payday the window ends the day before, or null for the `until` window. */
  payday: string | null;
  /** pay_period: through the next whole pay period; payday: to the next payday; until. */
  window: "pay_period" | "payday" | "until";
}

/** The paydays after today, once each, earliest first. */
function paydaysAhead(raw: unknown, today: Day): Day[] {
  if (!Array.isArray(raw)) throw new RuleError("invalid_paydays");
  const seen = new Map<string, Day>();
  for (const p of raw) {
    const day = parseDate(p);
    if (cmp(day, today) > 0) seen.set(key(day), day);
  }
  return [...seen.values()].sort(cmp);
}

/**
 * The window runs from today through the day before the payday after next when two paydays are
 * known (the next whole pay period, October 29, 2026), the day before the next payday when one
 * is known, else through `until`. `paydays` null keeps the `until` window.
 */
export function safeToSpend(
  days: unknown,
  bufferCents: unknown,
  asOf: unknown,
  until: unknown,
  paydays: unknown = null,
): SafeToSpend {
  const today = parseDate(asOf);
  let last = parseDate(until);
  const buffer = assertInt(bufferCents);
  let payday: Day | null = null;
  let kind: SafeToSpend["window"] = "until";
  if (paydays !== null && paydays !== undefined) {
    const ahead = paydaysAhead(paydays, today);
    if (ahead.length >= 2) {
      payday = ahead[1] as Day;
      kind = "pay_period";
    } else if (ahead.length === 1) {
      payday = ahead[0] as Day;
      kind = "payday";
    }
    if (payday) last = addDays(payday, -1);
  }
  if (!Array.isArray(days)) throw new RuleError("invalid_days");
  const window: Array<[Day, number]> = [];
  for (const raw of days) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new RuleError("invalid_days");
    const r = raw as Record<string, unknown>;
    const day = parseDate(r.date);
    const balance = assertInt(r.balance_cents);
    if (cmp(today, day) <= 0 && cmp(day, last) <= 0) window.push([day, balance]);
  }
  if (window.length === 0) throw new RuleError("invalid_range");
  window.sort((a, b) => cmp(a[0], b[0]));
  let [lowestDay, lowest] = window[0] as [Day, number];
  for (const [day, balance] of window) {
    if (balance < lowest) {
      lowestDay = day;
      lowest = balance;
    }
  }
  const safe = Math.max(0, lowest - buffer);
  return {
    safe_cents: safe,
    per_day_cents: roundDiv(safe, window.length),
    until: key((window[window.length - 1] as [Day, number])[0]),
    days: window.length,
    lowest_cents: lowest,
    lowest_date: key(lowestDay),
    payday: payday ? key(payday) : null,
    window: kind,
  };
}

// --- spend rows ----------------------------------------------------------------------------

interface SpendRow {
  date: Day;
  net: number;
  category_id: string | null;
}

function spendRows(entries: unknown): SpendRow[] {
  if (!Array.isArray(entries)) throw new RuleError("invalid_entries");
  return entries.map((raw) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new RuleError("invalid_entry");
    const r = raw as Record<string, unknown>;
    const date = parseDate(r.date);
    const cents = assertInt(r.amount_cents);
    if (cents < 0) throw new RuleError("invalid_amount");
    if (r.direction !== "in" && r.direction !== "out") throw new RuleError("invalid_direction");
    if (typeof r.is_transfer !== "boolean") throw new RuleError("invalid_entry");
    const kind = r.category_kind ?? null;
    if (kind !== "expense" && kind !== "income" && kind !== null)
      throw new RuleError("invalid_category");
    const category = r.category_id ?? null;
    if (category !== null && typeof category !== "string") throw new RuleError("invalid_category");
    let net = 0;
    if (!r.is_transfer && kind === "expense") net = r.direction === "out" ? cents : -cents;
    return { date, net, category_id: category as string | null };
  });
}

function between(day: Day, start: Day, end: Day): boolean {
  return cmp(start, day) <= 0 && cmp(day, end) <= 0;
}

// --- more than usual -----------------------------------------------------------------------

export interface UsualFlag {
  category_id: string;
  current_cents: number;
  usual_cents: number;
  increase_cents: number;
}

/**
 * The first day the person's data covers (October 29, 2026): a month is history only when this is
 * on or before its 1st. Null: every month with entries counts.
 */
function coveredFrom(historyFrom: unknown): Day | null {
  return historyFrom === null || historyFrom === undefined ? null : parseDate(historyFrom);
}

function covered(start: Day, since: Day | null): boolean {
  return since === null || cmp(since, start) <= 0;
}

export function vsUsual(
  asOf: unknown,
  entries: unknown,
  thresholds: unknown,
  months: unknown,
  historyFrom: unknown = null,
): { months_used: number; flagged: UsualFlag[] } {
  const today = parseDate(asOf);
  const since = coveredFrom(historyFrom);
  const floorCents = threshold(thresholds, "usual_increase_cents");
  const floorBps = threshold(thresholds, "usual_increase_bps");
  const lookback = assertInt(months);
  if (lookback < 1) throw new RuleError("invalid_months");
  const rows = spendRows(entries);
  const thisMonth = monthStart(today);
  const current = new Map<string, number>();
  for (const r of rows) {
    if (between(r.date, thisMonth, today) && r.category_id !== null && r.net)
      current.set(r.category_id, (current.get(r.category_id) ?? 0) + r.net);
  }
  let used = 0;
  const past = new Map<string, number>();
  for (let back = 1; back <= lookback; back++) {
    const start = addMonths(thisMonth, -back);
    const end = withDay(start, Math.min(today.d, daysInMonth(start)));
    const monthEnd = withDay(start, daysInMonth(start));
    if (!rows.some((r) => between(r.date, start, monthEnd))) continue;
    if (!covered(start, since)) continue; // partly covered is not "usual" (October 29, 2026)
    used += 1;
    for (const r of rows) {
      if (between(r.date, start, end) && r.category_id !== null && r.net)
        past.set(r.category_id, (past.get(r.category_id) ?? 0) + r.net);
    }
  }
  const flagged: UsualFlag[] = [];
  if (used) {
    for (const [category, now] of current) {
      const usual = roundDiv(past.get(category) ?? 0, used);
      const increase = now - usual;
      if (increase >= floorCents && mul(now, 10000) >= mul(usual, 10000 + floorBps)) {
        flagged.push({
          category_id: category,
          current_cents: now,
          usual_cents: usual,
          increase_cents: increase,
        });
      }
    }
  }
  flagged.sort((a, b) =>
    a.increase_cents !== b.increase_cents
      ? b.increase_cents - a.increase_cents
      : compareText(a.category_id, b.category_id),
  );
  return { months_used: used, flagged };
}

// --- bigger months ahead -------------------------------------------------------------------

export interface LumpyBill {
  payee: string;
  interval: string;
  due_date: string;
  amount_cents: number;
  months_to_save: number;
  per_month_cents: number;
}

export function lumpyBills(
  asOf: unknown,
  series: unknown,
  thresholds: unknown,
  months: unknown,
): { bills: LumpyBill[]; months: Array<{ month: string; total_cents: number; big: boolean }> } {
  const today = parseDate(asOf);
  const bigCents = threshold(thresholds, "lumpy_month_cents");
  const horizon = assertInt(months);
  if (horizon < 1) throw new RuleError("invalid_months");
  if (!Array.isArray(series)) throw new RuleError("invalid_series");
  const firstMonth = monthStart(today);
  const lastMonth = addMonths(firstMonth, horizon - 1);
  const lastDay = withDay(lastMonth, daysInMonth(lastMonth));
  const bills: LumpyBill[] = [];
  const totals = new Map<string, number>();
  for (const raw of series) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new RuleError("invalid_series");
    const r = raw as Record<string, unknown>;
    const interval = r.interval;
    if (typeof interval !== "string" || !(INTERVALS as readonly string[]).includes(interval))
      throw new RuleError("invalid_interval");
    if (r.kind !== "bill" && r.kind !== "income") throw new RuleError("invalid_series");
    const cents = assertInt(r.expected_cents);
    if (cents < 0) throw new RuleError("invalid_amount");
    const payee = cleanDescription(r.payee);
    let due = parseDate(r.next_date);
    if (r.kind !== "bill" || !LUMPY.has(interval)) continue;
    while (cmp(due, today) < 0) due = step(due, interval);
    const monthsToSave = (due.y - today.y) * 12 + due.m - today.m + 1;
    bills.push({
      payee,
      interval,
      due_date: key(due),
      amount_cents: cents,
      months_to_save: monthsToSave,
      per_month_cents: roundDiv(cents, monthsToSave),
    });
    let occurrence = due;
    while (cmp(occurrence, lastDay) <= 0) {
      const k = monthKey(occurrence);
      totals.set(k, (totals.get(k) ?? 0) + cents);
      occurrence = step(occurrence, interval);
    }
  }
  bills.sort((a, b) => compareText(a.due_date, b.due_date) || compareText(a.payee, b.payee));
  return {
    bills,
    months: [...totals.keys()].sort().map((month) => ({
      month,
      total_cents: totals.get(month) as number,
      big: (totals.get(month) as number) >= bigCents,
    })),
  };
}

// --- seasonal spikes -----------------------------------------------------------------------

export interface SeasonalFlag {
  month: string;
  last_year_month: string;
  last_year_cents: number;
  usual_cents: number;
  increase_cents: number;
}

export function seasonal(
  asOf: unknown,
  entries: unknown,
  thresholds: unknown,
  historyFrom: unknown = null,
): { months_of_history: number; flagged: SeasonalFlag[] } {
  const today = parseDate(asOf);
  const since = coveredFrom(historyFrom);
  const floorCents = threshold(thresholds, "seasonal_increase_cents");
  const floorBps = threshold(thresholds, "seasonal_increase_bps");
  const rows = spendRows(entries);
  const thisMonth = monthStart(today);
  const byMonth = new Map<string, number>();
  const withEntries = new Set<string>();
  for (const r of rows) {
    const k = monthKey(r.date);
    withEntries.add(k);
    byMonth.set(k, (byMonth.get(k) ?? 0) + r.net);
  }
  const counts = (month: Day): boolean => withEntries.has(monthKey(month)) && covered(month, since);
  const history: string[] = [];
  for (let back = 1; back <= 12; back++) {
    const month = addMonths(thisMonth, -back);
    if (counts(month)) history.push(monthKey(month));
  }
  const flagged: SeasonalFlag[] = [];
  if (history.length >= 6) {
    const usual = roundDiv(
      history.reduce((sum, k) => sum + (byMonth.get(k) ?? 0), 0),
      history.length,
    );
    for (const ahead of [1, 2]) {
      const month = addMonths(thisMonth, ahead);
      const lastYear = monthKey(addMonths(month, -12));
      if (!counts(addMonths(month, -12))) continue;
      const spent = byMonth.get(lastYear) ?? 0;
      const increase = spent - usual;
      if (increase >= floorCents && mul(spent, 10000) >= mul(usual, 10000 + floorBps)) {
        flagged.push({
          month: monthKey(month),
          last_year_month: lastYear,
          last_year_cents: spent,
          usual_cents: usual,
          increase_cents: increase,
        });
      }
    }
  }
  return { months_of_history: history.length, flagged };
}

export interface TopSpending {
  largest: Array<{ id: string; date: string; amount_cents: number; payee: string | null }>;
  merchants: Array<{
    key: string;
    name: string;
    count: number;
    total_cents: number;
    last_date: string;
  }>;
  count: number;
}

interface TopRow {
  id: string;
  date: string;
  cents: number;
  out: boolean;
  payee: string | null;
  key: string;
}

function topRow(raw: unknown): TopRow {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new RuleError("invalid_entry");
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string") throw new RuleError("invalid_entry");
  const cents = assertInt(r.amount_cents, "invalid_amount");
  if (cents < 0) throw new RuleError("invalid_amount");
  if ((r.direction !== "in" && r.direction !== "out") || typeof r.is_transfer !== "boolean")
    throw new RuleError("invalid_entry");
  const payee = r.payee ?? null;
  if (payee !== null && typeof payee !== "string") throw new RuleError("invalid_description");
  return {
    id: r.id,
    date: iso(parseDate(r.date)),
    cents,
    out: r.direction === "out" && !r.is_transfer,
    payee,
    key: payee !== null ? cleanDescription(payee) : "",
  };
}

const byText = compareText;

/** The biggest single amounts out and the merchants paid most often between two dates. */
export function topSpending(
  start: unknown,
  end: unknown,
  rawEntries: unknown,
  limit: unknown,
): TopSpending {
  const first = iso(parseDate(start));
  const last = iso(parseDate(end));
  if (last < first) throw new RuleError("invalid_range");
  const n = assertInt(limit, "invalid_limit");
  if (n < 1 || n > 20) throw new RuleError("invalid_limit");
  if (!Array.isArray(rawEntries)) throw new RuleError("invalid_entries");
  const rows = rawEntries.map(topRow).filter((r) => r.out && first <= r.date && r.date <= last);
  const bySize = [...rows].sort(
    (a, b) => b.cents - a.cents || byText(b.date, a.date) || byText(a.id, b.id),
  );
  const largest = bySize
    .slice(0, n)
    .map((r) => ({ id: r.id, date: r.date, amount_cents: r.cents, payee: r.payee }));
  const groups = new Map<string, TopRow[]>();
  for (const r of rows) {
    if (!r.key) continue;
    const list = groups.get(r.key) ?? [];
    list.push(r);
    groups.set(r.key, list);
  }
  const merchants = [...groups.entries()].map(([key, items]) => {
    // the latest date; on the same day the smallest id
    const latest = [...items].sort(
      (a, b) => byText(b.date, a.date) || byText(a.id, b.id),
    )[0] as TopRow;
    return {
      key,
      name: trimSpaces(latest.payee ?? ""),
      count: items.length,
      total_cents: items.reduce((sum, r) => sum + r.cents, 0),
      last_date: latest.date,
    };
  });
  merchants.sort(
    (a, b) => b.count - a.count || b.total_cents - a.total_cents || byText(a.key, b.key),
  );
  return { largest, merchants: merchants.slice(0, n), count: rows.length };
}

// --- one change (the month review, October 28, 2026) -------------------------------------

export interface OneChangePick {
  index: number;
  kind: string;
  yearly_cents: number;
}

function changeOrder(order: unknown): string[] {
  if (
    !Array.isArray(order) ||
    order.length === 0 ||
    !order.every((k) => typeof k === "string") ||
    new Set(order).size !== order.length
  )
    throw new RuleError("invalid_order");
  return order as string[];
}

/**
 * The month review's one change: the candidate worth the most a year. Each candidate is
 * {kind, amounts_cents, months}: yearly = roundDiv(Σ amounts × 12, months). Yearly ≤ 0 is
 * skipped; the largest wins, ties by the kind's place in `order`, then the earlier candidate.
 */
export function oneChange(candidates: unknown, order: unknown): { pick: OneChangePick | null } {
  const kinds = changeOrder(order);
  if (!Array.isArray(candidates)) throw new RuleError("invalid_candidates");
  let best: [number, number, number] | null = null; // yearly, rank, index
  let pick: OneChangePick | null = null;
  for (const [index, raw] of candidates.entries()) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new RuleError("invalid_candidates");
    const row = raw as Record<string, unknown>;
    const kind = row.kind;
    if (typeof kind !== "string" || !kinds.includes(kind)) throw new RuleError("invalid_kind");
    const amounts = row.amounts_cents;
    if (!Array.isArray(amounts) || amounts.length === 0) throw new RuleError("invalid_amount");
    let total = 0n;
    for (const a of amounts) total += BigInt(assertInt(a, "invalid_amount"));
    const months = row.months;
    if (typeof months !== "number" || !Number.isInteger(months) || months < 1)
      throw new RuleError("invalid_months");
    const yearly = roundDiv(total * 12n, assertInt(months, "invalid_months"));
    if (yearly <= 0) continue;
    const rank = kinds.indexOf(kind);
    if (
      best === null ||
      yearly > best[0] ||
      (yearly === best[0] && (rank < best[1] || (rank === best[1] && index < best[2])))
    ) {
      best = [yearly, rank, index];
      pick = { index, kind, yearly_cents: yearly };
    }
  }
  return { pick };
}

/** Age of money (docs/spec.md): oldest money spent first; the last `window` spends, cents-weighted. */
export function ageOfMoney(
  asOf: unknown,
  entries: unknown,
  window: unknown,
): { days: number | null; outflows: number; uncovered_cents: number } {
  const today = parseDate(asOf);
  const size = assertInt(window);
  if (size < 1 || size > 1000) throw new RuleError("invalid_window");
  if (!Array.isArray(entries)) throw new RuleError("invalid_entry");
  const rows: Array<{ day: Day; kind: number; i: number; cents: number }> = [];
  entries.forEach((raw, i) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new RuleError("invalid_entry");
    const e = raw as Record<string, unknown>;
    if (e.direction !== "in" && e.direction !== "out") throw new RuleError("invalid_entry");
    const cents = assertInt(e.amount_cents);
    if (cents < 0) throw new RuleError("invalid_entry");
    const day = parseDate(e.date);
    if (daysUntil(today, day) > 0) return;
    rows.push({ day, kind: e.direction === "in" ? 0 : 1, i, cents });
  });
  rows.sort((a, b) => daysUntil(b.day, a.day) || a.kind - b.kind || a.i - b.i);
  const lots: Array<{ day: Day; left: number }> = [];
  const outs: Array<{ cents: number; covered: number; weighted: bigint }> = [];
  for (const r of rows) {
    if (r.kind === 0) {
      if (r.cents > 0) lots.push({ day: r.day, left: r.cents });
      continue;
    }
    let need = r.cents;
    let weighted = 0n;
    let covered = 0;
    while (need > 0 && lots.length > 0) {
      const lot = lots[0] as { day: Day; left: number };
      const take = Math.min(need, lot.left);
      weighted += mul(take, daysUntil(lot.day, r.day));
      covered += take;
      need -= take;
      lot.left -= take;
      if (lot.left === 0) lots.shift();
    }
    outs.push({ cents: r.cents, covered, weighted });
  }
  const last = outs.slice(-size);
  const covered = last.reduce((s, o) => s + o.covered, 0);
  const weighted = last.reduce((s, o) => s + o.weighted, 0n);
  return {
    days: covered > 0 ? roundDiv(weighted, covered) : null,
    outflows: last.length,
    uncovered_cents: last.reduce((s, o) => s + (o.cents - o.covered), 0),
  };
}
