/**
 * A bank's description as a name people read (November 30, 2026; found linking a real bank:
 * "EXAMPLE PAYROLL PPD ID: ••1234"). Drops the transfer network's tail (PPD / CCD / WEB / TEL ID
 * and what follows), masked digits ("••1234"), reference numbers ("#123", "transaction#: 99"),
 * and Title Cases text written all in capitals. Display only: matching always uses the bank's
 * own text (`db.bankText`), never this.
 */
/** Words read as letters, kept in capitals. */
const CODES = new Set([
  "LLC",
  "INC",
  "ATM",
  "USA",
  "US",
  "CVS",
  "NTTA",
  "AT&T",
  "IRS",
  "DMV",
  "UPS",
  "HEB",
]);

export function tidyName(text: string): string {
  let out = text
    .replace(/\s+(?:PPD|CCD|WEB|TEL|IAT|ARC|POS)\s+ID:.*$/i, "")
    .replace(/\s+ID:.*$/i, "")
    .replace(/\s+transaction#:?.*$/i, "")
    .replace(/••\s?[0-9A-Za-z]+/g, "")
    .replace(/\s#\s?[0-9]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s\-·:]+$/, "");
  if (out === "") return text.trim();
  // All capitals (no lowercase letter at all): Title Case, keeping the codes people say as
  // letters.
  if (!/[a-z]/.test(out) && /[A-Z]/.test(out)) {
    out = out
      .split(" ")
      .map((w) => (CODES.has(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()))
      .join(" ");
  }
  return out;
}
