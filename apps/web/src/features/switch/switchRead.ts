/**
 * Reading another app's export on the device (Switch to Qash, December 8, 2026). The file is a
 * CSV (or a TSV: YNAB writes tabs for comma-decimal currencies) parsed by `importers/csv.ts`; its
 * columns are found by header name, ignoring case, spaces and accents, because none of these apps
 * publishes its columns. Every amount goes through the engine's `money.parse_amount`, every date
 * through `parseDateCell`, and every name and note is masked before it is kept.
 */

import type { DateFormat } from "../../data/db.ts";
import { type CsvTable, guessDateFormat, parseDateCell } from "../../importers/csv.ts";
import { maskNumbers } from "../../importers/masking.ts";
import { addTag, NOTE_MAX } from "../entries/tags.ts";
import type { SwitchSourceId } from "./sources.ts";

export type FieldKey =
  | "date"
  | "name"
  | "bank"
  | "amount"
  | "out"
  | "in"
  | "type"
  | "category"
  | "account"
  | "notes"
  | "tags";

export type SwitchMapping = Record<FieldKey, number | null> & { date_format: DateFormat };

export const FIELD_ORDER: readonly FieldKey[] = [
  "date",
  "name",
  "bank",
  "amount",
  "out",
  "in",
  "type",
  "category",
  "account",
  "notes",
  "tags",
];

export const FIELD_LABEL: Record<FieldKey, string> = {
  date: "Date",
  name: "Name",
  bank: "Bank text",
  amount: "Amount",
  out: "Money out",
  in: "Money in",
  type: "Debit or credit",
  category: "Category",
  account: "Account",
  notes: "Notes",
  tags: "Tags",
};

/** Header names each app uses, folded by `headerKey`; the first column that matches wins. */
const ALIASES: Record<FieldKey, readonly string[]> = {
  date: ["date", "transactiondate"],
  name: ["payee", "merchant", "description"],
  bank: ["originalstatement", "originaldescription"],
  amount: ["amount"],
  out: ["outflow"],
  in: ["inflow"],
  type: ["transactiontype"],
  category: ["category"],
  account: ["account", "accountname"],
  notes: ["memo", "notes", "note"],
  tags: ["tags", "labels"],
};

/** "Original Statement" → "originalstatement"; "Café" → "cafe". */
export function headerKey(header: string): string {
  return header
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function columnFor(keys: string[], field: FieldKey, taken: Set<number>): number | null {
  for (const alias of ALIASES[field]) {
    const i = keys.findIndex((k, n) => k === alias && !taken.has(n));
    if (i !== -1) return i;
  }
  return null;
}

/** Which app wrote these columns, by the names only that app uses; null when none fits. */
export function detectSource(headers: string[]): SwitchSourceId | null {
  const keys = new Set(headers.map(headerKey));
  if (keys.has("payee") && (keys.has("outflow") || keys.has("inflow"))) return "ynab";
  if (keys.has("transactiontype") && keys.has("originaldescription")) return "mint";
  if (keys.has("merchant") && (keys.has("originalstatement") || keys.has("amount")))
    return "monarch";
  return null;
}

export function guessSwitchMapping(table: CsvTable): SwitchMapping {
  const keys = table.headers.map(headerKey);
  const taken = new Set<number>();
  const mapping = { date_format: "MDY" } as SwitchMapping;
  for (const field of FIELD_ORDER) {
    const col = columnFor(keys, field, taken);
    mapping[field] = col;
    if (col !== null) taken.add(col);
  }
  if (mapping.amount !== null) {
    mapping.out = null;
    mapping.in = null;
  }
  const samples = table.rows.slice(0, 50).map((r) => r[mapping.date ?? 0] ?? "");
  mapping.date_format = guessDateFormat(samples);
  return mapping;
}

/** The fields a file can't do without, in the order the confirm step lists them. */
export function missingFields(m: SwitchMapping): FieldKey[] {
  const missing: FieldKey[] = [];
  if (m.date === null) missing.push("date");
  if (m.name === null && m.bank === null) missing.push("name");
  if (m.amount === null && m.out === null && m.in === null) missing.push("amount");
  return missing;
}

/** "12,50" or "1.234,56": a comma before the cents, which a US-dollar file never writes. */
const COMMA_DECIMAL = /^[^0-9]*\d+(?:\.\d{3})*,\d{2}[^0-9]*$/;

/** More than half of the file's amounts use a comma for cents: its currency isn't US dollars. */
export function commaDecimals(table: CsvTable, m: SwitchMapping): boolean {
  const cols = [m.amount, m.out, m.in].filter((c): c is number => c !== null);
  let comma = 0;
  let seen = 0;
  for (const r of table.rows.slice(0, 200))
    for (const c of cols) {
      const cell = (r[c] ?? "").trim();
      if (!cell || /^[^0-9]*0+(?:[.,]0+)?[^0-9]*$/.test(cell)) continue;
      seen += 1;
      if (COMMA_DECIMAL.test(cell)) comma += 1;
    }
  return seen > 0 && comma * 2 > seen;
}

export interface SwitchRow {
  /** The line in the file, 1-based, counting the header. */
  row: number;
  date: string;
  /** Signed: negative is money out. */
  amount_cents: number;
  /** The name the person saw in the other app. */
  name: string;
  /** The bank's own text when the file has it, else the name; masked. */
  bank: string;
  category: string;
  account: string;
  note: string;
  tags: string[];
  transfer: boolean;
  /** One part of a split transaction (YNAB "Split (1/2)"). */
  split: boolean;
}

export type SkipReason = "date" | "amount" | "zero";

export interface StartingBalance {
  account: string;
  date: string;
  cents: number;
}

export interface ReadResult {
  rows: SwitchRow[];
  skipped: Array<{ row: number; reason: SkipReason }>;
  /** YNAB's "Starting Balance" rows: a balance on a day, never an entry. */
  starts: StartingBalance[];
}

/** Category names the other apps give money moved between the person's own accounts. */
const TRANSFER_CATEGORIES = new Set(["transfer", "transfers", "creditcardpayment"]);
const SPLIT_MEMO = /^Split \(\d+\/\d+\)\s*/i;

/** Text cut to `max` characters, counting each character once (never half an emoji). */
export function cutChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join("").trim() : text;
}

