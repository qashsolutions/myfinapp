/**
 * The import pipeline, free of React so tests can drive it: detect the format, parse on the
 * device, fingerprint and categorise every row through the engine, skip what is already
 * imported, then write everything in one transaction. Nothing here touches the network.
 */

import keywords from "@stackd/rules/keywords";
import {
  type Account,
  type AccountType,
  type CsvMapping,
  type Direction,
  type Entry,
  type ImportFormat,
  newId,
  type StackdDb,
  type StatementImport,
} from "../../data/db.ts";
import { storeFile } from "../../data/files.ts";
import { engine, matchTransfers, parseAmount, type RuleEntry } from "../../engine/bridge.ts";
import { type CsvTable, guessMapping, type MappedRow, parseCsv } from "../../importers/csv.ts";
import { looksLikeOfx, type OfxStatement, parseOfx } from "../../importers/ofx.ts";
import { extractLines, type PdfStatement, parsePdfLines } from "../../importers/pdf/index.ts";
import { type DocumentTotal, readCsvTotal, readDocumentTotal } from "../../importers/totals.ts";
import { addDaysIso } from "../../lib/dates.ts";
import { compareText } from "../../lib/order.ts";
import { savedNames } from "../entries/entryActions.ts";
import { applySplitRules } from "../entries/splitRules.ts";
import { isTransferCandidate, splitParents } from "../entries/transfers.ts";
import { matchOrders } from "../orders/orders.ts";

function detectFormat(name: string, text: string): ImportFormat | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf" || text.startsWith("%PDF-")) return "pdf";
  if (ext === "ofx" || ext === "qfx" || looksLikeOfx(text)) return "ofx";
  if (ext === "csv" || text.includes(",")) return "csv";
  return null;
}

export interface ParsedFile {
  format: ImportFormat;
  csv?: CsvTable;
  ofx?: OfxStatement;
  pdf?: PdfStatement;
  /** A PDF's text lines, kept in memory only, to read it again as a card if one is picked. */
  pdfLines?: string[];
  rowCount: number;
}

/** A PDF statement (fast-follow 2): bytes, not text; the text layer is read on the device. */
export async function parsePdfFile(bytes: Uint8Array): Promise<ParsedFile> {
  const pdfLines = await extractLines(bytes);
  const pdf = await parsePdfLines(pdfLines, parseAmount);
  return { format: "pdf", pdf, pdfLines, rowCount: pdf.rows.length };
}

/**
 * What a picked file is (November 16, 2026): a statement of transactions to import, or a
 * document with a total for Net worth (an investment account, a loan or mortgage). A document
 * with a total is read as one even when it also lists activity, so a brokerage statement's
 * dividends never become spending.
 */
export type ReadFile = { parsed: ParsedFile } | { total: DocumentTotal };

export async function readPdfForImport(bytes: Uint8Array): Promise<ReadFile> {
  const pdfLines = await extractLines(bytes);
  const total = await readDocumentTotal(pdfLines, parseAmount);
  if (total) return { total };
  const pdf = await parsePdfLines(pdfLines, parseAmount);
  return { parsed: { format: "pdf", pdf, pdfLines, rowCount: pdf.rows.length } };
}

export async function readTextForImport(name: string, text: string): Promise<ReadFile> {
  const parsed = await parseFile(name, text);
  if (parsed.csv) {
    const total = await readCsvTotal(parsed.csv.headers, parsed.csv.rows, parseAmount);
    if (total) return { total };
  }
  return { parsed };
}

/**
 * The PDF read for the account it goes into (invariant 39): a statement the header didn't mark as
 * a card, going into a credit-card account, is read again as one, so its purchases are money out
 * and its balance is owed.
 */
