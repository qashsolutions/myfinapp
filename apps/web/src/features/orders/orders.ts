import { parseDate } from "@stackd/rules/dates";
import insightsConfig from "@stackd/rules/insights";
import { bankText, type Entry, type RetailOrder, type StackdDb } from "../../data/db.ts";
import { addDays, type OrdersConfig } from "../../engine/bridge.ts";
import { todayIso } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { bankRows } from "../entries/splits.ts";
import { MAX_ORDERS } from "./protocol.ts";

/**
 * Store orders from the Qash Orders extension (December 7, 2026): checked field by field (the
 * message comes through the page, so it is read as untrusted), kept on this device (synced in
 * the encrypted backup, in the export), and matched to the card charge they paid for.
 */
export const MAX_ITEMS = 50;
export const MAX_NAME = 200;
/** The store-order thresholds (config/insights.yaml `orders`, signed off December 8, 2026). */
export const ORDERS_CONFIG = (insightsConfig as unknown as { orders: OrdersConfig }).orders;
/** How long after the order its charge may come: cards charge when an order ships. */
export const MATCH_DAYS = ORDERS_CONFIG.match_days;

/** A real calendar day ("2026-02-30" and "2026-13-01" are not; QA, December 8, 2026). */
export function isRealDay(value: unknown): value is string {
  try {
    parseDate(value);
    return true;
  } catch {
    return false;
  }
}
const ID = /^amazon:[0-9a-f]{8}$/;

export type IncomingOrder = Omit<
  RetailOrder,
  "entry_id" | "created_at" | "updated_at" | "return_seen_on"
>;

/** The well-formed orders of a message, at most MAX_ORDERS; anything else is dropped. */
export function readIncoming(raw: unknown): IncomingOrder[] {
  if (!Array.isArray(raw)) return [];
  const out: IncomingOrder[] = [];
  for (const o of raw.slice(0, MAX_ORDERS)) {
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    if (typeof r.id !== "string" || !ID.test(r.id) || r.store !== "amazon") continue;
    if (!isRealDay(r.ordered_on)) continue;
    if (!Number.isSafeInteger(r.total_cents) || (r.total_cents as number) <= 0) continue;
    if (!Array.isArray(r.items)) continue;
    const items = r.items.slice(0, MAX_ITEMS).flatMap((i: unknown) => {
      const it = i as { name?: unknown; cents?: unknown };
      if (!it || typeof it.name !== "string" || !it.name.trim()) return [];
      const cents =
        Number.isSafeInteger(it.cents) && (it.cents as number) > 0 ? (it.cents as number) : null;
      return [{ name: it.name.trim().slice(0, MAX_NAME), cents }];
    });
    out.push({
      id: r.id,
      store: "amazon",
      ordered_on: r.ordered_on,
      total_cents: r.total_cents as number,
      items,
      returned: r.returned === "started" || r.returned === "refunded" ? r.returned : null,
    });
  }
  return out;
}

/**
 * Keeps each order once; a newer reading refreshes its items, never its match. A return stays
 * once seen (a later page may not say it), and the refund watch counts from the first day seen.
 */
export async function saveOrders(db: StackdDb, orders: IncomingOrder[]): Promise<string[]> {
  const now = new Date().toISOString();
  const today = todayIso();
  await db.transaction("rw", db.retail_orders, async () => {
    for (const o of orders) {
      const had = await db.retail_orders.get(o.id);
      const returned = o.returned ?? had?.returned ?? null;
      await db.retail_orders.put({
        ...o,
        returned,
        return_seen_on: had?.return_seen_on ?? (returned ? today : null),
        entry_id: had?.entry_id ?? null,
        created_at: had?.created_at ?? now,
        updated_at: now,
      });
    }
  });
  return orders.map((o) => o.id);
}

const AMAZON = /\b(AMAZON|AMZN)\b/;
/** Amazon's words that are never a store order: its cloud, and paying a card. */
const NOT_A_STORE = /\b(WEB SERVICES|AWS|PAYMENT|PMT|AUTOPAY)\b/;

/** Whether a row reads as Amazon's store in the bank's own words. */
export function isAmazonCharge(e: Pick<Entry, "clean_description" | "merchant">): boolean {
  const words = bankText(e)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ");
  return AMAZON.test(words) && !NOT_A_STORE.test(words);
}

/**
 * Each order not yet matched finds its charge: money out on a card or account, not a transfer,
 * the bank's Amazon words, the order's exact total, dated from the order day to MATCH_DAYS after;
 * the nearest date wins, and a charge pays one order only. Returns how many were matched.
 */
export async function matchOrders(db: StackdDb): Promise<number> {
  const orders = (await db.retail_orders.toArray()).sort(
    (a, b) => compareText(a.ordered_on, b.ordered_on) || compareText(a.id, b.id),
  );
  const taken = new Set(orders.flatMap((o) => (o.entry_id ? [o.entry_id] : [])));
  const open = orders.filter((o) => !o.entry_id);
  if (open.length === 0) return 0;
  // The bank's rows at the bank's amount (a split charge with its parts added back).
  const charges = bankRows(await db.entries.toArray()).filter(
    (e) => e.direction === "out" && !e.is_transfer && isAmazonCharge(e),
  );
  let n = 0;
  for (const o of open) {
    // An order the engine can't date (stored before dates were checked) is passed over, never
    // stopping the others (QA, December 8, 2026).
    if (!isRealDay(o.ordered_on)) continue;
    const last = await addDays(o.ordered_on, MATCH_DAYS).catch(() => null);
    if (last === null) continue;
    const fit = charges
      .filter(
        (e) =>
          !taken.has(e.id) &&
          e.amount_cents === o.total_cents &&
          compareText(e.date, o.ordered_on) >= 0 &&
          compareText(e.date, last) <= 0,
      )
      .sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id))[0];
    if (!fit) continue;
    taken.add(fit.id);
    await db.retail_orders.update(o.id, { entry_id: fit.id, updated_at: new Date().toISOString() });
    n += 1;
  }
  return n;
}