/** Turn the table into rows. `parseAmount` is the engine's money.parse_amount. */
export async function readRows(
  table: CsvTable,
  m: SwitchMapping,
  source: SwitchSourceId,
  parseAmount: (text: string) => Promise<number>,
): Promise<ReadResult> {
  const rows: SwitchRow[] = [];
  const skipped: ReadResult["skipped"] = [];
  const starts: StartingBalance[] = [];
  const cell = (r: string[], col: number | null) => (col === null ? "" : (r[col] ?? "").trim());
  const money = async (text: string): Promise<number | null> => {
    if (!text) return null;
    if (COMMA_DECIMAL.test(text)) return null;
    try {
      return await parseAmount(text);
    } catch {
      return null;
    }
  };
  for (let i = 0; i < table.rows.length; i++) {
    const r = table.rows[i] ?? [];
    const line = i + 2;
    const date = parseDateCell(cell(r, m.date), m.date_format);
    if (!date) {
      skipped.push({ row: line, reason: "date" });
      continue;
    }
    let cents: number | null;
    if (m.amount !== null) {
      cents = await money(cell(r, m.amount));
      const type = cell(r, m.type).toLowerCase();
      if (cents !== null && (type === "debit" || type === "credit"))
        cents = type === "debit" ? -Math.abs(cents) : Math.abs(cents);
    } else {
      const outText = cell(r, m.out);
      const inText = cell(r, m.in);
      const out = await money(outText);
      const inn = await money(inText);
      const bad = (outText !== "" && out === null) || (inText !== "" && inn === null);
      cents =
        bad || (out === null && inn === null) ? null : Math.abs(inn ?? 0) - Math.abs(out ?? 0);
    }
    if (cents === null) {
      skipped.push({ row: line, reason: "amount" });
      continue;
    }
    const name = maskNumbers(cell(r, m.name));
    const account = maskNumbers(cell(r, m.account));
    if (source === "ynab" && headerKey(name) === "startingbalance") {
      if (cents !== 0) starts.push({ account, date, cents });
      else skipped.push({ row: line, reason: "zero" });
      continue;
    }
    if (cents === 0) {
      // "$0.00" and "$-0.00" move no money: nothing to count.
      skipped.push({ row: line, reason: "zero" });
      continue;
    }
    const category = cell(r, m.category);
    let note = maskNumbers(cell(r, m.notes));
    const split = source === "ynab" && SPLIT_MEMO.test(note);
    if (split) note = note.replace(SPLIT_MEMO, "");
    let tags: string[] = [];
    for (const t of cell(r, m.tags).split(/[,;]/)) tags = addTag(tags, t);
    const transfer =
      (source === "ynab" && /^transfer\s*:/i.test(name)) ||
      TRANSFER_CATEGORIES.has(headerKey(category));
    rows.push({
      row: line,
      date,
      amount_cents: cents,
      name,
      bank: maskNumbers(cell(r, m.bank)) || name,
      category,
      account,
      note: cutChars(note, NOTE_MAX),
      tags,
      transfer,
      split,
    });
  }
  return { rows, skipped, starts };
}

/**
 * A zip, a picture or a spreadsheet read as text: control characters a CSV never holds, or
 * many characters that weren't text at all (U+FFFD). Tabs and line ends are fine.
 */
export function looksBinary(sample: string): boolean {
  if (sample.startsWith("PK")) return true;
  let odd = 0;
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return true;
    if (code === 0xfffd) odd += 1;
  }
  return odd > 8;
}