export async function pdfForAccount(
  parsed: ParsedFile,
  accountType: string,
): Promise<PdfStatement | undefined> {
  const pdf = parsed.pdf;
  if (!pdf || accountType !== "credit_card" || pdf.account.type === "credit_card") return pdf;
  if (!parsed.pdfLines) return pdf;
  return parsePdfLines(parsed.pdfLines, parseAmount, { card: true });
}

export async function parseFile(name: string, text: string): Promise<ParsedFile> {
  const format = detectFormat(name, text);
  if (format === "ofx") {
    const ofx = await parseOfx(text, parseAmount);
    return { format, ofx, rowCount: ofx.rows.length };
  }
  if (format === "csv") {
    const csv = parseCsv(text);
    return { format, csv, rowCount: csv.rows.length };
  }
  throw new Error("unsupported_format");
}

export async function mappingFor(
  db: StackdDb,
  accountId: string,
  table: CsvTable,
): Promise<{ mapping: CsvMapping; remembered: boolean }> {
  const saved = await db.csv_mappings.get(accountId);
  if (
    saved &&
    saved.mapping.date < table.headers.length &&
    saved.mapping.description < table.headers.length
  ) {
    return { mapping: saved.mapping, remembered: true };
  }
  return { mapping: guessMapping(table), remembered: false };
}

export interface PreparedRow extends MappedRow {
  direction: Direction;
  abs_cents: number;
  fingerprint: string;
  clean_description: string;
  /** One merchant, one key (`fingerprint.row`): saved names are found by it. */
  merchant_key?: string;
  category_id: string | null;
  matched_by: "user" | "keyword" | null;
  is_transfer_hint: boolean;
  duplicate: boolean;
  /** An existing entry in another account that looks like the other side of this transfer. */
  match: {
    entry_id: string;
    account_id: string;
    amount_cents: number;
    direction: Direction;
    days_apart: number;
  } | null;
}

export interface Prepared {
  rows: PreparedRow[];
  found: number;
  fresh: number;
  duplicates: number;
  categorized: number;
  uncategorized: number;
  ending_balance: { cents: number; as_of: string } | null;
}

export interface Categorized {
  category_id: string | null;
  matched_by: "user" | "keyword" | null;
  /** The rule's or keyword's text that won (RULES_VERSION 0.56.0); "Sorted by the word …". */
  matched_word?: string | null;
  is_transfer_hint: boolean;
}

/**
 * The categoriser every money-in path shares (imports, linked sync): the user's own rules, then
 * the keyword table. Nothing is guessed (owner decision, October 28, 2026: no AI in the code);
 * a description neither matches stays uncategorized for the person to sort.
 */
export async function loadCategorizer(
  db: StackdDb,
): Promise<(description: string, direction: Direction) => Promise<Categorized>> {
  const userRules = (await db.merchant_rules.toArray()).map((r) => ({
    match: r.match,
    category_id: r.category_id,
  }));
  return async (description, direction) =>
    engine.call<Categorized>("categorize.match", {
      description,
      direction,
      user_rules: userRules,
      keywords,
    });
}

/**
 * Which way a file lists its rows (invariant 40): "asc" oldest first, "desc" newest first, null
 * when it can't tell. A running balance decides first (each row's balance is the one before plus
 * its amount when oldest first, the one after plus the row's own amount when newest first), so
 * rows on one day are told apart too; else the first and last rows' dates.
 */
function fileOrder(mapped: MappedRow[]): "asc" | "desc" | null {
  const rows = [...mapped].sort((a, b) => a.row - b.row);
  let asc = 0;
  let desc = 0;
  for (let i = 1; i < rows.length; i++) {
    const before = rows[i - 1] as MappedRow;
    const here = rows[i] as MappedRow;
    if (before.balance_cents === null || here.balance_cents === null) continue;
    if (here.balance_cents === before.balance_cents + here.amount_cents) asc += 1;
    if (before.balance_cents === here.balance_cents + before.amount_cents) desc += 1;
  }
  if (asc !== desc) return asc > desc ? "asc" : "desc";
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return null;
  const c = compareText(first.date, last.date);
  return c < 0 ? "asc" : c > 0 ? "desc" : null;
}

