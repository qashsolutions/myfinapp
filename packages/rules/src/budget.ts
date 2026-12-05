/** Port of stackd_rules/budget.py: 50/30/20 targets, monthly take-home, and the budget summary. */

import { type Day, daysUntil, iso, monthBounds, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { allocate, assertInt, mul, ratioBps, roundDiv } from "./money.ts";
import { compareText } from "./text.ts";

export type Bucket = "need" | "want" | "save";
const BUCKETS: Bucket[] = ["need", "want", "save"];
const METHODS = ["50_30_20", "zero_based"];
const FREQUENCIES: Record<string, [number, number]> = {
  weekly: [52, 12],
  biweekly: [26, 12],
  semimonthly: [2, 1],
  monthly: [1, 1],
};
const WEIGHTS_BPS = [5000, 3000, 2000];

export function targets503020(takeHomeCents: unknown): Record<Bucket, number> {
  const total = assertInt(takeHomeCents);
  if (total < 0) throw new RuleError("invalid_amount");
  const [need, want, save] = allocate(total, WEIGHTS_BPS, 2) as [number, number, number];
  return { need, want, save };
}

/** Port of budget.targets_split: the person's own needs / wants / save split. */
export function targetsSplit(takeHomeCents: unknown, splitBps: unknown): Record<Bucket, number> {
  const total = assertInt(takeHomeCents);
  if (total < 0) throw new RuleError("invalid_amount");
  const [need, want, save] = allocate(total, splitWeights(splitBps), 2) as [number, number, number];
  return { need, want, save };
}

function splitWeights(splitBps: unknown): number[] {
  if (splitBps === null || typeof splitBps !== "object" || Array.isArray(splitBps))
    throw new RuleError("invalid_split");
  const row = splitBps as Record<string, unknown>;
  const keys = Object.keys(row);
  if (keys.length !== BUCKETS.length || !BUCKETS.every((b) => keys.includes(b)))
    throw new RuleError("invalid_split");
  const weights = BUCKETS.map((b) => row[b]);
  if (weights.some((w) => typeof w !== "number" || !Number.isInteger(w) || w < 0 || w > 10000))
    throw new RuleError("invalid_split");
  if ((weights as number[]).reduce((a, b) => a + b, 0) !== 10000)
    throw new RuleError("invalid_split");
  return weights as number[];
}

export function monthlyTakeHome(amountCents: unknown, frequency: unknown): number {
  const amount = assertInt(amountCents);
  if (amount < 0) throw new RuleError("invalid_amount");
  if (typeof frequency !== "string" || !(frequency in FREQUENCIES))
    throw new RuleError("invalid_frequency");
  const [perYear, per] = FREQUENCIES[frequency] as [number, number];
  return roundDiv(mul(amount, perYear), per);
}

function bucketOf(value: unknown): Bucket | null {
  if (value === null || value === undefined) return null;
  if (!BUCKETS.includes(value as Bucket)) throw new RuleError("invalid_bucket");
  return value as Bucket;
}

interface Row {
  cents: number;
  direction: "in" | "out";
  category_id: string | null;
  bucket: Bucket | null;
}

function dayKey(d: Day): string {
  return iso(d);
}

function entries(raw: unknown, start: Day, end: Day, asOf: Day): Row[] {
  if (!Array.isArray(raw)) throw new RuleError("invalid_entries");
  const s = dayKey(start);
  const e = dayKey(end);
  const a = dayKey(asOf);
  const rows: Row[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      throw new RuleError("invalid_entry");
    const r = item as Record<string, unknown>;
    const day = dayKey(parseDate(r.date));
    const cents = assertInt(r.amount_cents);
    if (cents < 0) throw new RuleError("invalid_amount");
    if (r.direction !== "in" && r.direction !== "out") throw new RuleError("invalid_direction");
    if (typeof r.is_transfer !== "boolean") throw new RuleError("invalid_entry");
    const category = r.category_id ?? null;
    if (category !== null && typeof category !== "string") throw new RuleError("invalid_category");
    const bucket = bucketOf(r.bucket);
    if (day < s || day > e || day > a || r.is_transfer) continue;
    rows.push({ cents, direction: r.direction, category_id: category, bucket });
  }
  return rows;
}

interface Line {
  category_id: string;
  bucket: Bucket | null;
  planned_cents: number;
}

function lines(raw: unknown): Line[] {
  if (!Array.isArray(raw)) throw new RuleError("invalid_lines");
  const out: Line[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (
      typeof item !== "object" ||
      item === null ||
      Array.isArray(item) ||
      typeof (item as Line).category_id !== "string"
    ) {
      throw new RuleError("invalid_line");
    }
    const l = item as Record<string, unknown>;
    const planned = assertInt(l.planned_cents);
    if (planned < 0) throw new RuleError("invalid_amount");
    const id = l.category_id as string;
    if (seen.has(id)) throw new RuleError("duplicate_line");
    seen.add(id);
    out.push({ category_id: id, bucket: bucketOf(l.bucket), planned_cents: planned });
  }
  return out;
}

export interface BudgetSummary {
  start: string;
  end: string;
  method: string;
  take_home_cents: number;
  buckets: Array<{
    bucket: Bucket;
    planned_cents: number;
    spent_cents: number;
    left_cents: number;
  }>;
  categories: Array<{
    category_id: string;
    bucket: Bucket | null;
    planned_cents: number | null;
    spent_cents: number;
  }>;
  uncategorized_cents: number;
  total_spent_cents: number;
  left_to_assign_cents: number | null;
  kept_cents: number;
}

export function summary(
  asOf: unknown,
  method: unknown,
  takeHomeCents: unknown,
  rawLines: unknown,
  rawEntries: unknown,
  splitBps: unknown = null,
): BudgetSummary {
  if (typeof method !== "string" || !METHODS.includes(method))
    throw new RuleError("invalid_method");
  const takeHome = assertInt(takeHomeCents);
  if (takeHome < 0) throw new RuleError("invalid_amount");
  const day = parseDate(asOf);
  const [start, end] = monthBounds(day);
  const plannedLines = lines(rawLines);
  const rows = entries(rawEntries, start, end, day);

  const spentByCategory = new Map<string, number>();
  const bucketByCategory = new Map<string, Bucket | null>();
  for (const l of plannedLines) bucketByCategory.set(l.category_id, l.bucket);
  let uncategorized = 0;
  for (const r of rows) {
    const signed = r.direction === "out" ? r.cents : -r.cents;
    if (r.direction === "in" && r.bucket === null) continue;
    if (r.category_id === null) {
      uncategorized += signed;
      continue;
    }
    spentByCategory.set(r.category_id, (spentByCategory.get(r.category_id) ?? 0) + signed);
    if (!bucketByCategory.has(r.category_id)) bucketByCategory.set(r.category_id, r.bucket);
  }

  let plannedByBucket: Record<Bucket, number>;
  let leftToAssign: number | null;
  if (method === "50_30_20") {
    plannedByBucket =
      splitBps === null || splitBps === undefined
        ? targets503020(takeHome)
        : targetsSplit(takeHome, splitBps);
    leftToAssign = null;
  } else {
    plannedByBucket = { need: 0, want: 0, save: 0 };
    for (const l of plannedLines)
      if (l.bucket !== null) plannedByBucket[l.bucket] += l.planned_cents;
    leftToAssign = takeHome - plannedLines.reduce((sum, l) => sum + l.planned_cents, 0);
  }
  const spentByBucket: Record<Bucket, number> = { need: 0, want: 0, save: 0 };
  for (const [category, cents] of spentByCategory) {
    const bucket = bucketByCategory.get(category) ?? null;
    if (bucket !== null) spentByBucket[bucket] += cents;
  }
  const plannedLookup = new Map(plannedLines.map((l) => [l.category_id, l.planned_cents]));
  const categoryIds = [...new Set([...spentByCategory.keys(), ...plannedLookup.keys()])].sort(
    (a, b) => {
      const sa = spentByCategory.get(a) ?? 0;
      const sb = spentByCategory.get(b) ?? 0;
      if (sa !== sb) return sb - sa;
      return compareText(a, b);
    },
  );
  let totalSpent = uncategorized;
  for (const v of spentByCategory.values()) totalSpent += v;
  return {
    start: dayKey(start),
    end: dayKey(end),
    method,
    take_home_cents: takeHome,
    buckets: BUCKETS.map((b) => ({
      bucket: b,
      planned_cents: plannedByBucket[b],
      spent_cents: spentByBucket[b],
      left_cents: plannedByBucket[b] - spentByBucket[b],
    })),
    categories: categoryIds.map((c) => ({
      category_id: c,
      bucket: bucketByCategory.get(c) ?? null,
      planned_cents: method === "zero_based" ? (plannedLookup.get(c) ?? null) : null,
      spent_cents: spentByCategory.get(c) ?? 0,
    })),
    uncategorized_cents: uncategorized,
    total_spent_cents: totalSpent,
    left_to_assign_cents: leftToAssign,
    kept_cents: Math.max(0, takeHome - totalSpent),
  };
}

const MONTH = /^[0-9]{4}-[0-9]{2}$/;
const MAX_LEVEL_BPS = 100000;

function levelsOf(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new RuleError("invalid_levels");
  const levels: number[] = [];
  for (const v of raw) {
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0 || v > MAX_LEVEL_BPS)
      throw new RuleError("invalid_levels");
    const last = levels[levels.length - 1];
    if (last !== undefined && v <= last) throw new RuleError("invalid_levels");
    levels.push(v);
  }
  return levels;
}

