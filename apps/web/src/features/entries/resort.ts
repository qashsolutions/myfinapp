import keywords from "@stackd/rules/keywords";
import { bankText, type StackdDb } from "../../data/db.ts";

/**
 * Sorting what's still unsorted when the keyword table grows (owner, November 29, 2026): rows
 * that arrived before a merchant joined the table stayed unsorted for good. Once per table on
 * this device, imported and linked rows with no category, not a transfer and not a split part, go through the
 * same categoriser as an import (the person's rules first, then the table). A category the
 * person chose is never changed, and a row they clear again stays cleared until the next table.
 */
export const RESORTED_WITH = "categories.resorted_with";

/** FNV-1a over the table as built, so any edit to keywords.yaml is a new table. */
function stamp(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const KEYWORDS_STAMP = stamp(JSON.stringify(keywords));

/** The ids it sorted. */
export async function resortUnsorted(db: StackdDb): Promise<string[]> {
  if ((await db.settings.get(RESORTED_WITH))?.value === KEYWORDS_STAMP) return [];
  const rows = await db.entries
    .filter(
      (e) =>
        // Rows from a statement or a bank link; an entry typed by hand is the person's own.
        (e.source === "import" || e.source === "linked") &&
        !e.category_id &&
        !e.is_transfer &&
        !e.transfer_hint &&
        !e.split_parent_id,
    )
    .toArray();
  const found = new Map<string, string>();
  if (rows.length > 0) {
    const { loadCategorizer } = await import("../imports/importFlow.ts");
    const categorize = await loadCategorizer(db);
    for (const e of rows) {
      const cat = await categorize(e.raw_description || bankText(e), e.direction);
      if (cat.category_id && !cat.is_transfer_hint) found.set(e.id, cat.category_id);
    }
  }
  const now = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    for (const [id, category_id] of found) {
      // Sorted since this read (by the person or a sync): theirs stands.
      const current = await db.entries.get(id);
      if (current && !current.category_id)
        await db.entries.update(id, { category_id, updated_at: now });
    }
    await db.settings.put({ key: RESORTED_WITH, value: KEYWORDS_STAMP, updated_at: now });
  });
  return [...found.keys()];
}
