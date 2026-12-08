import { useEffect } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { matchOrders, readIncoming, saveOrders } from "./orders.ts";
import { ORDERS, READY, SAVED } from "./protocol.ts";

/**
 * Mounted once in the app's frame: asks the Qash Orders extension (when this browser has it) for
 * the store orders it read, keeps them on this device, matches them to their charges, and tells
 * the extension which it may forget. Only this window's own messages, only this origin; nothing
 * is sent anywhere. Without the extension nothing answers and nothing happens.
 */
export function ExtensionBridge() {
  const { db } = useDb();
  useEffect(() => {
    const origin = window.location.origin;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== origin) return;
      const data = event.data as { type?: unknown; orders?: unknown } | null;
      if (!data || data.type !== ORDERS) return;
      const orders = readIncoming(data.orders);
      void (async () => {
        const ids = await saveOrders(db, orders);
        await matchOrders(db);
        if (ids.length) window.postMessage({ type: SAVED, ids }, origin);
      })().catch(ignoreClosed);
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ type: READY }, origin);
    return () => window.removeEventListener("message", onMessage);
  }, [db]);
  return null;
}
