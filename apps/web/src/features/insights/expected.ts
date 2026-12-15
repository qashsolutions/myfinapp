import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import type { StackdDb } from "../../data/db.ts";
import { saveSetting } from "../bills/debtPlan.ts";

/**
 * "It's expected" (owner, December 15, 2026): the person says a category running above usual is
 * known ("Law school, my daughter"), with an optional note. Kept in `settings` `watch.expected`
 * (synced, in backups and the export) as {category id: {note, at}}; `at` is the day it was
 * marked. A category here leaves every "above usual" reader (`useMoreThanUsual().flagged`) until
 * the person undoes it.
 */
export const EXPECTED_KEY = "watch.expected";
export const NOTE_MAX = 60;

interface ExpectedNote {
  note: string;
  at: string;
}
export type ExpectedMap = Record<string, ExpectedNote>;

/** A stored value made whole: anything out of shape is left out. */
function readExpected(raw: unknown): ExpectedMap {
  const out: ExpectedMap = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const row = v as Partial<ExpectedNote> | null;
    if (row && typeof row === "object" && typeof row.at === "string")
      out[id] = {
        note: typeof row.note === "string" ? row.note.slice(0, NOTE_MAX) : "",
        at: row.at,
      };
  }
  return out;
}

/** The person's expected categories, live; undefined while reading. */
export function useExpected(): ExpectedMap | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => readExpected((await db.settings.get(EXPECTED_KEY))?.value), [db]);
}

/** Mark one category expected, with its note (trimmed, at most `NOTE_MAX` characters). */
export async function markExpected(
  db: StackdDb,
  categoryId: string,
  note: string,
  today: string,
): Promise<void> {
  const now = readExpected((await db.settings.get(EXPECTED_KEY))?.value);
  now[categoryId] = { note: note.trim().slice(0, NOTE_MAX), at: today };
  await saveSetting(db, EXPECTED_KEY, now);
}

/** Undo: the category is read against usual again. */
export async function undoExpected(db: StackdDb, categoryId: string): Promise<void> {
  const now = readExpected((await db.settings.get(EXPECTED_KEY))?.value);
  delete now[categoryId];
  await saveSetting(db, EXPECTED_KEY, now);
}
