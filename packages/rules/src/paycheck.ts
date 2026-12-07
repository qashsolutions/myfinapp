/** Port of stackd_rules/paycheck.py: a paycheck from the bank's own deposits (December 7, 2026). */

import { type Day, daysUntil, iso, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { assertInt, mul, roundDiv } from "./money.ts";
import { compareText } from "./text.ts";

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
  return roundDiv((ordered[mid - 1] as number) + (ordered[mid] as number), 2);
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
