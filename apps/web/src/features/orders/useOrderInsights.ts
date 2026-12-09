import keywords from "@stackd/rules/keywords";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import type { Entry, RetailOrder } from "../../data/db.ts";
import {
  addDays,
  engine,
  type OrderCharge,
  type OrderMonths,
  ordersByCategory,
  ordersMonths,
  ordersNoOrder,
  ordersRefundWatch,
  ordersRepeats,
  type RepeatBuy,
} from "../../engine/bridge.ts";
import { dayOf, todayIso } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { bankRows } from "../entries/splits.ts";
import { isAmazonCharge, isRealDay, ORDERS_CONFIG } from "./orders.ts";

/** What the person said about a charge no order explains: theirs, or not. */
export const CHARGE_CHECKS_KEY = "orders.charge_checks";
/** Returns the person has seen to (the refund came another way, or they let it go). */
export const REFUNDS_OK_KEY = "orders.refunds_ok";
/** How far back Where it went reads (days, the window shown on the card). */
export const WHERE_DAYS = 90;
export const REPEATS_SHOWN = 5;
/** Months on the summary's bars: this one and the five before. */
export const SUMMARY_MONTHS = 6;
/** Item names are matched against the item words only, never the merchant table. */
const ITEM_WORDS = {
  transfer: [],
  keywords: (keywords as unknown as { item_keywords: unknown[] }).item_keywords,
};

export interface WhereRow {
  category_id: string;
  name: string;
  cents: number;
}

export interface OrderInsights {
  months: OrderMonths | null;
  where: { rows: WhereRow[]; unsorted_cents: number; total_cents: number; orders: number };
  noOrder: Entry[];
  notMine: Entry[];
  refunds: Array<{ order: RetailOrder; days: number }>;
  repeats: RepeatBuy[];
}

/** One card's rule that can't read its rows leaves that card empty, never the others
 * (invariant 138). */
async function safely<T>(run: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await run();
  } catch {
    return empty;
  }
}

const charge = (e: Entry): OrderCharge => ({
  id: e.id,
  date: e.date,
  account_id: e.account_id,
  amount_cents: e.amount_cents,
});

/**
 * Store orders made useful (December 8, 2026; docs/spec.md "Store orders"): where Amazon money
 * really went by item, Amazon charges no order explains, returns with no refund in the bank,
 * and things bought again. Every figure from `orders.*`; nothing leaves the device.
 */
