/** Port of stackd_rules/paycheck.py: a paycheck from the bank's own deposits (December 7, 2026). */

import { addDays, type Day, daysUntil, iso, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { assertInt, mul, ratioBps, roundDiv } from "./money.ts";
import { collapseSpaces, compareText, trimSpaces } from "./text.ts";

const CONFIG = ["change_cents", "change_bps", "late_days", "usual_count", "recent_count"] as const;
type Config = Record<(typeof CONFIG)[number], number>;

function readConfig(raw: unknown): Config {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new RuleError("invalid_config");
  const out = {} as Config;
  for (const key of CONFIG) {
    const value = assertInt((raw as Record<string, unknown>)[key], "invalid_config");
    if (value < 0 || (key.endsWith("_count") && value < 1)) throw new RuleError("invalid_config");
    out[key] = value;
  }
  return out;
}

interface Row {
  date: string;
  amount_cents: number;
}

function readPaycheck(raw: unknown): Row {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new RuleError("invalid_paychecks");
  const r = raw as Record<string, unknown>;
  const cents = assertInt(r.amount_cents, "invalid_amount");
  if (cents <= 0) throw new RuleError("invalid_amount");
  return { date: iso(parseDate(r.date)), amount_cents: cents };
}

function median(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  if (ordered.length % 2) return ordered[mid] as number;
  // Exact, as Python's integers: two amounts near 2^53 add past what a float holds.
  return roundDiv(BigInt(ordered[mid - 1] as number) + BigInt(ordered[mid] as number), 2);
}

export interface PaycheckSummary {
  count: number;
  latest: Row | null;
  usual_cents: number | null;
  change_cents: number | null;
  changed: "up" | "down" | null;
  missed: boolean;
  days_late: number | null;
  recent: Row[];
}

export function summary(
  asOf: unknown,
  paychecks: unknown,
  nextDate: unknown,
  config: unknown,
): PaycheckSummary {
  const today: Day = parseDate(asOf);
  const cfg = readConfig(config);
  if (!Array.isArray(paychecks)) throw new RuleError("invalid_paychecks");
  const todayIso = iso(today);
  const rows = paychecks
    .map(readPaycheck)
    .filter((p) => compareText(p.date, todayIso) <= 0)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => compareText(a.p.date, b.p.date) || a.i - b.i)
    .map(({ p }) => p);
  const expected = nextDate === null || nextDate === undefined ? null : parseDate(nextDate);

  const latest = rows.length ? (rows[rows.length - 1] as Row) : null;
  const before = rows
    .slice(0, -1)
    .map((p) => p.amount_cents)
    .slice(-cfg.usual_count);
  const usual = before.length ? median(before) : null;
  const change = latest === null || usual === null ? null : latest.amount_cents - usual;
  let changed: "up" | "down" | null = null;
  if (change && usual !== null) {
    const size = Math.abs(change);
    const big = size > cfg.change_cents || mul(size, 10000) > mul(usual, cfg.change_bps);
    if (big) changed = change > 0 ? "up" : "down";
  }

  let daysLate: number | null = null;
  if (expected !== null && !(latest !== null && compareText(latest.date, iso(expected)) >= 0)) {
    const late = daysUntil(expected, today);
    if (late > cfg.late_days) daysLate = late;
  }

  return {
    count: rows.length,
    latest,
    usual_cents: usual,
    change_cents: change,
    changed,
    missed: daysLate !== null,
    days_late: daysLate,
    recent: rows.slice(-cfg.recent_count),
  };
}

/** A pay stub (P.2): gross pay and what comes out, each line in one group. */
export const GROUPS = ["taxes", "retirement", "health", "other"] as const;
export type StubGroup = (typeof GROUPS)[number];
const PER_YEAR: Record<string, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };

interface Line {
  label: string;
  group: StubGroup;
  cents: number;
}

function readLine(raw: unknown): Line {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new RuleError("invalid_line");
  const r = raw as Record<string, unknown>;
  const { label, group } = r;
  if (
    typeof label !== "string" ||
    !trimSpaces(label) ||
    typeof group !== "string" ||
    !(GROUPS as readonly string[]).includes(group)
  )
    throw new RuleError("invalid_line");
  const cents = assertInt(r.cents, "invalid_amount");
  if (cents < 0) throw new RuleError("invalid_amount");
  return { label: collapseSpaces(trimSpaces(label)), group: group as StubGroup, cents };
}

function readLines(raw: unknown): Line[] {
  if (!Array.isArray(raw)) throw new RuleError("invalid_line");
  return raw.map(readLine);
}

