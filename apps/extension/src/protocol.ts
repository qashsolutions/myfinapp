/**
 * The messages between Qash Orders and the Qash app's own tab (window.postMessage, same origin
 * only). The app's copy is apps/web/src/features/orders/protocol.ts; a test keeps them equal.
 */
export const READY = "qash:ready"; // the app: "I'm here, hand me orders"
export const ORDERS = "qash:orders"; // the extension: the orders it holds
export const SAVED = "qash:orders-saved"; // the app: these ids are kept, forget them
/** @public Both copies stay equal (tested); the version is the contract itself. */
export const PROTOCOL_VERSION = 1;
export const MAX_ORDERS = 300;