export interface PaceItem {
  category_id: string;
  level_bps: number;
  spent_bps: number | null;
}

/** Port of budget.pace: the highest level of its plan each line's spending reached. */
export function pace(
  month: unknown,
  asOf: unknown,
  rawLines: unknown,
  levelsBps: unknown,
): { month: string; days_left: number; items: PaceItem[] } {
  if (typeof month !== "string" || !MONTH.test(month)) throw new RuleError("invalid_date");
  const day = parseDate(asOf);
  if (iso(day).slice(0, 7) !== month) throw new RuleError("invalid_date");
  const levels = levelsOf(levelsBps);
  if (!Array.isArray(rawLines)) throw new RuleError("invalid_lines");
  const [, end] = monthBounds(day);
  const seen = new Set<string>();
  const items: PaceItem[] = [];
  for (const item of rawLines) {
    if (
      typeof item !== "object" ||
      item === null ||
      Array.isArray(item) ||
      typeof (item as Record<string, unknown>).category_id !== "string"
    )
      throw new RuleError("invalid_line");
    const l = item as Record<string, unknown>;
    const id = l.category_id as string;
    const planned = assertInt(l.planned_cents);
    const spent = assertInt(l.spent_cents);
    if (planned < 0) throw new RuleError("invalid_amount");
    if (seen.has(id)) throw new RuleError("duplicate_line");
    seen.add(id);
    if (planned === 0) continue;
    const crossed = levels.filter((lv) => mul(spent, 10000) >= mul(planned, lv));
    const top = crossed[crossed.length - 1];
    if (top === undefined) continue;
    items.push({ category_id: id, level_bps: top, spent_bps: ratioBps(spent, planned) });
  }
  return { month, days_left: daysUntil(day, end) + 1, items };
}