export interface StubGroupTotal {
  group: "take_home" | StubGroup;
  cents: number;
  bps: number | null;
}

export interface Stub {
  gross_cents: number;
  deducted_cents: number;
  net_cents: number;
  groups: StubGroupTotal[];
}

export function stub(grossCents: unknown, lines: unknown): Stub {
  const gross = assertInt(grossCents, "invalid_amount");
  if (gross <= 0) throw new RuleError("invalid_amount");
  const rows = readLines(lines);
  // Exact, as Python's integers: lines past 2^53 are more than any gross, never too_large.
  const deductedExact = rows.reduce((sum, r) => sum + BigInt(r.cents), 0n);
  if (deductedExact > BigInt(gross)) throw new RuleError("deductions_exceed_gross");
  const deducted = Number(deductedExact);
  const net = gross - deducted;
  const groups: StubGroupTotal[] = [{ group: "take_home", cents: net, bps: ratioBps(net, gross) }];
  for (const g of GROUPS) {
    const total = rows.filter((r) => r.group === g).reduce((sum, r) => sum + r.cents, 0);
    if (total) groups.push({ group: g, cents: total, bps: ratioBps(total, gross) });
  }
  return { gross_cents: gross, deducted_cents: deducted, net_cents: net, groups };
}

const key = (label: string) => label.replace(/[a-z]/g, (c) => c.toUpperCase());

export interface MovedLine {
  label: string;
  group: StubGroup;
  before_cents: number;
  after_cents: number;
  change_cents: number;
}

export interface StubCompare {
  gross_change_cents: number;
  moved: MovedLine[];
  top: MovedLine | null;
  yearly_cents: number | null;
}

export function compare(
  beforeGrossCents: unknown,
  beforeLines: unknown,
  afterGrossCents: unknown,
  afterLines: unknown,
  interval: unknown,
): StubCompare {
  if (typeof interval !== "string" || !(interval in PER_YEAR))
    throw new RuleError("invalid_interval");
  const beforeGross = assertInt(beforeGrossCents, "invalid_amount");
  const afterGross = assertInt(afterGrossCents, "invalid_amount");
  if (beforeGross <= 0 || afterGross <= 0) throw new RuleError("invalid_amount");

  // Exact sums, as Python's integers; a figure past 2^53 is too_large, as Python's output check.
  const totals = (rows: Line[]) => {
    const out = new Map<string, { label: string; group: StubGroup; cents: bigint }>();
    for (const r of rows) {
      const k = key(r.label);
      const had = out.get(k);
      if (had) had.cents += BigInt(r.cents);
      else out.set(k, { label: r.label, group: r.group, cents: BigInt(r.cents) });
    }
    return out;
  };
  const safe = (n: bigint) => {
    if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < -BigInt(Number.MAX_SAFE_INTEGER))
      throw new RuleError("too_large");
    return Number(n);
  };
  const b = totals(readLines(beforeLines));
  const a = totals(readLines(afterLines));
  const keys = [...new Set([...b.keys(), ...a.keys()])].sort(compareText);
  const moved: MovedLine[] = [];
  for (const k of keys) {
    const was = b.get(k)?.cents ?? 0n;
    const now = a.get(k)?.cents ?? 0n;
    if (was !== now) {
      const src = (a.get(k) ?? b.get(k)) as { label: string; group: StubGroup };
      moved.push({
        label: src.label,
        group: src.group,
        before_cents: safe(was),
        after_cents: safe(now),
        change_cents: safe(now - was),
      });
    }
  }
  const order = moved.map((m, i) => ({ m, i }));
  order.sort((x, y) => Math.abs(y.m.change_cents) - Math.abs(x.m.change_cents) || x.i - y.i);
  const sorted = order.map(({ m }) => m);
  const top = sorted[0] ?? null;
  return {
    gross_change_cents: afterGross - beforeGross,
    moved: sorted,
    top,
    yearly_cents: top
      ? assertInt(top.change_cents * (PER_YEAR[interval] as number), "too_large")
      : null,
  };
}

const NORMAL: Record<string, [number, number]> = { weekly: [7, 4], biweekly: [14, 2] };

function counts(change: number, base: number, cfg: Config): boolean {
  const size = Math.abs(change);
  return size > cfg.change_cents || mul(size, 10000) > mul(base, cfg.change_bps);
}

export interface YearFromStub {
  pay_date: string;
  gross_cents: number;
  net_cents: number;
  groups: StubGroupTotal[];
}

