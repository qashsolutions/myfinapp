/**
 * Bringing another app's rows into Qash (Switch to Qash, December 8, 2026), free of React so tests
 * can drive it. Each account goes through the statement import's own path: `prepareRows`
 * (fingerprints, the categoriser, duplicates against what's here and against the bank's linked
 * rows) and `commitImport` (one transaction per account, one `statement_imports` row each). Nothing
 * here touches the network.
 */

import type { Account, AccountType, Category, Direction, StackdDb } from "../../data/db.ts";
import { maskFileName } from "../../importers/masking.ts";
import { compareText } from "../../lib/order.ts";
import { createCategory, MAX_OWN, NAME_MAX, sameName } from "../categories/categories.ts";
import {
  commitImport,
  createAccount,
  loadCategorizer,
  prepareRows,
  type RowExtras,
} from "../imports/importFlow.ts";
import { type SwitchSourceId, sourceOf } from "./sources.ts";
import { cutChars, type ReadResult, type SkipReason, type SwitchRow } from "./switchRead.ts";

/** Case, spaces and accents folded: "Café " and "cafe" are one name. */
export function foldName(name: string): string {
  return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** An account's type from the words in its name; the person can change it. */
export function guessAccountType(name: string): AccountType {
  const n = foldName(name);
  if (/\b(credit|card|visa|mastercard|amex|discover)\b/.test(n)) return "credit_card";
  if (/\bsavings?\b/.test(n)) return "savings";
  if (/\b(cash|wallet)\b/.test(n)) return "cash";
  return "checking";
}

export const ACCOUNT_NAME_MAX = 40;

export interface SourceAccount {
  /** The name in the file; "" when the file has no account column. */
  name: string;
  count: number;
}

/** The file's accounts in the order they first appear, with how many rows each holds. */
export function sourceAccounts(read: ReadResult): SourceAccount[] {
  const counts = new Map<string, number>();
  for (const r of read.rows) counts.set(r.account, (counts.get(r.account) ?? 0) + 1);
  for (const s of read.starts) if (!counts.has(s.account)) counts.set(s.account, 0);
  return [...counts].map(([name, count]) => ({ name, count }));
}

/** An account already here with the same name, ignoring case and accents. */
export function sameAccount(name: string, accounts: Account[]): Account | undefined {
  const key = foldName(name);
  return key ? accounts.find((a) => foldName(a.label) === key) : undefined;
}

export type AccountTarget =
  | { kind: "existing"; id: string }
  | { kind: "new"; label: string; type: AccountType }
  | { kind: "skip" };

export interface SourceCategory {
  name: string;
  count: number;
  direction: Direction;
  /** Ours with the same name, ignoring case, accents and a plural. */
  exact: string | null;
  /** The keyword table's pick for the name, when there is no exact match. */
  suggestion: string | null;
}

/** "new" makes the person's own category; "none" leaves the rows Not sorted. */
export type CategoryChoice = string | "new" | "none";

/** Our category with the same name, of the kind the rows' money goes (spending or income). */
export function exactCategory(
  name: string,
  direction: Direction,
  categories: Category[],
): Category | undefined {
  const kind = direction === "in" ? "income" : "expense";
  const folded = foldName(name);
  const same = categories.filter((c) => sameName(foldName(c.name), folded));
  return same.find((c) => c.kind === kind) ?? same[0];
}

/** The file's categories (transfers left out), each with its match or suggestion. */
export async function sourceCategories(db: StackdDb, rows: SwitchRow[]): Promise<SourceCategory[]> {
  const tally = new Map<string, { count: number; out: number }>();
  for (const r of rows) {
    if (r.transfer || !r.category) continue;
    const t = tally.get(r.category) ?? { count: 0, out: 0 };
    t.count += 1;
    if (r.amount_cents < 0) t.out += 1;
    tally.set(r.category, t);
  }
  const categories = await db.categories.toArray();
  const categorize = await loadCategorizer(db);
  const out: SourceCategory[] = [];
  for (const [name, t] of tally) {
    const direction: Direction = t.out * 2 >= t.count ? "out" : "in";
    const exact = exactCategory(name, direction, categories);
    const suggestion = exact ? null : (await categorize(name, direction)).category_id;
    out.push({ name, count: t.count, direction, exact: exact?.id ?? null, suggestion });
  }
  return out.sort((a, b) => b.count - a.count || compareText(a.name, b.name));
}

/** How many of the person's own categories the choices would add, and whether that fits. */
export function newCategoryRoom(
  choices: Map<string, CategoryChoice>,
  categories: Category[],
): { adding: number; room: number } {
  const own = categories.filter((c) => !c.is_default).length;
  const adding = [...choices.values()].filter((c) => c === "new").length;
  return { adding, room: Math.max(0, MAX_OWN - own) };
}

export interface AccountReport {
  label: string;
  added: number;
  /** Already in Qash: the same row from an earlier import, or the bank's own row. */
  already: number;
  /** Dated where the bank link already brings this account's history. */
  linked: number;
  transfers: number;
  splits: number;
  balance: boolean;
}

export interface SwitchReport {
  accounts: AccountReport[];
  added: number;
  categoriesCreated: number;
  categoriesMapped: number;
  skipped: Record<SkipReason | "left_out", number>;
  keptFile: boolean;
  /** The newest month with a new row, for Money in & out. */
  newestMonth: string | null;
}

export interface SwitchInput {
  source: SwitchSourceId;
  read: ReadResult;
  accounts: Map<string, AccountTarget>;
  categories: Map<string, CategoryChoice>;
  file: File | null;
  fileSha: string | null;
  keepFile: boolean;
  now?: Date;
}

/** Bring the rows in: new categories and accounts first, then each account in its own transaction. */
export async function runSwitch(db: StackdDb, input: SwitchInput): Promise<SwitchReport> {
  const now = input.now ?? new Date();
  const { read } = input;
  const skipped: SwitchReport["skipped"] = { date: 0, amount: 0, zero: 0, left_out: 0 };
  for (const s of read.skipped) skipped[s.reason] += 1;

  // Categories: the person's own first, so rows can point at them.
  const categoryOf = new Map<string, string | null>();
  let created = 0;
  let mapped = 0;
  const directions = new Map<string, Direction>();
  for (const r of read.rows)
    if (r.category && !directions.has(r.category))
      directions.set(r.category, r.amount_cents < 0 ? "out" : "in");
  for (const [name, choice] of input.categories) {
    if (choice === "none") {
      categoryOf.set(name, null);
      continue;
    }
    if (choice !== "new") {
      categoryOf.set(name, choice);
      mapped += 1;
      continue;
    }
    const all = await db.categories.toArray();
    const direction = directions.get(name) ?? "out";
    const label = cutChars(name.trim().replace(/\s+/g, " "), NAME_MAX);
    const there = exactCategory(label, direction, all);
    if (there) {
      categoryOf.set(name, there.id);
      mapped += 1;
      continue;
    }
    const made = await createCategory(
      db,
      { name: label, kind: direction === "in" ? "income" : "expense", bucket: "want" },
      now,
    );
    categoryOf.set(name, made.id);
    created += 1;
  }

  const reports: AccountReport[] = [];
  let keptFile = false;
  let newest = "";
  const sourceName = sourceOf(input.source).name;
  const fileName = `${sourceName} export${input.file ? ` · ${maskFileName(input.file.name)}` : ""}`;
  for (const { name } of sourceAccounts(read)) {
    const target = input.accounts.get(name) ?? { kind: "skip" };
    const rows = read.rows.filter((r) => r.account === name);
    if (target.kind === "skip") {
      skipped.left_out += rows.length;
      continue;
    }
    const account: Account | undefined =
      target.kind === "existing"
        ? await db.accounts.get(target.id)
        : await createAccount(
            db,
            cutChars(target.label.trim() || sourceName, ACCOUNT_NAME_MAX),
            target.type,
            null,
            null,
            now,
          );
    if (!account) {
      skipped.left_out += rows.length;
      continue;
    }
    // History the bank link already brings is never added twice (invariants 48 and 106): rows
    // from the first linked day on are left out; earlier ones still meet prepareRows' checks.
    const linkedDates = (await db.entries.where("account_id").equals(account.id).toArray())
      .filter((e) => Boolean(e.provider_txn_id))
      .map((e) => e.date)
      .sort(compareText);
    const linkedFrom = linkedDates[0] ?? null;
    const take = linkedFrom ? rows.filter((r) => compareText(r.date, linkedFrom) < 0) : rows;
    const linked = rows.length - take.length;
    const prepared = await prepareRows(
      db,
      account.id,
      take.map((r) => ({
        row: r.row,
        date: r.date,
        description: r.bank,
        amount_cents: r.amount_cents,
        balance_cents: null,
      })),
    );
    // A starting balance is the account's balance on that day, unless it's here already.
    const start = read.starts.find((s) => s.account === name);
    prepared.ending_balance = null;
    if (start) {
      const anchors = await db.balance_anchors.where("account_id").equals(account.id).toArray();
      if (!anchors.some((a) => a.as_of === start.date && a.balance_cents === start.cents))
        prepared.ending_balance = { cents: start.cents, as_of: start.date };
    }
    const transfers = new Set<string>();
    const extras = new Map<string, RowExtras>();
    let transferCount = 0;
    let splits = 0;
    prepared.rows.forEach((p, i) => {
      const r = take[i] as SwitchRow;
      if (p.duplicate) return;
      if (r.transfer || p.is_transfer_hint) {
        transfers.add(p.fingerprint);
        transferCount += 1;
      }
      if (r.split) splits += 1;
      if (compareText(p.date, newest) > 0) newest = p.date;
      const x: RowExtras = {};
      if (r.name) x.merchant = r.name;
      if (r.category && categoryOf.has(r.category))
        x.category_id = categoryOf.get(r.category) ?? null;
      if (r.note) x.note = r.note;
      if (r.tags.length) x.tags = r.tags;
      extras.set(p.fingerprint, x);
    });
    if (prepared.fresh > 0 || prepared.ending_balance) {
      const keep = input.keepFile && !keptFile;
      await commitImport(db, {
        account,
        format: "csv",
        fileName,
        templateKey: `switch:${input.source}`,
        prepared,
        transfers,
        extras,
        file: input.file,
        fileSha: input.fileSha,
        keepFile: keep,
        now,
      });
      if (keep && input.file) keptFile = true;
    }
    reports.push({
      label: account.label,
      added: prepared.fresh,
      already: prepared.duplicates,
      linked,
      transfers: transferCount,
      splits,
      balance: prepared.ending_balance !== null,
    });
  }
  return {
    accounts: reports,
    added: reports.reduce((n, a) => n + a.added, 0),
    categoriesCreated: created,
    categoriesMapped: mapped,
    skipped,
    keptFile,
    newestMonth: newest ? newest.slice(0, 7) : null,
  };
}
