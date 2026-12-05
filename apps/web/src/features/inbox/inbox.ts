import type { Entry, RecurringSeries, StackdDb } from "../../data/db.ts";
import { compareText } from "../../lib/order.ts";
import { needsSorting } from "../review/review.ts";
import { merchantKey } from "../search/dataSearch.ts";

/**
 * New entries (owner, December 5, 2026; Monarch's reviewed inbox, made ours): rows a statement or
 * the bank brought in wait here until the person ticks them, so a two-minute look each week
 * catches what's odd. Only rows added after the inbox started (`settings` `inbox.since`, set
 * quietly the first time) count, so years of history never flood it. Flags use only what the
 * app already knows, no new threshold: the same day, amount and direction twice (as Duplicate?
 * reads it), no category yet, and the first time at a merchant.
 */
export const INBOX_SINCE = "inbox.since";

export type InboxFlag = "duplicate" | "no_category" | "new_merchant" | "price_up";

export interface InboxItem {
  entry: Entry;
  flags: InboxFlag[];
}

export async function inboxSince(db: StackdDb): Promise<string> {
  const saved = (await db.settings.get(INBOX_SINCE))?.value;
  if (typeof saved === "string" && saved) return saved;
  const now = new Date().toISOString();
  await db.settings.put({ key: INBOX_SINCE, value: now, updated_at: now });
  return now;
}

/** Brought in, not typed: a statement import or the bank's sync. */
const broughtIn = (e: Entry) => e.source === "import" || e.source === "linked";

/** Every entry waiting for a look, with its flags; flagged first, then newest. */
export function inboxItems(
  all: Entry[],
  since: string,
  series: RecurringSeries[] = [],
): InboxItem[] {
  // A confirmed bill's usual amount by its payee (the bank text cleaned like a fingerprint):
  // a charge above it costs more than usual (December 5, 2026; any rise, no threshold).
  const usual = new Map(
    series
      .filter((s) => s.status === "confirmed" && s.kind === "bill")
      .map((s) => [s.payee, s.expected_cents] as const),
  );
  const waiting = all.filter(
    (e) =>
      broughtIn(e) && !e.reviewed_at && !e.split_parent_id && compareText(e.created_at, since) > 0,
  );
  if (!waiting.length) return [];
  const sameDay = new Map<string, number>();
  const firstSeen = new Map<string, Entry>();
  for (const e of all) {
    if (!e.is_transfer) {
      const k = `${e.date}|${e.amount_cents}|${e.direction}`;
      sameDay.set(k, (sameDay.get(k) ?? 0) + 1);
    }
    if (e.direction === "out" && !e.is_transfer) {
      const m = merchantKey(e).toLowerCase();
      const seen = firstSeen.get(m);
      if (
        m &&
        (!seen ||
          compareText(e.date, seen.date) < 0 ||
          (e.date === seen.date && compareText(e.id, seen.id) < 0))
      )
        firstSeen.set(m, e);
    }
  }
  const items = waiting.map((e) => {
    const flags: InboxFlag[] = [];
    if (!e.is_transfer && (sameDay.get(`${e.date}|${e.amount_cents}|${e.direction}`) ?? 0) > 1)
      flags.push("duplicate");
    if (needsSorting(e)) flags.push("no_category");
    const m = merchantKey(e).toLowerCase();
    if (e.direction === "out" && !e.is_transfer && m && firstSeen.get(m)?.id === e.id)
      flags.push("new_merchant");
    const expected = usual.get(e.clean_description);
    if (e.direction === "out" && expected !== undefined && e.amount_cents > expected)
      flags.push("price_up");
    return { entry: e, flags };
  });
  return items.sort(
    (a, b) =>
      Number(b.flags.length > 0) - Number(a.flags.length > 0) ||
      compareText(b.entry.date, a.entry.date) ||
      compareText(a.entry.id, b.entry.id),
  );
}

/** Ticks entries as looked at (newer `updated_at`, so the tick syncs). */
export async function markReviewed(db: StackdDb, ids: string[]): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", db.entries, async () => {
    for (const id of ids) await db.entries.update(id, { reviewed_at: now, updated_at: now });
  });
}

export const FLAG_TEXT: Record<InboxFlag, string> = {
  duplicate: "Twice the same day?",
  no_category: "No category",
  new_merchant: "First time here",
  price_up: "Costs more than usual",
};
