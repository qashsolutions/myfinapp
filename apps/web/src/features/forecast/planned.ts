import type { StackdDb } from "../../data/db.ts";
import type { UpcomingItem } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";

/**
 * Planned spending (owner, December 5, 2026; Simplifi's idea, made ours): a purchase the person
 * knows is coming this month or next, set aside ahead. Each joins the forecast as a one-off bill
 * on its day, so Safe to spend, the balance line and the shortfall all count it before it
 * happens. Kept in `settings` `forecast.planned` (synced and exported, never sent); a plan whose
 * day has passed leaves the forecast, since the real spending is then in the entries.
 */
export const PLANNED_SETTING = "forecast.planned";

export interface PlannedPurchase {
  id: string;
  label: string;
  cents: number;
  /** The day it's expected, YYYY-MM-DD. */
  date: string;
}

export function readPlanned(value: unknown): PlannedPurchase[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (p): p is PlannedPurchase =>
        !!p &&
        typeof p === "object" &&
        typeof p.id === "string" &&
        typeof p.label === "string" &&
        Number.isInteger(p.cents) &&
        p.cents > 0 &&
        typeof p.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(p.date),
    )
    .sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id));
}

export async function savePlanned(db: StackdDb, list: PlannedPurchase[]): Promise<void> {
  await db.settings.put({
    key: PLANNED_SETTING,
    value: list,
    updated_at: new Date().toISOString(),
  });
}

/** The plans from today through `end`, as upcoming bills the projection counts. */
export function plannedItems(list: PlannedPurchase[], today: string, end: string): UpcomingItem[] {
  return list
    .filter((p) => compareText(p.date, today) >= 0 && compareText(p.date, end) <= 0)
    .map((p) => ({
      date: p.date,
      series_id: `planned:${p.id}`,
      payee: p.label,
      kind: "bill" as const,
      amount_cents: p.cents,
      matched: false,
      entry_id: null,
    }));
}
