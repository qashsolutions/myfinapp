import type { StackdDb } from "../../data/db.ts";
import { roundDiv } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { ORDER_SETTING, type PlanDebt } from "./debtPlan.ts";

/**
 * Recommendations from the person's own debts (owner, November 30, 2026: "make required
 * recommendations ... pay them down faster"; never a guess): which one gets the extra first, by
 * the order they chose, and each debt whose payment barely covers, or doesn't cover, a month's
 * interest. A month's interest is the payoff plan's own accrual, balance × APR ÷ 120000.
 */
export type Advice =
  | { kind: "first"; label: string; order: "avalanche" | "snowball"; apr_bps: number }
  | { kind: "short"; label: string; pay_cents: number; interest_cents: number }
  | { kind: "barely"; label: string; pay_cents: number; interest_cents: number };

/** "Barely covers": the payment is under 1.25 × the month's interest (owner sign-off,
 * November 30, 2026). */
export const BARELY_TIMES_BPS = 12500;

export async function debtAdvice(db: StackdDb, debts: PlanDebt[]): Promise<Advice[]> {
  const live = debts.filter((d) => d.balance_cents > 0);
  const out: Advice[] = [];
  const order =
    ((await db.settings.get(ORDER_SETTING))?.value as "avalanche" | "snowball" | undefined) ??
    "avalanche";
  if (live.length >= 2) {
    const top = firstDebt(live, order) as PlanDebt;
    out.push({ kind: "first", label: top.label, order, apr_bps: top.apr_bps });
  }
  for (const d of live) {
    const interest = await roundDiv(d.balance_cents * d.apr_bps, 120000);
    if (interest <= 0 || d.min_payment_cents <= 0) continue;
    if (d.min_payment_cents <= interest)
      out.push({
        kind: "short",
        label: d.label,
        pay_cents: d.min_payment_cents,
        interest_cents: interest,
      });
    else if (d.min_payment_cents * 10000 < interest * BARELY_TIMES_BPS)
      out.push({
        kind: "barely",
        label: d.label,
        pay_cents: d.min_payment_cents,
        interest_cents: interest,
      });
  }
  return out;
}

/** The debt the person's order puts first (owing something): highest APR, else smallest. */
export function firstDebt(debts: PlanDebt[], order: "avalanche" | "snowball"): PlanDebt | null {
  const live = debts.filter((d) => d.balance_cents > 0);
  const sorted = [...live].sort((a, b) =>
    order === "snowball"
      ? a.balance_cents - b.balance_cents || compareText(a.label, b.label)
      : b.apr_bps - a.apr_bps || a.balance_cents - b.balance_cents || compareText(a.label, b.label),
  );
  return sorted[0] ?? null;
}
