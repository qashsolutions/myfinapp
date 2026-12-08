import { answer, savedIds } from "./bridge.ts";
import { ORDERS, PROTOCOL_VERSION } from "./protocol.ts";
import { forget, waitingOrders } from "./store.ts";

/**
 * On the Qash app's tab: hand it the orders this browser holds, both as soon as this script runs
 * and whenever the app says it's ready (either may start first), and forget the ones it says it
 * kept. Only this window's own messages, only this origin.
 */
const origin = window.location.origin;

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== origin) return;
  const ids = savedIds(event.data);
  if (ids) {
    void forget(ids);
    return;
  }
  void waitingOrders().then((orders) => {
    const reply = answer(event.data, orders);
    if (reply && orders.length) window.postMessage(reply, origin);
  });
});

void waitingOrders().then((orders) => {
  if (orders.length)
    window.postMessage({ type: ORDERS, version: PROTOCOL_VERSION, orders }, origin);
});
