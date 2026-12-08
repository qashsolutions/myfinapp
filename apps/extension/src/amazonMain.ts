import { readOrders } from "./amazon.ts";
import { addOrders } from "./store.ts";

/** On an Amazon order page: read the orders shown and keep them for the Qash tab. */
void addOrders(readOrders(document));