/** The balance after the file's true last row: its latest day, the row listed last on it. */
function endingFromRows(mapped: MappedRow[]): Prepared["ending_balance"] {
  const order = fileOrder(mapped);
  const withBalance = mapped
    .filter((r) => r.balance_cents !== null)
    .sort(
      (a, b) => compareText(b.date, a.date) || (order === "asc" ? b.row - a.row : a.row - b.row),
    );
  const latest = withBalance[0];
  return latest && latest.balance_cents !== null
    ? { cents: latest.balance_cents, as_of: latest.date }
    : null;
}

/** Fingerprint, dedupe and categorise. Identical rows within one file get a numbered suffix. */
export async function prepareRows(
  db: StackdDb,
  accountId: string,
  mapped: MappedRow[],
  ledger: OfxStatement["ledger"] = null,
): Promise<Prepared> {
  const categorize = await loadCategorizer(db);
  const seen = new Map<string, number>();
  const rows: PreparedRow[] = [];
  // Rows the bank sync already wrote into this account (invariant 48): a linked row's fingerprint
  // comes from the bank's own name, so the file's row is matched by day, amount and direction,
  // one file row to one synced row, as a sync adopts an earlier upload.
  const linked = (await db.entries.where("account_id").equals(accountId).toArray()).filter(
    (e) => Boolean(e.provider_txn_id) && !e.split_parent_id,
  );
  const taken = new Set<string>();
  for (const row of mapped) {
    const direction: Direction = row.amount_cents < 0 ? "out" : "in";
    const fp = await engine.call<{
      fingerprint: string;
      clean_description: string;
      merchant_key: string;
    }>("fingerprint.row", {
      account_id: accountId,
      date: row.date,
      amount_cents: row.amount_cents,
      description: row.description,
    });
    const n = (seen.get(fp.fingerprint) ?? 0) + 1;
    seen.set(fp.fingerprint, n);
    const fingerprint = n === 1 ? fp.fingerprint : `${fp.fingerprint}-${n}`;
    const same = await db.entries
      .where("[account_id+fingerprint]")
      .equals([accountId, fingerprint])
      .first();
    if (same) taken.add(same.id);
    const synced = same
      ? undefined
      : linked.find(
          (e) =>
            !taken.has(e.id) &&
            e.date === row.date &&
            e.amount_cents === Math.abs(row.amount_cents) &&
            e.direction === direction,
        );
    if (synced) taken.add(synced.id);
    const duplicate = Boolean(same || synced);
    const cat = await categorize(row.description, direction);
    rows.push({
      ...row,
      direction,
      abs_cents: Math.abs(row.amount_cents),
      fingerprint,
      clean_description: fp.clean_description,
      merchant_key: fp.merchant_key,
      category_id: cat.category_id,
      matched_by: cat.matched_by,
      is_transfer_hint: cat.is_transfer_hint,
      duplicate,
      match: null,
    });
  }
  const fresh = rows.filter((r) => !r.duplicate);
  await attachTransferMatches(db, accountId, fresh);
  let ending: Prepared["ending_balance"] = ledger
    ? { cents: ledger.cents, as_of: ledger.as_of }
    : null;
  if (!ending) ending = endingFromRows(mapped);
  return {
    rows,
    found: rows.length,
    fresh: fresh.length,
    duplicates: rows.length - fresh.length,
    categorized: fresh.filter((r) => r.category_id !== null && !r.is_transfer_hint).length,
    uncategorized: fresh.filter((r) => r.category_id === null && !r.is_transfer_hint).length,
    ending_balance: ending,
  };
}

