import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed, type StackdDb } from "../../data/db.ts";
import { addMonths, monthBounds, type PayoffOrder, whatIfDebt } from "../../engine/bridge.ts";
import { useBudget } from "../budget/useBudget.ts";
import { useLookups } from "../entries/useEntries.ts";
import { useMoreThanUsual } from "../insights/useInsights.ts";
import { mostOver } from "../monthreview/monthReview.ts";
import { firstDebt } from "./debtAdvice.ts";
import {
  debtInputs,
  EXTRA_SETTING,
  ORDER_SETTING,
  type PlanDebt,
  usePlanDebts,
} from "./debtPlan.ts";

/**
 * Put it on a debt (owner decision, November 30, 2026): money already spent over the person's
 * own plan (Budget's most-over line or bucket) or over their own usual (vs_usual), last whole
 * month, the bigger of the two, at least `MOVE_MIN_CENTS`, put each month on the debt first in
 * their order; whatif.debt says what it buys. Nothing is suggested to cut beyond that, and
 * nothing changes until the person tries it. Not now hides it for that month.
 */
export const MOVE_MIN_CENTS = 2500;
export const NOT_NOW_KEY = (month: string) => `debt_move.not_now.${month}`;

export interface DebtMove {
  source: "plan" | "usual";
  /** The category's name, or "Needs" / "Wants" for a 50/30/20 bucket. */
  category: string;
  /** What's Spend less in What if opens on. */
  category_id: string | null;
  amount_cents: number;
  label: string;
  months_sooner: number;
  interest_saved_cents: number;
  /** The month it's about, YYYY-MM. */
  month: string;
}

export async function pickDebtMove(input: {
  over: { name: string; category_id: string | null; over_cents: number } | null;
  usual: { name: string; category_id: string; increase_cents: number } | null;
  debts: PlanDebt[];
  extraCents: number;
  order: PayoffOrder;
  asOf: string;
  month: string;
}): Promise<DebtMove | null> {
  const options: Array<
    Omit<DebtMove, "label" | "months_sooner" | "interest_saved_cents" | "month">
  > = [];
  if (input.over && input.over.over_cents >= MOVE_MIN_CENTS)
    options.push({
      source: "plan",
      category: input.over.name,
      category_id: input.over.category_id,
      amount_cents: input.over.over_cents,
    });
  if (input.usual && input.usual.increase_cents >= MOVE_MIN_CENTS)
    options.push({
      source: "usual",
      category: input.usual.name,
      category_id: input.usual.category_id,
      amount_cents: input.usual.increase_cents,
    });
  // The bigger amount; the plan first on a tie.
  const pick = options.sort((a, b) => b.amount_cents - a.amount_cents)[0];
  const first = firstDebt(input.debts, input.order);
  if (!pick || !first) return null;
  const effect = await whatIfDebt(
    debtInputs(input.debts),
    input.extraCents,
    pick.amount_cents,
    input.asOf,
    input.order,
  );
  if (effect.status !== "sooner" || !effect.months_sooner) return null;
  return {
    ...pick,
    label: first.label,
    months_sooner: effect.months_sooner,
    interest_saved_cents: effect.interest_saved_cents ?? 0,
    month: input.month,
  };
}

async function readSetting<T>(db: StackdDb, key: string): Promise<T | undefined> {
  return (await db.settings.get(key))?.value as T | undefined;
}

/** The move for last whole month, or null; undefined while loading. */
export function useDebtMove(today: string): DebtMove | null | undefined {
  const { db } = useDb();
  const lookups = useLookups();
  const plan = usePlanDebts();
  const [last, setLast] = useState<{ end: string; month: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await monthBounds(await addMonths((await monthBounds(today)).start, -1));
      if (alive) setLast({ end: b.end, month: b.start.slice(0, 7) });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [today]);
  const budget = useBudget(last?.end ?? today, false);
  const usual = useMoreThanUsual(last?.end ?? today);
  const settings = useLiveQuery(
    async () =>
      last
        ? {
            extra: (await readSetting<number>(db, EXTRA_SETTING)) ?? 0,
            order: (await readSetting<PayoffOrder>(db, ORDER_SETTING)) ?? "avalanche",
            notNow: Boolean(await readSetting<boolean>(db, NOT_NOW_KEY(last.month))),
          }
        : undefined,
    [db, last],
  );
  const [move, setMove] = useState<DebtMove | null | undefined>(undefined);
  useEffect(() => {
    if (!last || !plan || !settings || !lookups || budget.budget === undefined || usual === null)
      return;
    if (settings.notNow || plan.debts.every((d) => d.balance_cents <= 0)) {
      setMove(null);
      return;
    }
    let alive = true;
    const name = (id: string) => lookups.categories.get(id)?.name ?? "A category";
    const over = mostOver(budget.summary);
    const top = [...(usual?.flagged ?? [])].sort((a, b) => b.increase_cents - a.increase_cents)[0];
    void pickDebtMove({
      over: over
        ? {
            name: over.category_id
              ? name(over.category_id)
              : over.bucket === "need"
                ? "Needs"
                : "Wants",
            category_id: over.whatif_category,
            over_cents: over.over_cents,
          }
        : null,
      usual: top
        ? {
            name: name(top.category_id),
            category_id: top.category_id,
            increase_cents: top.increase_cents,
          }
        : null,
      debts: plan.debts,
      extraCents: settings.extra,
      order: settings.order,
      asOf: today,
      month: last.month,
    })
      .then((m) => {
        if (alive) setMove(m);
      })
      .catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [last, plan, settings, lookups, budget.budget, budget.summary, usual, today]);
  return move;
}

/** What if, opened on the debts lever with the amount filled in. */
export function moveLink(m: DebtMove): string {
  return `/what-if?${new URLSearchParams({ lever: "debts", amount: String(m.amount_cents) }).toString()}`;
}
