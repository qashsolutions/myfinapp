/** Port of stackd_rules/orders.py: store orders against the bank (December 8, 2026). */

import { addDays, type Day, daysUntil, iso, parseDate } from "./dates.ts";
import { RuleError } from "./errors.ts";
import { assertInt, ratioBps, safeNumber } from "./money.ts";
import { collapseSpaces, compareText, trimSpaces } from "./text.ts";

const CONFIG = [
  "match_days",
  "refund_days",
  "repeat_min",
  "repeat_days",
  "price_rise_bps",
] as const;
type Config = Record<(typeof CONFIG)[number], number>;

function readConfig(raw: unknown): Config {
  const r = obj(raw, "invalid_config");
  const out = {} as Config;
  for (const key of CONFIG) {
    const value = assertInt(r[key], "invalid_config");
    if (value < 0 || ((key === "repeat_min" || key === "repeat_days") && value < 1))
      throw new RuleError("invalid_config");
    out[key] = value;
  }
  return out;
}

function list(raw: unknown, code: string): unknown[] {
  if (!Array.isArray(raw)) throw new RuleError(code);
  return raw;
}

function obj(raw: unknown, code: string): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new RuleError(code);
  return raw as Record<string, unknown>;
}

function positive(raw: unknown): number {
  const cents = assertInt(raw, "invalid_amount");
  if (cents <= 0) throw new RuleError("invalid_amount");
  return cents;
}

function textOrNull(raw: unknown, code: string): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string" || !raw) throw new RuleError(code);
  return raw;
}

function id(raw: unknown, code: string): string {
  if (typeof raw !== "string" || !raw) throw new RuleError(code);
  return raw;
}

export interface CategoryShare {
  category_id: string;
  cents: number;
}

export interface OrdersByCategory {
  orders: number;
  total_cents: number;
  categories: CategoryShare[];
  unsorted_cents: number;
}

export function byCategory(orders: unknown): OrdersByCategory {
  const totals = new Map<string, bigint>();
  let unsorted = 0n;
  let total = 0n;
  const rows = list(orders, "invalid_orders");
  for (const raw of rows) {
    const order = obj(raw, "invalid_orders");
    const amount = positive(order.total_cents);
    total += BigInt(amount);
    const items = list(order.items, "invalid_items").map((raw) => {
      const it = obj(raw, "invalid_items");
      return {
        cents: it.cents === null || it.cents === undefined ? null : positive(it.cents),
        category_id: textOrNull(it.category_id, "invalid_items"),
      };
    });
    let shares: bigint[];
    if (items.length === 1) shares = [BigInt(amount)];
    else if (items.length && items.every((i) => i.cents !== null)) {
      const whole = items.reduce((s, i) => s + BigInt(i.cents as number), 0n);
      shares = items.map((i) => (BigInt(amount) * BigInt(i.cents as number)) / whole);
      let top = 0;
      items.forEach((i, k) => {
        if ((i.cents as number) > (items[top]?.cents as number)) top = k;
      });
      shares[top] = (shares[top] as bigint) + BigInt(amount) - shares.reduce((s, x) => s + x, 0n);
    } else {
      unsorted += BigInt(amount);
      continue;
    }
    items.forEach((item, k) => {
      const share = shares[k] as bigint;
      if (item.category_id === null) unsorted += share;
      else totals.set(item.category_id, (totals.get(item.category_id) ?? 0n) + share);
    });
  }
  const categories = [...totals.entries()]
    .sort((a, b) => (a[1] === b[1] ? compareText(a[0], b[0]) : a[1] > b[1] ? -1 : 1))
    .map(([category_id, cents]) => ({ category_id, cents: safeNumber(cents) }));
  return {
    orders: rows.length,
    total_cents: safeNumber(total),
    categories,
    unsorted_cents: safeNumber(unsorted),
  };
}

interface Charge {
  id: string;
  date: string;
  day: Day;
  account_id: string;
  amount_cents: number;
}

function readCharge(raw: unknown, code: string): Charge {
  const r = obj(raw, code);
  const day = parseDate(r.date);
  return {
    id: id(r.id, code),
    date: iso(day),
    day,
    account_id: id(r.account_id, code),
    amount_cents: positive(r.amount_cents),
  };
}

export interface NoOrder {
  checked: number;
  unexplained: string[];
}

export function noOrder(
  orders: unknown,
  charges: unknown,
  readThrough: unknown,
  config: unknown,
): NoOrder {
  const cfg = readConfig(config);
  const last = iso(parseDate(readThrough));
  const rows = list(orders, "invalid_orders").map((raw) => {
    const o = obj(raw, "invalid_orders");
    const day = parseDate(o.ordered_on);
    return {
      id: id(o.id, "invalid_orders"),
      day,
      date: iso(day),
      total_cents: positive(o.total_cents),
      charge_id: textOrNull(o.charge_id, "invalid_orders"),
    };
  });
  const bank = list(charges, "invalid_charges").map((c) => readCharge(c, "invalid_charges"));
  const byId = new Map<string, Charge>();
  for (const c of bank) byId.set(c.id, c);
  const own = new Set(rows.flatMap((o) => (o.charge_id === null ? [] : [o.charge_id])));
  const accounts = new Set(
    [...own].flatMap((i) => {
      const c = byId.get(i);
      return c ? [c.account_id] : [];
    }),
  );
  if (!rows.length || !accounts.size) return { checked: 0, unexplained: [] };
  const firstOrder = rows.reduce((m, o) => (compareText(o.date, m.date) < 0 ? o : m));
  const start = iso(addDays(firstOrder.day, cfg.match_days));
  const room = new Map<string, number>();
  for (const o of rows) {
    const paid = o.charge_id !== null ? (byId.get(o.charge_id)?.amount_cents ?? 0) : 0;
    room.set(o.id, Math.max(0, o.total_cents - paid));
  }
  const todo = bank
    .filter(
      (c) =>
        accounts.has(c.account_id) &&
        compareText(c.date, start) >= 0 &&
        compareText(c.date, last) <= 0 &&
        !own.has(c.id),
    )
    .sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id));
  const unexplained: string[] = [];
  for (const c of todo) {
    const fits = rows.filter((o) => {
      const gap = daysUntil(o.day, c.day);
      return gap >= 0 && gap <= cfg.match_days && (room.get(o.id) as number) >= c.amount_cents;
    });
    if (!fits.length) {
      unexplained.push(c.id);
      continue;
    }
    const best = fits.reduce((m, o) => {
      const d = daysUntil(o.day, c.day) - daysUntil(m.day, c.day);
      return d < 0 || (d === 0 && compareText(o.id, m.id) < 0) ? o : m;
    });
    room.set(best.id, (room.get(best.id) as number) - c.amount_cents);
  }
  return { checked: todo.length, unexplained };
}