/** cashflow.match_transfers over the new rows plus existing entries in other accounts nearby. */
async function attachTransferMatches(
  db: StackdDb,
  accountId: string,
  fresh: PreparedRow[],
): Promise<void> {
  if (fresh.length === 0) return;
  const dates = fresh.map((r) => r.date).sort();
  const lo = addDaysIso(dates[0] as string, -5);
  const hi = addDaysIso(dates[dates.length - 1] as string, 5);
  const parents = await splitParents(db);
  const others = (await db.entries.where("date").between(lo, hi, true, true).toArray()).filter(
    (e) => e.account_id !== accountId && isTransferCandidate(e, parents),
  );
  const candidates: RuleEntry[] = [
    ...fresh.map((r) => ({
      id: `row:${r.fingerprint}`,
      date: r.date,
      amount_cents: r.abs_cents,
      direction: r.direction,
      is_transfer: false,
      category_id: null,
      category_kind: null,
      account_id: accountId,
    })),
    ...others.map((e) => ({
      id: e.id,
      date: e.date,
      amount_cents: e.amount_cents,
      direction: e.direction,
      is_transfer: false,
      category_id: null,
      category_kind: null,
      account_id: e.account_id,
    })),
  ];
  const byId = new Map(others.map((e) => [e.id, e]));
  const byFingerprint = new Map(fresh.map((r) => [`row:${r.fingerprint}`, r]));
  for (const pair of await matchTransfers(candidates)) {
    const rowSide = byFingerprint.get(pair.out_id) ?? byFingerprint.get(pair.in_id);
    const otherId = byFingerprint.has(pair.out_id) ? pair.in_id : pair.out_id;
    const other = byId.get(otherId);
    if (!rowSide || !other) continue; // two rows of this file, or two existing entries: nothing to show
    rowSide.match = {
      entry_id: other.id,
      account_id: other.account_id,
      amount_cents: other.amount_cents,
      direction: other.direction,
      days_apart: pair.days_apart,
    };
  }
}

export interface CommitInput {
  account: Account;
  format: ImportFormat;
  fileName: string;
  prepared: Prepared;
  transfers: Set<string>; // fingerprints the user confirmed as transfers
  templateKey?: string | null; // PDF statements: which template read it
  mapping?: CsvMapping;
  rememberMapping?: boolean;
  file?: File | null;
  /** The file's SHA-256 (duplicates.fileSha256), kept to know the same file again. */
  fileSha?: string | null;
  keepFile?: boolean;
  period?: { start: string | null; end: string | null };
  /**
   * Switch to Qash (December 8, 2026): what another app already knew about a row, by its
   * fingerprint: the name the person saw there, the category they picked, their note and tags.
   * A `category_id` of null means "Not sorted" on purpose; left out, the categoriser's pick stays.
   */
  extras?: Map<string, RowExtras>;
  now?: Date;
}

export interface RowExtras {
  merchant?: string;
  category_id?: string | null;
  note?: string | null;
  tags?: string[];
}

