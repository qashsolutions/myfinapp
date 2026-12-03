/**
 * Port of stackd_rules/whatif.py: one lever moved, the same plan run twice (October 28, 2026).
 * An illustration from the person's own numbers, never advice.
 */

import {
  accrue,
  avalancheOrder,
  monthLabel,
  MAX_MONTHS as PAYOFF_MAX_MONTHS,
  type PayoffPlan,
  payoffPlan,
  snowballOrder,
} from "./bills.ts";
import { addMonths, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { assertInt, MAX_SAFE, mul, roundDiv } from "./money.ts";

const MAX_MONTHS = 1200;

export interface WhatIfSide {
  months: number | null;
  debt_free_month: string | null;
  interest_cents: number | null;
}

export interface WhatIfDebt {
  before: WhatIfSide;
  after: WhatIfSide;
  months_sooner: number | null;
  interest_saved_cents: number | null;
  status: "sooner" | "same" | "stalled";
}

function side(plan: PayoffPlan): WhatIfSide {
  return {
    months: plan.months,
    debt_free_month: plan.debt_free_month,
    interest_cents: plan.total_interest_cents,
  };
}

/** bills.payoff_plan with today's extra, then with `addCents` more each month. */
export function debt(
  debts: unknown,
  extraCents: unknown,
  addCents: unknown,
  asOf: unknown,
  order: unknown = null,
): WhatIfDebt {
  const add = assertInt(addCents, "invalid_amount");
  if (add < 0) throw new RuleError("invalid_amount");
  const before = payoffPlan(debts, extraCents, asOf, order);
  const after = payoffPlan(debts, assertInt(extraCents, "invalid_amount") + add, asOf, order);
  const both = !before.stalled && !after.stalled;
  let status: WhatIfDebt["status"] = "same";
  if (after.stalled) status = "stalled";
  else if (before.stalled || (after.months as number) < (before.months as number))
    status = "sooner";
  return {
    before: side(before),
    after: side(after),
    months_sooner: both ? (before.months as number) - (after.months as number) : null,
    interest_saved_cents: both
      ? (before.total_interest_cents as number) - (after.total_interest_cents as number)
      : null,
    status,
  };
}

export interface WhatIfLumpSum extends WhatIfDebt {
  applied: Array<{ id: string; cents: number }>;
  unused_cents: number;
}

/**
 * One payment of `lumpCents` today down the payoff plan's order, then the plan run with the new
 * balances (whatif.lump_sum, November 16, 2026). A debt the payment clears keeps its minimum in
 * the monthly budget, so what the person pays each month rolls on.
 */
export function lumpSum(
  debts: unknown,
  extraCents: unknown,
  lumpCents: unknown,
  asOf: unknown,
  order: unknown = null,
): WhatIfLumpSum {
  const lump = assertInt(lumpCents, "invalid_amount");
  if (lump < 0) throw new RuleError("invalid_amount");
  const kind = order === null || order === undefined ? "avalanche" : order;
  if (kind !== "avalanche" && kind !== "snowball") throw new RuleError("invalid_order");
  const ordered = kind === "avalanche" ? avalancheOrder(debts).order : snowballOrder(debts);
  let left = lump;
  const applied: Array<{ id: string; cents: number }> = [];
  const newBalance = new Map<string, number>();
  for (const d of ordered) {
    const pay = Math.min(d.balance_cents, left);
    newBalance.set(d.id, d.balance_cents - pay);
    left -= pay;
    if (pay > 0) applied.push({ id: d.id, cents: pay });
  }
  const reduced = (debts as Array<Record<string, unknown>>).map((d) => ({
    ...d,
    balance_cents: newBalance.get(d.id as string),
  }));
  const before = payoffPlan(debts, extraCents, asOf, order);
  const after = payoffPlan(reduced, extraCents, asOf, order);
  const both = !before.stalled && !after.stalled;
  let status: WhatIfDebt["status"] = "same";
  if (after.stalled) status = "stalled";
  else if (before.stalled || (after.months as number) < (before.months as number))
    status = "sooner";
  return {
    applied,
    unused_cents: left,
    before: side(before),
    after: side(after),
    months_sooner: both ? (before.months as number) - (after.months as number) : null,
    interest_saved_cents: both
      ? (before.total_interest_cents as number) - (after.total_interest_cents as number)
      : null,
    status,
  };
}

export interface WhatIfGoal {
  months_now: number | null;
  months_new: number | null;
  finish_now: string | null;
  finish_new: string | null;
  months_sooner: number | null;
  status: "sooner" | "same" | "never";
}

function monthsTo(remaining: bigint, perMonth: bigint): number | null {
  if (remaining === 0n) return 0;
  if (perMonth === 0n) return null;
  const months = (remaining + perMonth - 1n) / perMonth; // ceiling
  return months <= BigInt(MAX_MONTHS) ? Number(months) : null;
}

function finish(asOf: string, months: number | null): string | null {
  if (months === null) return null;
  const day = addMonths({ ...parseDate(asOf), d: 1 }, months);
  return `${String(day.y).padStart(4, "0")}-${String(day.m).padStart(2, "0")}`;
}

/** Months to fill a jar at today's pace and with `addCents` more a month. */
export function goal(
  remainingCents: unknown,
  perMonthCents: unknown,
  addCents: unknown,
  asOf: unknown,
): WhatIfGoal {
  parseDate(asOf);
  const remaining = assertInt(remainingCents, "invalid_amount");
  const perMonth = assertInt(perMonthCents, "invalid_amount");
  const add = assertInt(addCents, "invalid_amount");
  if (remaining < 0 || perMonth < 0 || add < 0) throw new RuleError("invalid_amount");
  const now = monthsTo(BigInt(remaining), BigInt(perMonth));
  const next = monthsTo(BigInt(remaining), BigInt(perMonth) + BigInt(add));
  let status: WhatIfGoal["status"] = "same";
  if (next === null) status = "never";
  else if (now === null || next < now) status = "sooner";
  return {
    months_now: now,
    months_new: next,
    finish_now: finish(asOf as string, now),
    finish_new: finish(asOf as string, next),
    months_sooner: now !== null && next !== null ? now - next : null,
    status,
  };
}

// A plan of your own (whatif.plan; owner, December 2, 2026): the website's Build your own puts
// several changes together and this runs them, month by month.
const FREED = ["spend_less", "raise", "cancel"];
const KINDS = [...FREED, "debt_extra", "save_more", "lump"];

interface Change {
  kind: string;
  amount_cents: number;
  from_savings: boolean;
}

export interface PlanPoint {
  month: number;
  debt_cents: number | null;
  savings_cents: number;
}

export interface PlanSide {
  stalled: boolean;
  months_to_debt_free: number | null;
  debt_free_month: string | null;
  interest_cents: number | null;
  savings_cents: number;
  points: PlanPoint[];
}

export interface WhatIfPlan {
  before: PlanSide;
  after: PlanSide;
  months_sooner: number | null;
  interest_saved_cents: number | null;
  savings_more_cents: number;
  status: "no_debt" | "stalled" | "sooner" | "same";
}

function change(raw: unknown): Change {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new RuleError("invalid_change");
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !KINDS.includes(r.kind)) throw new RuleError("invalid_change");
  const amount = assertInt(r.amount_cents, "invalid_amount");
  if (amount < 0) throw new RuleError("invalid_amount");
  const fromSavings = r.from_savings ?? false;
  if (typeof fromSavings !== "boolean") throw new RuleError("invalid_change");
  return { kind: r.kind, amount_cents: amount, from_savings: fromSavings };
}