export function useOrderInsights(): OrderInsights | undefined {
  const { db } = useDb();
  const data = useLiveQuery(async () => {
    const [orders, entries, categories, checks, refundsOk, rules] = await Promise.all([
      db.retail_orders.toArray(),
      db.entries.toArray(),
      db.categories.toArray(),
      db.settings.get(CHARGE_CHECKS_KEY),
      db.settings.get(REFUNDS_OK_KEY),
      db.merchant_rules.toArray(),
    ]);
    return {
      orders,
      entries,
      categories,
      checks: (checks?.value as Record<string, "mine" | "not_mine"> | undefined) ?? {},
      refundsOk: (refundsOk?.value as string[] | undefined) ?? [],
      rules: rules.map((r) => ({ match: r.match, category_id: r.category_id })),
    };
  }, [db]);
  const [out, setOut] = useState<OrderInsights | undefined>(undefined);

  useEffect(() => {
    if (!data) return;
    let alive = true;
    void (async () => {
      const asOf = todayIso();
      // Only orders with a real day: one the engine can't date would empty every card.
      const orders = data.orders
        .filter((o) => isRealDay(o.ordered_on))
        .sort((a, b) => compareText(a.ordered_on, b.ordered_on) || compareText(a.id, b.id));
      const rows = bankRows(data.entries).filter((e) => !e.is_transfer && isAmazonCharge(e));
      const byId = new Map(rows.map((e) => [e.id, e]));
      const out = rows.filter((e) => e.direction === "out");
      const moneyIn = rows.filter((e) => e.direction === "in");

      // Where it went: each item through the person's rules, then the item words; else the
      // category of the charge it matched; else unsorted.
      const since = await addDays(asOf, 1 - WHERE_DAYS);
      const recent = orders.filter(
        (o) => compareText(o.ordered_on, since) >= 0 && compareText(o.ordered_on, asOf) <= 0,
      );
      const seen = new Map<string, string | null>();
      const categoryOf = async (name: string) => {
        if (!seen.has(name)) {
          const got = await engine.call<{ category_id: string | null }>("categorize.match", {
            description: name,
            direction: "out",
            user_rules: data.rules,
            keywords: ITEM_WORDS,
          });
          seen.set(name, got.category_id ?? null);
        }
        return seen.get(name) ?? null;
      };
      const priced: Parameters<typeof ordersByCategory>[0] = [];
      for (const o of recent) {
        const paidAs = (o.entry_id && byId.get(o.entry_id)?.category_id) || null;
        const items: Array<{ cents: number | null; category_id: string | null }> = [];
        for (const i of o.items)
          items.push({ cents: i.cents, category_id: (await categoryOf(i.name)) ?? paidAs });
        priced.push({ total_cents: o.total_cents, items });
      }
      const split = await safely(() => ordersByCategory(priced), {
        orders: 0,
        total_cents: 0,
        categories: [],
        unsorted_cents: 0,
      });
      const names = new Map(data.categories.map((c) => [c.id, c.name]));
      const where = {
        rows: split.categories.map((c) => ({
          ...c,
          name: names.get(c.category_id) ?? "Other",
        })),
        unsorted_cents: split.unsorted_cents,
        total_cents: split.total_cents,
        orders: split.orders,
      };

      // Charges no order explains, read through the last day the extension handed orders over.
      const readThrough = orders.reduce(
        (m, o) => (compareText(dayOf(o.updated_at), m) > 0 ? dayOf(o.updated_at) : m),
        "0000-01-01",
      );
      const found = await safely(
        () =>
          ordersNoOrder(
            orders.map((o) => ({
              id: o.id,
              ordered_on: o.ordered_on,
              total_cents: o.total_cents,
              charge_id: o.entry_id && byId.has(o.entry_id) ? o.entry_id : null,
            })),
            out.map(charge),
            readThrough,
            ORDERS_CONFIG,
          ),
        { checked: 0, unexplained: [] as string[] },
      );
      const unexplained = found.unexplained.flatMap((id) => {
        const e = byId.get(id);
        return e ? [e] : [];
      });

      // Returns with no refund in the bank.
      const returns = orders.flatMap((o) => {
        const paid = o.entry_id ? byId.get(o.entry_id) : undefined;
        if (!o.returned || !o.return_seen_on || !paid || data.refundsOk.includes(o.id)) return [];
        return [
          {
            id: o.id,
            ordered_on: o.ordered_on,
            total_cents: o.total_cents,
            account_id: paid.account_id,
            return_status: o.returned,
            return_seen_on: o.return_seen_on,
          },
        ];
      });
      const watch = await safely(
        () => ordersRefundWatch(asOf, returns, moneyIn.map(charge), ORDERS_CONFIG),
        { settled: [], waiting: [] },
      );
      const orderById = new Map(orders.map((o) => [o.id, o]));

      // Bought again: a one-item order's total is that item's price.
      const items = orders.flatMap((o) =>
        o.items.map((i) => ({
          name: i.name,
          ordered_on: o.ordered_on,
          cents: i.cents ?? (o.items.length === 1 ? o.total_cents : null),
        })),
      );
      const again = await safely(() => ordersRepeats(asOf, items, ORDERS_CONFIG), {
        repeats: [] as RepeatBuy[],
      });

      // This month at a glance, from the orders themselves (no charge needed).
      const months = await safely<OrderMonths | null>(
        () =>
          ordersMonths(
            asOf,
            orders.map((o) => ({ ordered_on: o.ordered_on, total_cents: o.total_cents })),
            SUMMARY_MONTHS,
          ),
        null,
      );

      if (!alive) return;
      setOut({
        months,
        where,
        noOrder: unexplained.filter((e) => !data.checks[e.id]),
        notMine: unexplained.filter((e) => data.checks[e.id] === "not_mine"),
        refunds: watch.waiting.flatMap((w) => {
          const order = orderById.get(w.order_id);
          return order ? [{ order, days: w.days }] : [];
        }),
        repeats: again.repeats.slice(0, REPEATS_SHOWN),
      });
    })();
    return () => {
      alive = false;
    };
  }, [data]);

  return out;
}