export interface SuggestLine {
  category_id: string;
  avg_cents: number;
  planned_cents: number;
}

export interface SuggestTrim {
  category_id: string;
  from_cents: number;
  to_cents: number;
  cut_cents: number;
  yearly_cents: number;
}

export interface Suggestion {
  months: number;
  lines: SuggestLine[];
  needs_cents: number;
  wants_cents: number;
  save_cents: number;
  left_cents: number;
  save_target_cents: number;
  short_cents: number;
  trims: SuggestTrim[];
  short_after_cents: number;
}

function suggestConfig(raw: unknown): [number, number, number] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new RuleError("invalid_config");
  const r = raw as Record<string, unknown>;
  const values = [r.trim_max_bps, r.step_cents, r.max_trims];
  if (values.some((v) => typeof v !== "number" || !Number.isInteger(v)))
    throw new RuleError("invalid_config");
  const [trimMax, step, most] = values as [number, number, number];
  if (trimMax < 0 || trimMax > 10000 || step <= 0 || most < 0)
    throw new RuleError("invalid_config");
  return [trimMax, step, most];
}

/** A suggested budget from whole months of the person's own spending (services/rules budget.suggest). */
export function suggest(
  categories: unknown,
  takeHomeCents: unknown,
  config: unknown,
  splitBps: unknown,
): Suggestion {
  const total = assertInt(takeHomeCents);
  if (total <= 0) throw new RuleError("invalid_amount");
  const [trimMax, step, most] = suggestConfig(config);
  const weights =
    splitBps === null || splitBps === undefined ? WEIGHTS_BPS : splitWeights(splitBps);
  const saveTarget = allocate(total, weights, 2)[2] as number;
  if (!Array.isArray(categories)) throw new RuleError("invalid_lines");
  let months: number | null = null;
  const seen = new Set<string>();
  const rows: Array<SuggestLine & { bucket: Bucket }> = [];
  const sums: Record<Bucket, number> = { need: 0, want: 0, save: 0 };
  for (const raw of categories as unknown[]) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw))
      throw new RuleError("invalid_line");
    const row = raw as Record<string, unknown>;
    if (typeof row.category_id !== "string") throw new RuleError("invalid_line");
    const bucket = bucketOf(row.bucket);
    if (bucket === null) throw new RuleError("invalid_bucket");
    const cents = row.months_cents;
    if (!Array.isArray(cents) || cents.length === 0) throw new RuleError("invalid_months");
    const values = cents.map((c) => assertInt(c));
    if (values.some((v) => v < 0)) throw new RuleError("invalid_amount");
    if (months === null) months = values.length;
    else if (values.length !== months) throw new RuleError("invalid_months");
    if (seen.has(row.category_id)) throw new RuleError("duplicate_line");
    seen.add(row.category_id);
    const sum = values.reduce((a, b) => a + BigInt(b), 0n);
    const avg = roundDiv(sum, values.length);
    const planned = roundDiv(avg, 100) * 100;
    sums[bucket] += planned;
    rows.push({ category_id: row.category_id, bucket, avg_cents: avg, planned_cents: planned });
  }
  const plannedTotal = sums.need + sums.want + sums.save;
  const left = total - plannedTotal;
  const short = Math.max(0, saveTarget - (sums.save + Math.max(0, left)));
  let remaining = short;
  const trims: SuggestTrim[] = [];
  const wants = rows
    .filter((r) => r.bucket === "want" && r.planned_cents > 0)
    .sort((a, b) => b.planned_cents - a.planned_cents || compareText(a.category_id, b.category_id));
  for (const r of wants) {
    if (remaining <= 0 || trims.length >= most) break;
    const cap = roundDiv(mul(r.planned_cents, trimMax), 10000 * step) * step;
    // Exact: what is still short, rounded up to a step (Python's -(-a // b) * b).
    const need = Number((BigInt(remaining) + BigInt(step) - 1n) / BigInt(step)) * step;
    const cut = Math.min(cap, need, r.planned_cents);
    if (cut <= 0) continue;
    trims.push({
      category_id: r.category_id,
      from_cents: r.planned_cents,
      to_cents: r.planned_cents - cut,
      cut_cents: cut,
      yearly_cents: cut * 12,
    });
    remaining = Math.max(0, remaining - cut);
  }
  return {
    months: months ?? 0,
    lines: rows.map(({ category_id, avg_cents, planned_cents }) => ({
      category_id,
      avg_cents,
      planned_cents,
    })),
    needs_cents: sums.need,
    wants_cents: sums.want,
    save_cents: sums.save,
    left_cents: left,
    save_target_cents: saveTarget,
    short_cents: short,
    trims,
    short_after_cents: remaining,
  };
}