function fits(value: bigint): number {
  if (value > BigInt(MAX_SAFE)) throw new RuleError("too_large");
  return Number(value);
}

type Row = { id: string; balance_cents: number; apr_bps: number; min_payment_cents: number };

function total(balances: Map<string, number>): bigint {
  let sum = 0n;
  for (const v of balances.values()) sum += BigInt(v);
  return sum;
}

function run(
  order: Row[],
  extra: number,
  startSavings: number,
  save: number,
  rate: number,
  months: number,
  changes: Change[],
  toSavings: boolean,
  asOf: string,
): PlanSide {
  const sumOf = (kinds: string[]) =>
    changes.filter((c) => kinds.includes(c.kind)).reduce((a, c) => a + BigInt(c.amount_cents), 0n);
  const freed = sumOf(FREED);
  const debtExtra = sumOf(["debt_extra"]);
  const saveMore = sumOf(["save_more"]);
  let savings = startSavings;
  const balances = new Map(order.map((d) => [d.id, d.balance_cents]));
  // One-time payments first, in the order given, down the payoff order.
  for (const c of changes) {
    if (c.kind !== "lump") continue;
    let left = c.amount_cents;
    if (c.from_savings) {
      if (left > savings) throw new RuleError("not_enough_savings");
      savings -= left;
    }
    for (const d of order) {
      const pay = Math.min(balances.get(d.id) as number, left);
      balances.set(d.id, (balances.get(d.id) as number) - pay);
      left -= pay;
    }
    savings = fits(BigInt(savings) + BigInt(left)); // past what is owed, it stays saved
  }
  const minimums = order.reduce((a, d) => a + BigInt(d.min_payment_cents), 0n);
  const budget = fits(minimums + BigInt(extra) + debtExtra + (toSavings ? 0n : freed));
  const monthlyIn = fits(BigInt(save) + saveMore + (toSavings ? freed : 0n));
  const paid = new Map<string, number>();
  for (const d of order) if (balances.get(d.id) === 0) paid.set(d.id, 0);
  let interest = 0;
  let stalled = false;
  let doneAt: number | null = paid.size === order.length ? 0 : null;
  const points: PlanPoint[] = [
    { month: 0, debt_cents: Number(total(balances)), savings_cents: savings },
  ];
  let month = 0;
  while (month < months || (doneAt === null && !stalled)) {
    month += 1;
    let rolled = 0;
    if (doneAt !== null) {
      rolled = budget; // every debt paid: the whole budget keeps going, into savings
    } else if (!stalled) {
      if (month > PAYOFF_MAX_MONTHS) {
        stalled = true;
      } else {
        let remaining = budget;
        for (const d of order) {
          if (paid.has(d.id)) continue;
          const accrued = accrue(balances.get(d.id) as number, d.apr_bps);
          if (accrued === null) {
            stalled = true;
            break;
          }
          interest += accrued;
          balances.set(d.id, (balances.get(d.id) as number) + accrued);
          const pay = Math.min(d.min_payment_cents, balances.get(d.id) as number, remaining);
          balances.set(d.id, (balances.get(d.id) as number) - pay);
          remaining -= pay;
        }
        if (!stalled) {
          for (const d of order) {
            if (paid.has(d.id) || remaining <= 0) continue;
            const pay = Math.min(balances.get(d.id) as number, remaining);
            balances.set(d.id, (balances.get(d.id) as number) - pay);
            remaining -= pay;
          }
          for (const d of order) {
            if (!paid.has(d.id) && balances.get(d.id) === 0) paid.set(d.id, month);
          }
          if (paid.size === order.length) {
            doneAt = month;
            rolled = remaining; // what the budget didn't need this month
          } else if (total(balances) > BigInt(MAX_SAFE)) {
            stalled = true;
          }
        }
      }
    }
    if (month > months) continue; // past the picture: only the debts run on, to find their end
    const growth = roundDiv(mul(savings, rate), 120000);
    savings = fits(BigInt(savings) + BigInt(growth) + BigInt(monthlyIn) + BigInt(rolled));
    points.push({
      month,
      debt_cents: stalled ? null : Number(total(balances)),
      savings_cents: savings,
    });
  }
  const finished = !stalled && doneAt !== null && order.length > 0;
  return {
    stalled,
    months_to_debt_free: finished ? doneAt : null,
    debt_free_month: finished ? monthLabel(asOf, doneAt as number) : null,
    interest_cents: stalled ? null : interest,
    savings_cents: (points[points.length - 1] as PlanPoint).savings_cents,
    points,
  };
}

