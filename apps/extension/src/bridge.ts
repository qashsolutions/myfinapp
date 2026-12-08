import type { Order } from "./amazon.ts";
import { ORDERS, PROTOCOL_VERSION, READY, SAVED } from "./protocol.ts";

/** What the extension answers to the app's ready message; null for any other message. */
export function answer(
  data: unknown,
  orders: Order[],
): { type: typeof ORDERS; version: number; orders: Order[] } | null {
  if (!data || typeof data !== "object" || (data as { type?: unknown }).type !== READY) return null;
  return { type: ORDERS, version: PROTOCOL_VERSION, orders };
}

/** The ids the app says it kept, or null for any other message. */
export function savedIds(data: unknown): string[] | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { type?: unknown; ids?: unknown };
  if (d.type !== SAVED || !Array.isArray(d.ids)) return null;
  return d.ids.filter((id): id is string => typeof id === "string");
}
