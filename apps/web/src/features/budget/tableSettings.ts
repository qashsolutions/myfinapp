/**
 * Budget as a table (owner, December 8, 2026; modelled on YNAB's plan screen): a zero-based
 * month's lines grouped by bucket, in the person's own order, sorted by a column for a look,
 * with the columns they pick. Kept in `settings` `budget.table` ({order, columns, collapsed}),
 * synced with the backup like other settings. Sorting and filters are never saved.
 */
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { normalizeCards } from "../../app/layout/cardLayout.ts";
import { useDb } from "../../data/DbProvider.tsx";
import type { StackdDb } from "../../data/db.ts";

export const BUDGET_TABLE_SETTING = "budget.table";

export type ColumnId = "planned" | "spent" | "left" | "last";
export const COLUMNS: ReadonlyArray<readonly [ColumnId, string]> = [
  ["planned", "Planned"],
  ["spent", "Spent"],
  ["left", "Left"],
  ["last", "Last month"],
];
export const DEFAULT_COLUMNS: ColumnId[] = ["planned", "spent", "left"];
/** At most this many columns below 900px: a phone has room for three numbers. */
export const PHONE_COLUMNS_MAX = 3;

export type GroupId = "need" | "want" | "save" | "other";
export const GROUPS: ReadonlyArray<readonly [GroupId, string]> = [
  ["need", "Needs"],
  ["want", "Wants"],
  ["save", "Save"],
  ["other", "Other"],
];

export interface BudgetTableSettings {
  /** Category ids, the person's priority, first is most important. */
  order: string[];
  columns: ColumnId[];
  collapsed: GroupId[];
}

const COLUMN_IDS = new Set<string>(COLUMNS.map(([id]) => id));
const GROUP_IDS = new Set<string>(GROUPS.map(([id]) => id));

/**
 * A saved value made whole, whatever it holds: unknown or repeated ids dropped, wrong types
 * ignored, categories added since placed where they sit by default (`normalizeCards`).
 */
export function normalizeTable(raw: unknown, defaultOrder: readonly string[]): BudgetTableSettings {
  const value =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { order?: unknown; columns?: unknown; collapsed?: unknown })
      : {};
  const order = normalizeCards({ order: value.order, hidden: [] }, defaultOrder).order;
  const pick = <T extends string>(list: unknown, known: Set<string>): T[] | null =>
    Array.isArray(list)
      ? (list.filter(
          (id, i, all) => typeof id === "string" && known.has(id) && all.indexOf(id) === i,
        ) as T[])
      : null;
  const columns = pick<ColumnId>(value.columns, COLUMN_IDS);
  // Always in the table's own column order, whatever order they were saved in.
  const ordered = (columns ?? DEFAULT_COLUMNS).slice();
  ordered.sort(
    (a, b) => COLUMNS.findIndex(([id]) => id === a) - COLUMNS.findIndex(([id]) => id === b),
  );
  return {
    order,
    columns: ordered,
    collapsed: pick<GroupId>(value.collapsed, GROUP_IDS) ?? [],
  };
}

/** Move one id within its group: the group's ids keep their places in the whole order. */
export function moveWithin(
  order: readonly string[],
  groupIds: readonly string[],
  from: number,
  to: number,
): string[] {
  if (from === to || from < 0 || to < 0 || from >= groupIds.length || to >= groupIds.length)
    return [...order];
  const seq = [...groupIds];
  const [id] = seq.splice(from, 1);
  if (id === undefined) return [...order];
  seq.splice(to, 0, id);
  const members = new Set(groupIds);
  let k = 0;
  return order.map((x) => (members.has(x) ? (seq[k++] ?? x) : x));
}

/** A sum of whole cents, or null past what the engine can count exactly (2^53 − 1). */
export function safeSum(values: readonly number[]): number | null {
  let total = 0;
  for (const v of values) {
    total += v;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

/**
 * The person's table settings, live. Writes show at once and quick taps build on each other,
 * never on a saved copy still on its way back (as Customize does).
 */
export function useBudgetTable(defaultOrder: readonly string[]): {
  settings: BudgetTableSettings;
  ready: boolean;
  save: (next: BudgetTableSettings) => void;
  latest: () => BudgetTableSettings;
} {
  const { db } = useDb();
  const row = useLiveQuery(async () => (await db.settings.get(BUDGET_TABLE_SETTING)) ?? null, [db]);
  const saved = normalizeTable(row?.value, defaultOrder);
  const [local, setLocal] = useState<BudgetTableSettings | null>(null);
  const pending = useRef(0);
  const current = useRef<BudgetTableSettings>(saved);
  current.current = local ?? saved;
  // A value from elsewhere (a sync) shows once nothing of ours is on its way.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the saved row only
  useEffect(() => {
    if (pending.current === 0) setLocal(null);
  }, [row]);
  return {
    settings: local ?? saved,
    ready: row !== undefined,
    latest: () => current.current,
    save: (next) => {
      current.current = next;
      setLocal(next);
      pending.current += 1;
      void saveBudgetTable(db, next).finally(() => {
        pending.current -= 1;
      });
    },
  };
}

export async function saveBudgetTable(db: StackdDb, next: BudgetTableSettings): Promise<void> {
  await db.settings.put({
    key: BUDGET_TABLE_SETTING,
    value: { order: next.order, columns: next.columns, collapsed: next.collapsed },
    updated_at: new Date().toISOString(),
  });
}