export interface RolloverMonth {
  month: string;
  carried_in_cents: number;
  available_cents: number;
  left_cents: number;
}

function monthIndex(value: unknown): number {
  if (typeof value !== "string" || !MONTH.test(value)) throw new RuleError("invalid_date");
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5));
  if (month < 1 || month > 12 || year < 1) throw new RuleError("invalid_date");
  return year * 12 + month - 1;
}

/** Budget rollover (docs/spec.md): what's left of a month carries into the next; over never does. */
export function rollover(months: unknown): { months: RolloverMonth[]; carry_out_cents: number } {
  if (!Array.isArray(months)) throw new RuleError("invalid_months");
  const out: RolloverMonth[] = [];
  let carried = 0;
  let previous: number | null = null;
  let left = 0;
  for (const item of months) {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      throw new RuleError("invalid_months");
    const m = item as Record<string, unknown>;
    const index = monthIndex(m.month);
    const planned = assertInt(m.planned_cents);
    const spent = assertInt(m.spent_cents);
    if (planned < 0) throw new RuleError("invalid_amount");
    if (previous !== null && index !== previous + 1) throw new RuleError("months_not_consecutive");
    if (previous !== null) carried = Math.max(0, left);
    previous = index;
    const available = planned + carried;
    left = available - spent;
    out.push({
      month: m.month as string,
      carried_in_cents: carried,
      available_cents: available,
      left_cents: left,
    });
  }
  return { months: out, carry_out_cents: out.length ? Math.max(0, left) : 0 };
}
