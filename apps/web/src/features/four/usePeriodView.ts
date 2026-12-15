import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, ignoreClosed, type StackdDb } from "../../data/db.ts";
import { engine, type PaycheckRow, periodTotals } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import { newMoneyIn } from "../goals/useGoals.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";
import type { MonthView } from "../money/useMonthTotals.ts";
import type { Targets } from "./four.ts";
import { buildPeriodView, type Mismatch, type PeriodSlice, type PeriodView } from "./periodView.ts";

/**
 * Stores a view's check (invariant 147): `computed_results` `reconcile:<today>`, one entry per
 * span checked that day, so tests and audits can read it. Nothing is shown to the person; in
 * development a mismatch is also written to the console.
 */
async function storeReconcile(
  db: StackdDb,
  today: string,
  view: PeriodView,
  mismatches: Mismatch[],
): Promise<void> {
  const id = `reconcile:${today}`;
  const key = `${view.start}~${view.end}`;
  await db.transaction("rw", db.computed_results, async () => {
    const row = await db.computed_results.get(id);
    const spans = ((row?.payload as { spans?: Record<string, Mismatch[]> } | undefined)?.spans ??
      {}) as Record<string, Mismatch[]>;
    await db.computed_results.put({
      id,
      kind: "reconcile",
      as_of: today,
      rules_version: engine.rulesVersion ?? "unknown",
      payload: { spans: { ...spans, [key]: mismatches } },
      computed_at: new Date().toISOString(),
    });
  });
  if (mismatches.length > 0 && import.meta.env.DEV)
    console.warn("Qash: a total doesn't add up", key, mismatches);
}

/**
 * The one calculation for the dates a `MonthView` covers (invariant 147): the period's totals
 * grouped into parts, categories and entries, with each pay period's totals when the dates are a
 * month of pay periods, by the engine's `four.view` (one call per view). Checked on every
 * refresh by the same call; the check is stored, never shown.
 */
export function usePeriodView(
  month: MonthView,
  today: string,
  payRows: readonly PaycheckRow[] = [],
  periods: Array<{ start: string; end: string }> | null = null,
  targets?: Targets,
): PeriodView | null {
  const { db } = useDb();
  const lookups = useLookups();
  const totals = month.totals;
  // The entries the totals were added up from, never a newer list the totals lag behind.
  const entries = month.basis;
  const start = totals?.start ?? null;
  const end = totals?.end ?? null;
  // Stable keys, so a fresh array each render never re-runs anything (invariant 144).
  const payKey = payRows.map((r) => `${r.date}:${r.amount_cents}`).join(",");
  const periodKey = (periods ?? []).map((p) => `${p.start}~${p.end}`).join(",");
  const jarCents = useLiveQuery(async () => {
    if (!start || !end) return undefined;
    const jars = new Set(
      (await db.goals.toArray())
        .filter((g) => g.kind === "save" && g.status !== "archived")
        .map((g) => g.id),
    );
    const events = (
      await db.goal_events.filter((e) => e.type === "deposit" || e.type === "withdrawal").toArray()
    ).filter((e) => jars.has(e.goal_id));
    return newMoneyIn(events)
      .filter(
        (e) =>
          e.amount_cents !== null &&
          compareText(e.date, start) >= 0 &&
          compareText(e.date, end) <= 0,
      )
      .reduce((s, e) => s + (e.amount_cents ?? 0), 0);
  }, [db, start, end]);
  const [slices, setSlices] = useState<{ key: string; list: PeriodSlice[] } | null>(null);

  useEffect(() => {
    if (!periodKey || !entries || !lookups) return;
    let alive = true;
    const rows = counted(entries).map((e) => toRuleEntry(e, lookups.categories));
    const list = periodKey.split(",").map((p) => p.split("~") as [string, string]);
    void Promise.all(list.map(([a, b]) => periodTotals(a, b, rows)))
      .then((all) => {
        if (alive)
          setSlices({
            key: periodKey,
            list: all.map((t) => ({
              start: t.start,
              end: t.end,
              inCents: t.in_cents,
              outCents: t.out_cents,
            })),
          });
      })
      .catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [periodKey, entries, lookups]);

  const view = useMemo(() => {
    if (!totals || !entries || !lookups || jarCents === undefined) return null;
    if (periodKey && slices?.key !== periodKey) return null;
    const pay = payKey
      ? payKey.split(",").map((s) => {
          const [date, cents] = s.split(":");
          return { date: date ?? "", amount_cents: Number(cents) };
        })
      : [];
    try {
      return buildPeriodView({
        totals,
        entries: counted(entries),
        categories: lookups.categories,
        accounts: lookups.accounts,
        payRows: pay,
        jarCents,
        periods: periodKey ? (slices?.list ?? null) : null,
        targets,
      });
    } catch {
      // A view the engine can't work out (amounts past its limit) is left off, never thrown.
      return null;
    }
  }, [totals, entries, lookups, jarCents, payKey, periodKey, slices, targets]);

  useEffect(() => {
    if (!view) return;
    void storeReconcile(db, today, view, view.mismatches).catch(ignoreClosed);
  }, [db, today, view]);

  return view;
}
