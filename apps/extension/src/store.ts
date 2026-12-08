import type { Order } from "./amazon.ts";
import { MAX_ORDERS } from "./protocol.ts";

/** Orders waiting for the Qash tab, in this browser's extension storage only. */
const KEY = "orders";

function read(): Promise<Record<string, Order>> {
  return new Promise((resolve) =>
    chrome.storage.local.get(KEY, (items) => resolve((items[KEY] as Record<string, Order>) ?? {})),
  );
}

function write(orders: Record<string, Order>): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.set({ [KEY]: orders }, () => resolve()));
}

/** Newest first, at most MAX_ORDERS: an old order seen again never pushes out a newer one. */
export function keepNewest(orders: Record<string, Order>): Record<string, Order> {
  const sorted = Object.values(orders).sort((a, b) =>
    a.ordered_on === b.ordered_on ? (a.id < b.id ? -1 : 1) : a.ordered_on < b.ordered_on ? 1 : -1,
  );
  return Object.fromEntries(sorted.slice(0, MAX_ORDERS).map((o) => [o.id, o]));
}

export async function addOrders(found: Order[]): Promise<number> {
  if (found.length === 0) return 0;
  const now = await read();
  for (const o of found) now[o.id] = o;
  await write(keepNewest(now));
  return found.length;
}

export async function waitingOrders(): Promise<Order[]> {
  return Object.values(await read());
}

export async function forget(ids: string[]): Promise<void> {
  const now = await read();
  for (const id of ids) delete now[id];
  await write(now);
}
