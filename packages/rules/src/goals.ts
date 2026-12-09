/** Port of stackd_rules/goals.py: progress for the four goal kinds, weekly pace, spend-less baseline. */

import { addDays, type Day, daysUntil, iso, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { assertInt, mul, ratioBps, roundDiv, safeNumber } from "./money.ts";

const KINDS = ["save", "payoff", "spend_less", "habit"];
const EVENT_TYPES = ["deposit", "withdrawal", "balance_update", "checkin"];

interface Ev {
  type: string;
  date: Day;
  amount_cents: number | null;
  order: number;
}

export function goalEvents(raw: unknown): Ev[] {
  return events(raw);
}

function events(raw: unknown): Ev[] {
  if (!Array.isArray(raw)) throw new RuleError("invalid_events");
  return raw.map((e, i) => {
    if (
      typeof e !== "object" ||
      e === null ||
      Array.isArray(e) ||
      !EVENT_TYPES.includes((e as Ev).type)
    )
      throw new RuleError("invalid_event");
    const r = e as Record<string, unknown>;
    const date = parseDate(r.date);
    let amount: number | null = null;
    if (r.type === "checkin") {
      if (r.amount_cents !== undefined && r.amount_cents !== null)
        throw new RuleError("invalid_event");
    } else {
      amount = assertInt(r.amount_cents);
      if (amount < 0) throw new RuleError("invalid_amount");
    }
    return { type: r.type as string, date, amount_cents: amount, order: i };
  });
}

function weeklyPace(remaining: number, daysLeft: number | null): [number | null, number | null] {
  if (daysLeft === null) return [null, null];
  const weeks = Math.max(1, Math.ceil(daysLeft / 7));
  return [weeks, roundDiv(remaining, weeks)];
}

export interface GoalProgress {
  kind: string;
  current: number;
  target: number;
  remaining: number;
  progress_bps: number | null;
  display_bps: number;
  days_left: number | null;
  weeks_left: number | null;
  weekly_pace: number | null;
  status: "reached" | "overdue" | "active";
  end_date: string | null;
}

export function progress(goal: unknown, rawEvents: unknown, asOf: unknown): GoalProgress {
  if (
    typeof goal !== "object" ||
    goal === null ||
    Array.isArray(goal) ||
    !KINDS.includes((goal as { kind: string }).kind)
  ) {
    throw new RuleError("invalid_goal");
  }
  const g = goal as Record<string, unknown>;
  const kind = g.kind as string;
  const today = parseDate(asOf);
  const start = parseDate(g.start_date);
  let end: Day | null =
    g.end_date === null || g.end_date === undefined ? null : parseDate(g.end_date);
  if (end !== null && iso(end) < iso(start)) throw new RuleError("invalid_goal");
  const rows = events(rawEvents);

  let target: number;
  let current: number;
  if (kind === "habit") {
    target = assertInt(g.target_days);
    if (target <= 0) throw new RuleError("invalid_goal");
    if (end === null) end = addDays(start, target - 1);
    const s = iso(start);
    const e = iso(end);
    const checked = new Set<string>();
    for (const ev of rows) {
      const d = iso(ev.date);
      if (ev.type === "checkin" && d >= s && d <= e) checked.add(d);
    }
    current = checked.size;
  } else {
    target = assertInt(g.target_cents);
    if (target <= 0) throw new RuleError("invalid_goal");
    if (kind === "save") {
      current =
        rows
          .filter((ev) => ev.type === "deposit")
          .reduce((sum, ev) => sum + (ev.amount_cents ?? 0), 0) -
        rows
          .filter((ev) => ev.type === "withdrawal")
          .reduce((sum, ev) => sum + (ev.amount_cents ?? 0), 0);
    } else if (kind === "payoff") {
      const updates = rows
        .filter((ev) => ev.type === "balance_update")
        .sort((a, b) => {
          const ka = `${iso(a.date)}|${String(a.order).padStart(9, "0")}`;
          const kb = `${iso(b.date)}|${String(b.order).padStart(9, "0")}`;
          return ka < kb ? -1 : ka > kb ? 1 : 0;
        });
      const latest = updates.length
        ? (updates[updates.length - 1]?.amount_cents ?? target)
        : target;
      current = target - latest;
    } else {
      const baseline = assertInt(g.baseline_cents);
      const spent = assertInt(g.period_spend_cents);
      current = baseline - spent;
    }
  }

  const daysLeft = end !== null ? daysUntil(today, end) : null;
  const reached = current >= target;
  const remaining = Math.max(0, target - current);
  const [weeksLeft, pace] = weeklyPace(remaining, daysLeft);
  const progressBps = ratioBps(current, target);
  return {
    kind,
    current,
    target,
    remaining,
    progress_bps: progressBps,
    display_bps: Math.max(0, Math.min(10000, progressBps ?? 0)),
    days_left: daysLeft,
    weeks_left: weeksLeft,
    weekly_pace: reached ? 0 : pace,
    status: reached ? "reached" : daysLeft !== null && daysLeft < 0 ? "overdue" : "active",
    end_date: end !== null ? iso(end) : null,
  };
}

export function spendLessBaseline(estimateCents: unknown, previousMonthsCents: unknown): number {
  const estimate = assertInt(estimateCents);
  if (estimate < 0) throw new RuleError("invalid_amount");
  if (!Array.isArray(previousMonthsCents)) throw new RuleError("invalid_history");
  const history = previousMonthsCents.map((v) => assertInt(v));
  if (history.some((v) => v < 0)) throw new RuleError("invalid_amount");
  if (history.length === 0) return estimate;
  const recent = history.slice(-3);
  return roundDiv(
    recent.reduce((s, v) => s + v, 0),
    recent.length,
  );
}

// Your goals: Ahead / On track / Behind (December 9, 2026; port of goals.pace_status).
const BAND_KINDS = ["period", "two_periods", "cents"];

export interface PaceStatus {
  status: "paused" | "ongoing" | "reached" | "overdue" | "start" | "behind" | "on_track" | "ahead";
  expected: number | null;
  actual: number | null;
  gap: number | null;
  band: number | null;
  finish_date: string | null;
}

function paceOut(
  status: PaceStatus["status"],
  end: Day | null,
  expected: number | null = null,
  actual: number | null = null,
  gap: number | null = null,
  band: number | null = null,
): PaceStatus {
  return { status, expected, actual, gap, band, finish_date: end ? iso(end) : null };
}

function paceBand(raw: unknown): [string, number | null] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new RuleError("invalid_band");
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !BAND_KINDS.includes(r.kind))
    throw new RuleError("invalid_band");
  if (r.kind !== "cents") return [r.kind, null];
  const cents = assertInt(r.cents, "invalid_band");
  if (cents <= 0) throw new RuleError("invalid_band");
  return ["cents", cents];
}

