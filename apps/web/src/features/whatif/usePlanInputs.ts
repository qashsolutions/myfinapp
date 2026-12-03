import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { addMonths, type DebtInput, type PayoffOrder, roundDiv } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { ORDER_SETTING, usePlanDebts } from "../bills/debtPlan.ts";
import { EXTRA_SETTING } from "../bills/PayoffPlan.tsx";
import { newMoneyIn } from "../goals/useGoals.ts";
import { useLaterPlan } from "../later/useLaterPlan.ts";
import { useNetWorth } from "../networth/useNetWorth.ts";
import { COUNTS_SETTING, countsByDefault } from "./SavingsOnDebt.tsx";

/** What Build your own starts from: the person's own numbers, read where they already live. */
export interface PlanInputs {
  debts: DebtInput[];
  extra: number;
  order: PayoffOrder;
  /** Savings counted for What if (Use savings on debt's switches). */
  savings: number;
  /** New money into jars over the last 3 months, a month's share (the jar pace's rule). */
  save: number;
  /** Later's middle rate (signed off October 25, 2026). */
  rateBps: number;
}

export function usePlanInputs(today: string): PlanInputs | undefined {
  const { db } = useDb();
  const plan = usePlanDebts();
  const worth = useNetWorth(today);
  const [later] = useLaterPlan();
  const settings = useLiveQuery(async () => {
    const [extra, order, counts] = await Promise.all([
      db.settings.get(EXTRA_SETTING),
      db.settings.get(ORDER_SETTING),
      db.settings.get(COUNTS_SETTING),
    ]);
    return {
      extra: (extra?.value as number | undefined) ?? 0,
      order: order?.value === "snowball" ? ("snowball" as const) : ("avalanche" as const),
      counts: (counts?.value as Record<string, boolean> | undefined) ?? {},
    };
  }, [db]);
  const events = useLiveQuery(() => db.goal_events.toArray(), [db]);
  const [save, setSave] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!events) return;
    let alive = true;
    void (async () => {
      const since = await addMonths(today, -3);
      const total = newMoneyIn(events)
        .filter((e) => compareText(e.date, since) > 0 && compareText(e.date, today) <= 0)
        .reduce((sum, e) => sum + (e.amount_cents ?? 0), 0);
      const perMonth = await roundDiv(total, 3);
      if (alive) setSave(perMonth);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [events, today]);

  if (!plan || !settings || save === undefined || later === undefined || worth.loading)
    return undefined;
  const savings = worth.rows
    .filter((r) => r.kind === "asset" && r.included && (r.valueCents ?? 0) > 0)
    .filter((r) => settings.counts[r.key] ?? countsByDefault(r))
    .reduce((n, r) => n + (r.valueCents ?? 0), 0);
  return {
    debts: plan.debts.map((d) => ({
      id: d.id,
      label: d.label,
      balance_cents: d.balance_cents,
      apr_bps: d.apr_bps,
      min_payment_cents: d.min_payment_cents,
    })),
    extra: settings.extra,
    order: settings.order,
    savings,
    save,
    rateBps: later.rates_bps[1],
  };
}