/** The person's own plan run twice: as things are, and with every change. Never advice. */
export function plan(
  debts: unknown,
  extraCents: unknown,
  savingsCents: unknown,
  saveCents: unknown,
  returnBps: unknown,
  months: unknown,
  changes: unknown,
  asOf: unknown,
  order: unknown = null,
  freedTo: unknown = null,
): WhatIfPlan {
  const day = asOf as string;
  parseDate(day);
  const extra = assertInt(extraCents, "invalid_amount");
  const savings = assertInt(savingsCents, "invalid_amount");
  const save = assertInt(saveCents, "invalid_amount");
  if (extra < 0 || savings < 0 || save < 0) throw new RuleError("invalid_amount");
  const rate = assertInt(returnBps, "invalid_rate");
  if (rate < 0 || rate > 50000) throw new RuleError("invalid_rate");
  const span = assertInt(months, "invalid_months");
  if (span < 1 || span > PAYOFF_MAX_MONTHS) throw new RuleError("invalid_months");
  if (!Array.isArray(changes)) throw new RuleError("invalid_change");
  const moves = changes.map(change);
  const kind = order === null || order === undefined ? "avalanche" : order;
  if (kind !== "avalanche" && kind !== "snowball") throw new RuleError("invalid_order");
  const route = freedTo === null || freedTo === undefined ? "debts" : freedTo;
  if (route !== "debts" && route !== "savings") throw new RuleError("invalid_route");
  const rows: Row[] = kind === "avalanche" ? avalancheOrder(debts).order : snowballOrder(debts);
  const toSavings = route === "savings";
  const before = run(rows, extra, savings, save, rate, span, [], toSavings, day);
  const after = run(rows, extra, savings, save, rate, span, moves, toSavings, day);
  const b = before.months_to_debt_free;
  const a = after.months_to_debt_free;
  const both = b !== null && a !== null;
  let status: WhatIfPlan["status"] = "same";
  if (rows.length === 0) status = "no_debt";
  else if (after.stalled) status = "stalled";
  else if (before.stalled || (a as number) < (b as number)) status = "sooner";
  return {
    before,
    after,
    months_sooner: both ? (b as number) - (a as number) : null,
    interest_saved_cents: both
      ? (before.interest_cents as number) - (after.interest_cents as number)
      : null,
    savings_more_cents: after.savings_cents - before.savings_cents,
    status,
  };
}
