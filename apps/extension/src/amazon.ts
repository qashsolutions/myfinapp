/**
 * Reads Amazon order pages (Your Orders, and one order's details) by their visible words:
 * "Order placed", "Total", "Order #" and each product's link. Never an address, a name, a card
 * or anything about the person: only when, how much, and what was bought. Pure, so it is
 * tested on made-up pages (tests/fixtures).
 */

export interface OrderItem {
  name: string;
  /** Only on an order's details page; the list page shows no item prices. */
  cents: number | null;
}

export interface Order {
  /** A hash of the order number: enough to know an order twice, nothing to look it up by. */
  id: string;
  store: "amazon";
  ordered_on: string; // YYYY-MM-DD
  total_cents: number;
  items: OrderItem[];
  /** Amazon's own words about a return on this order: started, or refunded; null for none. */
  returned: "started" | "refunded" | null;
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
export const MAX_ITEMS = 50;
export const MAX_NAME = 200;

const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * An element's words with a space between every piece of text, so "Order placed" and the date
 * in two elements never run together; scripts and styles are never read.
 */
export function wordsOf(el: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) parts.push(node.textContent ?? "");
    else if (node.nodeType === 1) {
      const tag = (node as Element).tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE") return;
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(el);
  return squash(parts.join(" "));
}

/** FNV-1a 32, as hex: the order number never leaves this function. */
export function hashOrderNumber(n: string): string {
  let h = 0x811c9dc5;
  for (const ch of n) {
    h ^= ch.codePointAt(0) as number;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** "December 3, 2026" → "2026-12-03"; null for anything else. */
export function readDate(text: string): string | null {
  const m = /\b([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})\b/.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf((m[1] as string).toLowerCase()) + 1;
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month === 0 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** "$1,234.50" → 123450; null without cents or a dollar sign. */
export function readCents(text: string): number | null {
  const m = /\$\s?([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)\.([0-9]{2})\b/.exec(text);
  if (!m) return null;
  const cents = Number((m[1] as string).replace(/,/g, "")) * 100 + Number(m[2]);
  return Number.isSafeInteger(cents) ? cents : null;
}

// Checked in this order: a refund outranks the return that led to it. "Return window closed"
// and "Return or replace items" (a button) are neither.
const REFUNDED = /\b(refund issued|refunded|return complete(?:d)?)\b/i;
const STARTED =
  /\b(return started|return requested|return initiated|return in transit|return received)\b/i;

export function readReturn(text: string): Order["returned"] {
  if (REFUNDED.test(text)) return "refunded";
  if (STARTED.test(text)) return "started";
  return null;
}

/** A product link's name: its words, else the picture's alt text, its label or title. */
function nameOf(a: Element): string {
  const words = wordsOf(a);
  if (words) return words;
  const img = a.querySelector("img[alt]");
  return squash(
    img?.getAttribute("alt") || a.getAttribute("aria-label") || a.getAttribute("title"),
  );
}

const ORDER_NO = /Order\s*#\s*((?:[0-9]{3}|D[0-9]{2})-[0-9]{7}-[0-9]{7})/i;
const PRODUCT = 'a[href*="/dp/"], a[href*="/gp/product/"]';

/** The value written after a label in a card's text: "Total $23.45" → "$23.45 …". */
function after(text: string, label: RegExp): string {
  const m = label.exec(text);
  return m ? text.slice(m.index + m[0].length, m.index + m[0].length + 60) : "";
}

/** The smallest element around a label that also holds an order number and a product. */
function cardOf(el: Element): Element | null {
  let node: Element | null = el;
  for (let i = 0; node && i < 12; i++, node = node.parentElement) {
    if (ORDER_NO.test(wordsOf(node)) && node.querySelector(PRODUCT)) return node;
  }
  return null;
}

function itemsIn(card: Element, prices: boolean): OrderItem[] {
  const seen = new Set<string>();
  const items: OrderItem[] = [];
  for (const a of card.querySelectorAll(PRODUCT)) {
    const name = nameOf(a).slice(0, MAX_NAME);
    if (!name || seen.has(name)) continue; // an image link and a title link to one product
    seen.add(name);
    // A price near the title, on a details page: its row, a few levels up at most.
    // Only a details page prices each item; on the list a nearby "$" would be the order's total.
    let cents: number | null = null;
    let row: Element | null = prices ? a.parentElement : null;
    for (let i = 0; row && i < 4 && cents === null; i++, row = row.parentElement) {
      if (row.querySelectorAll(PRODUCT).length > 2) break; // left the item's own row
      cents = readCents(wordsOf(row));
    }
    items.push({ name, cents });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

export function readOrders(doc: Document): Order[] {
  // "Order placed" on Your Orders; "Ordered on <date>" on one order's details
  const labels = [...doc.querySelectorAll("span, div, dt, h5, li")].filter((el) => {
    const t = wordsOf(el);
    return /^order placed$/i.test(t) || (/^ordered on /i.test(t) && t.length < 80);
  });
  const cards = new Set<Element>();
  for (const label of labels) {
    const card = cardOf(label);
    if (card) cards.add(card);
  }
  const out: Order[] = [];
  const ids = new Set<string>();
  for (const card of cards) {
    const text = wordsOf(card);
    const number = ORDER_NO.exec(text)?.[1];
    const date = readDate(after(text, /order(?:ed on| placed)/i));
    // "Grand Total" on a details page, else the card's "Total"
    const total =
      readCents(after(text, /grand total:?/i)) ?? readCents(after(text, /\btotal\b:?/i));
    if (!number || !date || total === null) continue;
    const id = `amazon:${hashOrderNumber(number.toUpperCase())}`;
    if (ids.has(id)) continue;
    ids.add(id);
    const details = /grand total/i.test(text);
    out.push({
      id,
      store: "amazon",
      ordered_on: date,
      total_cents: total,
      items: itemsIn(card, details),
      returned: readReturn(text),
    });
  }
  return out;
}