function stubYtd(raw: unknown): YearFromStub | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new RuleError("invalid_stub");
  const r = raw as Record<string, unknown>;
  if (
    r.ytd_gross_cents === null ||
    r.ytd_gross_cents === undefined ||
    r.ytd_net_cents === null ||
    r.ytd_net_cents === undefined
  )
    return null;
  const gross = assertInt(r.ytd_gross_cents, "invalid_amount");
  const net = assertInt(r.ytd_net_cents, "invalid_amount");
  if (gross <= 0 || net < 0 || net > gross) throw new RuleError("invalid_amount");
  if (!Array.isArray(r.lines)) throw new RuleError("invalid_line");
  const totals: Record<StubGroup, number> = { taxes: 0, retirement: 0, health: 0, other: 0 };
  for (const line of r.lines) {
    if (line === null || typeof line !== "object" || Array.isArray(line))
      throw new RuleError("invalid_line");
    const l = line as Record<string, unknown>;
    if (typeof l.group !== "string" || !(GROUPS as readonly string[]).includes(l.group))
      throw new RuleError("invalid_line");
    if (l.ytd_cents === null || l.ytd_cents === undefined) continue;
    const ytd = assertInt(l.ytd_cents, "invalid_amount");
    if (ytd < 0) throw new RuleError("invalid_amount");
    totals[l.group as StubGroup] = assertInt(totals[l.group as StubGroup] + ytd, "too_large");
  }
  const groups: StubGroupTotal[] = [{ group: "take_home", cents: net, bps: ratioBps(net, gross) }];
  for (const g of GROUPS)
    if (totals[g]) groups.push({ group: g, cents: totals[g], bps: ratioBps(totals[g], gross) });
  return { pay_date: iso(parseDate(r.pay_date)), gross_cents: gross, net_cents: net, groups };
}

export interface PaycheckYear {
  year: number;
  count: number;
  take_home_cents: number;
  from_stub: YearFromStub | null;
  extra: { month: string; paydays: number } | null;
  raise: { since: string; change_cents: number } | null;
}

export function year(
  asOf: unknown,
  paychecks: unknown,
  stub: unknown,
  interval: unknown,
  nextPayday: unknown,
  config: unknown,
): PaycheckYear {
  const today = parseDate(asOf);
  const cfg = readConfig(config);
  if (typeof interval !== "string" || !(interval in PER_YEAR))
    throw new RuleError("invalid_interval");
  if (!Array.isArray(paychecks)) throw new RuleError("invalid_paychecks");
  const todayIso = iso(today);
  const rows = paychecks
    .map(readPaycheck)
    .filter((p) => compareText(p.date, todayIso) <= 0)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => compareText(a.p.date, b.p.date) || a.i - b.i)
    .map(({ p }) => p);
  const yearText = todayIso.slice(0, 4);
  const mine = rows.filter((p) => p.date.slice(0, 4) === yearText);

  let ytd = stubYtd(stub);
  if (ytd && (ytd.pay_date.slice(0, 4) !== yearText || compareText(ytd.pay_date, todayIso) > 0))
    ytd = null;

  let extra: PaycheckYear["extra"] = null;
  const normal = NORMAL[interval];
  if (normal && nextPayday !== null && nextPayday !== undefined) {
    const [step, usual] = normal;
    let day = parseDate(nextPayday);
    const end = iso(addDays(today, 366));
    const seen = new Map<string, number>();
    while (compareText(iso(day), end) <= 0) {
      const key = iso(day).slice(0, 7);
      seen.set(key, (seen.get(key) ?? 0) + 1);
      day = addDays(day, step);
    }
    for (const [key, n] of seen)
      if (n > usual) {
        extra = { month: key, paydays: n };
        break;
      }
  }

  let rise: PaycheckYear["raise"] = null;
  for (let i = rows.length - 1; i > 0; i--) {
    const now = (rows[i] as Row).amount_cents;
    const before = (rows[i - 1] as Row).amount_cents;
    const up = now - before;
    if (up > 0 && counts(up, before, cfg)) {
      const later = rows.slice(i + 1);
      if (later.every((p) => !counts(p.amount_cents - now, now, cfg)))
        rise = { since: (rows[i] as Row).date, change_cents: up };
      break;
    }
  }

  return {
    year: Number(yearText),
    count: mine.length,
    take_home_cents: assertInt(
      mine.reduce((s, p) => s + p.amount_cents, 0),
      "too_large",
    ),
    from_stub: ytd,
    extra,
    raise: rise,
  };
}
