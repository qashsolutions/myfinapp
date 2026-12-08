import { type Entry, newId, type StackdDb } from "../../data/db.ts";

/**
 * Filters on Transactions, and saved views (December 7, 2026, after Monarch's saved filters):
 * a category, an account and money in or out, and the same filter saved under a name to reopen
 * in one tap. Views live in `settings` (synced, exported), never on the server.
 */
export const VIEWS_KEY = "transactions.views";
export const VIEW_NAME_MAX = 24;

export interface Filter {
  category_id: string | null;
  account_id: string | null;
  direction: "in" | "out" | null;
}

export interface SavedView extends Filter {
  id: string;
  name: string;
  created_at: string;
}

export const NO_FILTER: Filter = { category_id: null, account_id: null, direction: null };

export function isFiltered(f: Filter): boolean {
  return f.category_id !== null || f.account_id !== null || f.direction !== null;
}

export function applyFilter(entries: Entry[], f: Filter): Entry[] {
  return entries.filter(
    (e) =>
      (f.category_id === null || e.category_id === f.category_id) &&
      (f.account_id === null || e.account_id === f.account_id) &&
      (f.direction === null || e.direction === f.direction),
  );
}

export function readViews(raw: unknown): SavedView[] {
  if (!Array.isArray(raw)) return [];
  const idOrNull = (x: unknown) => x === null || typeof x === "string";
  return raw.filter(
    (v): v is SavedView =>
      !!v &&
      typeof v === "object" &&
      typeof v.id === "string" &&
      typeof v.name === "string" &&
      idOrNull(v.category_id) &&
      idOrNull(v.account_id) &&
      (v.direction === null || v.direction === "in" || v.direction === "out"),
  );
}

export async function saveView(db: StackdDb, name: string, f: Filter): Promise<SavedView> {
  const views = readViews((await db.settings.get(VIEWS_KEY))?.value);
  const view: SavedView = { ...f, id: newId(), name, created_at: new Date().toISOString() };
  await db.settings.put({
    key: VIEWS_KEY,
    value: [...views, view],
    updated_at: new Date().toISOString(),
  });
  return view;
}

export async function removeView(db: StackdDb, id: string): Promise<void> {
  const views = readViews((await db.settings.get(VIEWS_KEY))?.value);
  await db.settings.put({
    key: VIEWS_KEY,
    value: views.filter((v) => v.id !== id),
    updated_at: new Date().toISOString(),
  });
}
