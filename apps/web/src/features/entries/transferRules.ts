import type { Entry, StackdDb } from "../../data/db.ts";
import { bankText } from "../../data/db.ts";
import { merchantKeys } from "../../engine/bridge.ts";

/**
 * "Always a transfer" (owner decision, November 29, 2026): money the person moves to their own
 * account at a bank that isn't linked (savings elsewhere) has no other side to pair with, so it
 * counted as spending and a saver read "Over". Asked once (First look's Heads up), then
 * remembered: the merchant keys here (`fingerprint.merchant_key`, invariant 47) are transfers
 * on every past and future row. Synced like other settings.
 */
export const TRANSFER_SETTING = "transfer.always";

function keysOf(value: unknown): Set<string> {
  return new Set(Array.isArray(value) ? (value as string[]) : []);
}

export async function readTransferKeys(db: StackdDb): Promise<Set<string>> {
  return keysOf((await db.settings.get(TRANSFER_SETTING))?.value);
}

/** The person's entries whose bank text has this merchant key, money out. */
async function rowsFor(db: StackdDb, key: string): Promise<Entry[]> {
  const out = await db.entries.filter((e) => e.direction === "out").toArray();
  const keys = await merchantKeys(out.map(bankText));
  return out.filter((e) => keys.get(bankText(e)) === key);
}

/** Marks every row like this a transfer and remembers it for future ones; the ids it changed,
 * for Undo. */
export async function alwaysTransfer(db: StackdDb, key: string): Promise<string[]> {
  const rows = (await rowsFor(db, key)).filter((e) => !e.is_transfer);
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    const keys = keysOf((await db.settings.get(TRANSFER_SETTING))?.value);
    keys.add(key);
    await db.settings.put({ key: TRANSFER_SETTING, value: [...keys].sort(), updated_at: stamp });
    for (const e of rows)
      await db.entries.update(e.id, {
        is_transfer: true,
        transfer_pair_id: null,
        updated_at: stamp,
      });
  });
  return rows.map((e) => e.id);
}

/** Undo: forget the key and count those rows again. */
export async function undoAlwaysTransfer(db: StackdDb, key: string, ids: string[]): Promise<void> {
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    const keys = keysOf((await db.settings.get(TRANSFER_SETTING))?.value);
    keys.delete(key);
    await db.settings.put({ key: TRANSFER_SETTING, value: [...keys].sort(), updated_at: stamp });
    for (const id of ids) await db.entries.update(id, { is_transfer: false, updated_at: stamp });
  });
}
