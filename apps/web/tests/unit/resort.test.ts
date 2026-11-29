import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import {
  KEYWORDS_STAMP,
  RESORTED_WITH,
  resortUnsorted,
} from "../../src/features/entries/resort.ts";

/**
 * Sorting what's still unsorted when the keyword table grows (owner, November 29, 2026): rows
 * that arrived before a merchant was added stayed unsorted for good. Once per table, on this
 * device: the person's rules, then the table; never a row they sorted, never a transfer.
 */
function row(id: string, description: string, over: Partial<Entry> = {}): Entry {
  return {
    id,
    date: "2026-11-10",
    amount_cents: 1250,
    direction: "out",
    merchant: description,
    clean_description: description,
    raw_description: description,
    category_id: null,
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-11-10T00:00:00Z",
    updated_at: "2026-11-10T00:00:00Z",
    ...over,
  };
}

it("sorts unsorted imported and linked rows once per table; never the person's own", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    row("lidl", "LIDL #0217"),
    row("mine", "WEGMANS #93", { category_id: "cat-fun" }),
    row("unknown", "MAMA LIN NOODLES"),
    row("moved", "WEGMANS #93", { is_transfer: true }),
    row("typed", "LIDL #0217", { source: "manual" }),
  ]);
  expect(await resortUnsorted(db)).toEqual(["lidl"]);
  expect((await db.entries.get("lidl"))?.category_id).toBe("cat-groceries");
  expect((await db.entries.get("mine"))?.category_id).toBe("cat-fun");
  expect((await db.entries.get("unknown"))?.category_id).toBeNull();
  expect((await db.entries.get("moved"))?.category_id).toBeNull();
  expect((await db.entries.get("typed"))?.category_id).toBeNull(); // typed by hand: theirs
  expect((await db.settings.get(RESORTED_WITH))?.value).toBe(KEYWORDS_STAMP);
  // Once per table: a row the person clears again stays cleared.
  await db.entries.update("lidl", { category_id: null });
  expect(await resortUnsorted(db)).toEqual([]);
  // A new table sorts again.
  await db.settings.put({ key: RESORTED_WITH, value: "older", updated_at: "x" });
  expect(await resortUnsorted(db)).toEqual(["lidl"]);
});