const present = (v: unknown) => v !== null && v !== undefined;
const bigMin = (a: bigint, b: bigint) => (a < b ? a : b);

/** Port of goals.pace_status: expected by now on the goal's own plan, then the band. */
export function paceStatus(goal: unknown, asOf: unknown, band: unknown): PaceStatus {
  if (
    typeof goal !== "object" ||
    goal === null ||
    Array.isArray(goal) ||
    !KINDS.includes((goal as { kind: string }).kind)
  )
    throw new RuleError("invalid_goal");
  const g = goal as Record<string, unknown>;
  const kind = g.kind as string;
  const today = parseDate(asOf);
  const start = parseDate(g.start_date);
  let end: Day | null = present(g.end_date) ? parseDate(g.end_date) : null;
  if (end !== null && daysUntil(start, end) < 0) throw new RuleError("invalid_goal");
  const [bandKind, bandCents] = paceBand(band);
  const paused = present(g.paused) ? g.paused : false;
  if (typeof paused !== "boolean") throw new RuleError("invalid_goal");
  const current = assertInt(g.current);
  const restarted = present(g.restarted_at) ? parseDate(g.restarted_at) : null;
  let base = 0;
  if (restarted !== null) {
    if (daysUntil(start, restarted) < 0 || daysUntil(today, restarted) > 0)
      throw new RuleError("invalid_goal");
    base = assertInt(g.restart_base, "invalid_goal");
    if (base < 0) throw new RuleError("invalid_goal");
  }
  const perPeriod = present(g.per_period) ? assertInt(g.per_period, "invalid_amount") : null;
  if (perPeriod !== null && perPeriod < 0) throw new RuleError("invalid_amount");
  const elapsedPeriods = present(g.periods_elapsed)
    ? assertInt(g.periods_elapsed, "invalid_goal")
    : null;
  if (elapsedPeriods !== null && elapsedPeriods < 0) throw new RuleError("invalid_goal");
  let baseline = 0;
  if (kind === "spend_less") {
    baseline = assertInt(g.baseline_cents, "invalid_amount");
    if (baseline < 0) throw new RuleError("invalid_amount");
  }

  const target = present(g.target) ? assertInt(g.target) : null;
  if (target !== null && target <= 0) throw new RuleError("invalid_goal");
  if (kind === "habit" && end === null && target !== null) end = addDays(start, target - 1);
  if (paused) return paceOut("paused", end);
  if (target === null) return paceOut("ongoing", end);
  if (kind === "spend_less") {
    if (end === null) return paceOut("ongoing", end);
    if (daysUntil(end, today) > 0) return paceOut(current >= target ? "reached" : "overdue", end);
  } else {
    if (current >= target) return paceOut("reached", end);
    if (end !== null && daysUntil(end, today) > 0) return paceOut("overdue", end);
  }
  const begin = restarted ?? start;
  const passed = daysUntil(begin, today);
  if (passed < 0) return paceOut("start", end);
  if (kind !== "spend_less" && current <= 0 && passed === 0) return paceOut("start", end);

  let expected: number;
  let actual: number;
  let gap: bigint;
  let period: number;
  if (end !== null) {
    const total = daysUntil(begin, end) + 1;
    const e = Math.min(passed, total);
    const weeks = Math.max(1, Math.ceil(total / 7));
    if (kind === "spend_less") {
      const allowance = Math.max(0, baseline - target);
      expected = roundDiv(mul(allowance, e), total);
      actual = safeNumber(BigInt(baseline) - BigInt(current));
      gap = BigInt(expected) - BigInt(actual);
      period = roundDiv(target, weeks);
    } else {
      const left = Math.max(0, target - base);
      expected = safeNumber(BigInt(base) + BigInt(roundDiv(mul(left, e), total)));
      actual = current;
      gap = BigInt(current) - BigInt(expected);
      period = roundDiv(left, weeks);
    }
  } else if (perPeriod && elapsedPeriods !== null) {
    expected = safeNumber(bigMin(BigInt(target), BigInt(base) + mul(perPeriod, elapsedPeriods)));
    actual = current;
    gap = BigInt(current) - BigInt(expected);
    period = perPeriod;
  } else {
    return paceOut("ongoing", end);
  }
  if (perPeriod) period = perPeriod;
  if (kind === "habit") period = 1;
  let width: bigint;
  if (bandKind === "two_periods") width = BigInt(period) * 2n;
  else if (bandKind === "cents" && kind !== "habit" && bandCents !== null)
    width = BigInt(bandCents);
  else width = BigInt(period);
  width = bigMin(width, BigInt(target));
  if (width < 1n) width = 1n;
  const status: PaceStatus["status"] =
    gap <= -width ? "behind" : gap >= width && kind !== "habit" ? "ahead" : "on_track";
  return paceOut(status, end, expected, actual, safeNumber(gap), Number(width));
}