/** One transaction: entries, the import record, the balance anchor, the mapping and the file copy. */
export async function commitImport(db: StackdDb, input: CommitInput): Promise<StatementImport> {
  const now = input.now ?? new Date();
  const stamp = now.toISOString();
  const importId = newId();
  const fresh = input.prepared.rows.filter((r) => !r.duplicate);
  const names = await savedNames(db);
  const entries: Entry[] = fresh.map((r) => {
    const x = input.extras?.get(r.fingerprint);
    const entry: Entry = {
      id: newId(),
      date: r.date,
      amount_cents: r.abs_cents,
      direction: r.direction,
      merchant:
        names.get(r.merchant_key ?? r.clean_description) ??
        (x?.merchant || r.description || (r.direction === "in" ? "Money in" : "Money out")),
      clean_description: r.clean_description,
      raw_description: r.description,
      category_id: input.transfers.has(r.fingerprint)
        ? null
        : x && x.category_id !== undefined
          ? x.category_id
          : r.category_id,
      account_id: input.account.id,
      source: "import",
      receipt_id: null,
      import_id: importId,
      fingerprint: r.fingerprint,
      is_transfer: input.transfers.has(r.fingerprint),
      transfer_pair_id: input.transfers.has(r.fingerprint) ? (r.match?.entry_id ?? null) : null,
      split_parent_id: null,
      is_recurring: false,
      created_at: stamp,
      updated_at: stamp,
    };
    if (x?.note) entry.note = x.note;
    if (x?.tags?.length) entry.tags = x.tags;
    return entry;
  });
  const dates = fresh.map((r) => r.date).sort();
  const record: StatementImport = {
    id: importId,
    account_id: input.account.id,
    format: input.format,
    template_key: input.templateKey ?? null,
    file_name: input.fileName,
    period_start: input.period?.start ?? dates[0] ?? null,
    period_end: input.period?.end ?? dates[dates.length - 1] ?? null,
    ending_balance_cents: input.prepared.ending_balance?.cents ?? null,
    rows_found: input.prepared.found,
    rows_added: entries.length,
    rows_skipped: input.prepared.duplicates,
    file_key: null,
    file_sha256: input.fileSha ?? null,
    status: "done",
    created_at: stamp,
  };
  await db.transaction(
    "rw",
    [db.entries, db.statement_imports, db.balance_anchors, db.csv_mappings, db.files],
    async () => {
      if (entries.length) await db.entries.bulkAdd(entries);
      // A confirmed transfer with a match marks the other side too, or that side would still
      // count as money in or out and skew Kept by the transfer's amount. Checked again as
      // stored now: the other side may have been split or paired since the preview.
      const parents = entries.some((e) => e.transfer_pair_id)
        ? await splitParents(db)
        : new Set<string>();
      for (const e of entries) {
        if (!e.transfer_pair_id) continue;
        const other = await db.entries.get(e.transfer_pair_id);
        if (!other || !isTransferCandidate(other, parents)) {
          await db.entries.update(e.id, { transfer_pair_id: null });
          continue;
        }
        await db.entries.put({
          ...other,
          is_transfer: true,
          category_id: null,
          transfer_pair_id: e.id,
          updated_at: stamp,
        });
      }
      if (input.prepared.ending_balance) {
        await db.balance_anchors.add({
          id: newId(),
          account_id: input.account.id,
          as_of: input.prepared.ending_balance.as_of,
          balance_cents: input.prepared.ending_balance.cents,
          source: "statement",
          created_at: stamp,
        });
      }
      if (input.mapping && input.rememberMapping) {
        await db.csv_mappings.put({
          account_id: input.account.id,
          mapping: input.mapping,
          updated_at: stamp,
        });
      }
      if (input.file && input.keepFile) {
        const stored = await storeFile(db, input.file, "statement", importId, now);
        record.file_key = stored.id;
      }
      await db.statement_imports.add(record);
    },
  );
  // Split rules (December 7, 2026): the new rows a rule names are split, never undoing the import.
  await applySplitRules(
    db,
    entries.map((e) => e.id),
  );
  // Store orders waiting for their charge (December 7, 2026): never undoing the import.
  await matchOrders(db).catch(() => 0);
  // Money in on a card: a payment, a refund, or asked; never income (invariant 143).
  const { settleCardIn, settleCardPayoffs, settleOldCardDebt } = await import(
    "../entries/transferRules.ts"
  );
  await settleCardIn(db).catch(() => []);
  await settleCardPayoffs(db).catch(() => []);
  await settleOldCardDebt(db).catch(() => []);
  return record;
}

export async function createAccount(
  db: StackdDb,
  label: string,
  type: AccountType,
  last4: string | null,
  institution: string | null = null,
  now: Date = new Date(),
): Promise<Account> {
  const account: Account = {
    id: newId(),
    label: label.trim(),
    type,
    last4,
    institution,
    currency: "USD",
    created_at: now.toISOString(),
  };
  await db.accounts.add(account);
  return account;
}
