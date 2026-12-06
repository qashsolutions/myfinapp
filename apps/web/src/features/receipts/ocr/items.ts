/**
 * Item lines off a receipt (owner, December 5, 2026: Monarch reads Costco receipts; ours reads
 * the text the person's own photo gave, on the device). Pure: the same text gives the same
 * items. A line is an item when it ends in a price ("KS WATER 4.99 A", "1234567 EGGS $5.49") and
 * isn't a total, tax, payment or change line. Prices stay text for the engine's parse_amount.
 */
export interface ReceiptItem {
  name: string;
  /** "4.99", as typed into a price box */
  price: string;
}

const PRICE_AT_END = /^(.*?)[\s$]+([0-9]{1,4}[.,][0-9]{2})\s*(?:[A-Z]{1,2}|-)?$/;
const NOT_AN_ITEM =
  /total|subtotal|\btax\b|change|cash|visa|mastercard|amex|discover|debit|credit|card|balance|tender|payment|amount|savings|you saved|instant|coupon|member|approved|auth|ref\b|items? sold/i;

/** A line that is only a price ("$12.99"): an order email puts it under the item's name. */
const PRICE_ONLY = /^\$?\s?([0-9]{1,4}[.,][0-9]{2})$/;
/** "Qty: 2", "Quantity 1", "Sold by …": order-email lines that are never an item's name. */
const NOT_A_NAME = /^(?:qty|quantity|sold by|condition|seller|arrives|delivered|ship|return)\b/i;

export function parseItems(text: string | null | undefined): ReceiptItem[] {
  if (!text) return [];
  const out: ReceiptItem[] = [];
  let lastName: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (NOT_AN_ITEM.test(line)) {
      lastName = null;
      continue;
    }
    // An order email: the name on one line, its price alone on a later one.
    const alone = PRICE_ONLY.exec(line);
    if (alone) {
      if (lastName) out.push({ name: lastName, price: (alone[1] ?? "").replace(",", ".") });
      lastName = null;
      continue;
    }
    const m = PRICE_AT_END.exec(line);
    if (!m) {
      if (/[A-Za-z]{3,}/.test(line) && !NOT_A_NAME.test(line)) lastName = line.slice(0, 60);
      continue;
    }
    lastName = null;
    // A leading item number (Costco prints one) is not part of the name.
    const name = (m[1] ?? "")
      .replace(/^[0-9]{3,}\s+/, "")
      .replace(/[\s$]+$/, "")
      .trim();
    if (!/[A-Za-z]/.test(name)) continue;
    out.push({ name, price: (m[2] ?? "").replace(",", ".") });
  }
  return out;
}
