import {
  type Category,
  counted,
  countedBetween,
  type Entry,
  type StackdDb,
} from "../../data/db.ts";
import { periodTotals } from "../../engine/bridge.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";
import { merchantKey } from "../search/dataSearch.ts";

/**
 * Watchlists (owner, December 5, 2026; Simplifi's idea, made ours): watch one category, merchant
 * or tag against a monthly limit, with no full budget needed. The list lives in `settings`
 * (synced and exported like other settings, never sent anywhere). A watch is read by the same
 * `budget.pace` rule and levels as a budget line, so its words and its alert agree with Budget.
 */
export const WATCH_SETTING = "watch.list";

export type WatchKind = "category" | "merchant" | "tag";

export interface Watch {
  id: string;
  kind: WatchKind;
  /** A category id, a merchant as entries show it, or a tag (no #). */
  value: string;
  /** What the person reads: the category's name, the merchant, or #tag. */
  label: string;
  limit_cents: number;
  created_at: string;
}

const KINDS: ReadonlySet<string> = new Set(["category", "merchant", "tag"]);

export function readWatches(value: unknown): Watch[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (w): w is Watch =>
      !!w &&
      typeof w === "object" &&
      typeof w.id === "string" &&
      KINDS.has(w.kind) &&
      typeof w.value === "string" &&
      w.value !== "" &&
      typeof w.label === "string" &&
      Number.isInteger(w.limit_cents) &&
      w.limit_cents > 0,
  );
}

export async function loadWatches(db: StackdDb): Promise<Watch[]> {
  return readWatches((await db.settings.get(WATCH_SETTING))?.value);
}

export async function saveWatches(db: StackdDb, list: Watch[]): Promise<void> {
  await db.settings.put({ key: WATCH_SETTING, value: list, updated_at: new Date().toISOString() });
}

/** Adds a watch, or changes the limit of the one already on the same thing. */
export async function upsertWatch(
  db: StackdDb,
  next: Omit<Watch, "id" | "created_at"> & { id?: string },
): Promise<Watch> {
  const list = await loadWatches(db);
  const same = list.find(
    (w) => w.id === next.id || (w.kind === next.kind && sameValue(w, next.kind, next.value)),
  );
  const watch: Watch = {
    id: same?.id ?? crypto.randomUUID(),
    created_at: same?.created_at ?? new Date().toISOString(),
    kind: next.kind,
    value: next.value,
    label: next.label,
    limit_cents: next.limit_cents,
  };
  await saveWatches(db, same ? list.map((w) => (w.id === same.id ? watch : w)) : [...list, watch]);
  return watch;
}

export async function removeWatch(db: StackdDb, id: string): Promise<void> {
  await saveWatches(
    db,
    (await loadWatches(db)).filter((w) => w.id !== id),
  );
}

function sameValue(w: Watch, kind: WatchKind, value: string): boolean {
  return kind === "category" ? w.value === value : w.value.toLowerCase() === value.toLowerCase();
}

/** Whether an entry counts toward a watch: its category, its merchant, or one of its tags. */
export function watchMatches(e: Entry, w: Watch): boolean {
  if (w.kind === "category") return e.category_id === w.value;
  if (w.kind === "merchant") return merchantKey(e).toLowerCase() === w.value.toLowerCase();
  const tag = w.value.toLowerCase();
  return (e.tags ?? []).some((t) => t.toLowerCase() === tag);
}

/**
 * What each watch has spent between two dates: the engine's period totals over the matching
 * counted entries (refunds net, transfers left out, exactly as every other total).
 */
export async function watchSpent(
  db: StackdDb,
  watches: Watch[],
  start: string,
  end: string,
  categories: Map<string, Category>,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!watches.length) return out;
  const entries = counted(await countedBetween(db, start, end));
  for (const w of watches) {
    const rows = entries.filter((e) => watchMatches(e, w)).map((e) => toRuleEntry(e, categories));
    out.set(w.id, rows.length ? (await periodTotals(start, end, rows)).out_cents : 0);
  }
  return out;
}

/** The line id a watch goes by in `budget.pace` and the alert tag (never a category id). */
export const watchLineId = (w: Watch): string => `watch:${w.id}`;