export interface RefundWatch {
  settled: Array<{ order_id: string; refund_id: string }>;
  waiting: Array<{ order_id: string; days: number }>;
}

const RETURNS = ["started", "refunded"];

export function refundWatch(
  asOf: unknown,
  orders: unknown,
  refunds: unknown,
  config: unknown,
): RefundWatch {
  const cfg = readConfig(config);
  const today = parseDate(asOf);
  const rows = list(orders, "invalid_orders").map((raw) => {
    const o = obj(raw, "invalid_orders");
    if (typeof o.return_status !== "string" || !RETURNS.includes(o.return_status))
      throw new RuleError("invalid_orders");
    const seen = parseDate(o.return_seen_on);
    return {
      id: id(o.id, "invalid_orders"),
      ordered_on: iso(parseDate(o.ordered_on)),
      total_cents: positive(o.total_cents),
      account_id: id(o.account_id, "invalid_orders"),
      seen,
      seen_on: iso(seen),
    };
  });
  const moneyIn = list(refunds, "invalid_refunds").map((r) => readCharge(r, "invalid_refunds"));
  const used = new Set<string>();
  const out: RefundWatch = { settled: [], waiting: [] };
  const ordered = [...rows].sort(
    (a, b) => compareText(a.seen_on, b.seen_on) || compareText(a.id, b.id),
  );
  for (const o of ordered) {
    const fits = moneyIn
      .filter(
        (r) =>
          !used.has(r.id) &&
          r.account_id === o.account_id &&
          compareText(r.date, o.ordered_on) >= 0 &&
          r.amount_cents <= o.total_cents,
      )
      .sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id));
    const r = fits[0];
    if (r) {
      used.add(r.id);
      out.settled.push({ order_id: o.id, refund_id: r.id });
      continue;
    }
    const days = daysUntil(o.seen, today);
    if (days >= cfg.refund_days) out.waiting.push({ order_id: o.id, days });
  }
  return out;
}

export interface Repeat {
  name: string;
  count: number;
  spent_cents: number;
  priced: number;
  first_cents: number | null;
  last_cents: number | null;
  last_on: string;
  rise_bps: number | null;
  rose: boolean;
}

const key = (name: string) => name.replace(/[a-z]/g, (c) => c.toUpperCase());

export function repeats(asOf: unknown, items: unknown, config: unknown): { repeats: Repeat[] } {
  const cfg = readConfig(config);
  const today = parseDate(asOf);
  const todayIso = iso(today);
  const firstDay = iso(addDays(today, 1 - cfg.repeat_days));
  const rows = list(items, "invalid_items")
    .map((raw) => {
      const it = obj(raw, "invalid_items");
      if (typeof it.name !== "string" || !trimSpaces(it.name)) throw new RuleError("invalid_items");
      const cents = it.cents === null || it.cents === undefined ? null : positive(it.cents);
      const day = iso(parseDate(it.ordered_on));
      return { name: collapseSpaces(trimSpaces(it.name)), day, cents };
    })
    .filter((r) => compareText(r.day, firstDay) >= 0 && compareText(r.day, todayIso) <= 0)
    .map((r, i) => ({ r, i }))
    .sort((a, b) => compareText(a.r.day, b.r.day) || a.i - b.i)
    .map(({ r }) => r);
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = key(r.name);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const out: Array<Repeat & { key: string; spent: bigint }> = [];
  for (const [k, buys] of groups) {
    if (buys.length < cfg.repeat_min) continue;
    const priced = buys.flatMap((b) => (b.cents === null ? [] : [b.cents]));
    const first = priced[0] ?? null;
    const last = priced[priced.length - 1] ?? null;
    const rise =
      priced.length >= 2 && first !== null && last !== null && last > first
        ? ratioBps(last - first, first)
        : null;
    const spent = priced.reduce((s, c) => s + BigInt(c), 0n);
    const lastBuy = buys[buys.length - 1] as (typeof rows)[number];
    out.push({
      key: k,
      spent,
      name: lastBuy.name,
      count: buys.length,
      spent_cents: 0,
      priced: priced.length,
      first_cents: first,
      last_cents: last,
      last_on: lastBuy.day,
      rise_bps: rise,
      rose: rise !== null && rise >= cfg.price_rise_bps,
    });
  }
  out.sort(
    (a, b) =>
      b.count - a.count ||
      (a.spent === b.spent ? 0 : a.spent > b.spent ? -1 : 1) ||
      compareText(a.key, b.key),
  );
  return {
    repeats: out.map(({ key: _k, spent, ...g }) => ({ ...g, spent_cents: safeNumber(spent) })),
  };
}
