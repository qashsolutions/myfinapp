import { bankText, type Entry, newId, type StackdDb } from "../../data/db.ts";
import { merchantKey, merchantKeys, splitShare } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { splitByCategory } from "./itemSplit.ts";

/**
 * Split rules (owner, December 7, 2026, after Monarch's November update): "always split this
 * merchant" with fixed amounts first and the rest by percent: $20 to Dining, the rest 60 / 40.
 * Kept in `settings` (synced, exported), applied to new rows from imports and linked syncs and,
 * when asked, to earlier ones. The percent part goes through `splits.share`, so the parts add
 * up to the charge to the cent; the charge keeps one category's share as a hand split does.
 */
export const SPLIT_RULES_KEY = "entries.split_rules";

export interface SplitRule {
  id: string;
  /** The merchant key of the bank's text (`fingerprint.merchant_key`). */
  match: string;
  /** What people read: the merchant as it was named when the rule was made. */
  label: string;
  fixed: Array<{ category_id: string; cents: number }>;
  /** Basis points adding up to 10000, or empty (the rest stays with the charge's category). */
  percents: Array<{ category_id: string; bps: number }>;
  created_at: string;
}

function isRule(v: unknown): v is SplitRule {
  const r = v as SplitRule;
  return (
    !!r &&
    typeof r === "object" &&
    typeof r.id === "string" &&
    typeof r.match === "string" &&
    typeof r.label === "string" &&
    Array.isArray(r.fixed) &&
    r.fixed.every((f) => typeof f?.category_id === "string" && Number.isSafeInteger(f.cents)) &&
    Array.isArray(r.percents) &&
    r.percents.every((p) => typeof p?.category_id === "string" && Number.isSafeInteger(p.bps))
  );
}

export function readSplitRules(raw: unknown): SplitRule[] {
  return Array.isArray(raw) ? raw.filter(isRule) : [];
}

export async function splitRules(db: StackdDb): Promise<SplitRule[]> {
  return readSplitRules((await db.settings.get(SPLIT_RULES_KEY))?.value);
}

async function saveAll(db: StackdDb, rules: SplitRule[]): Promise<void> {
  await db.settings.put({
    key: SPLIT_RULES_KEY,
    value: rules,
    updated_at: new Date().toISOString(),
  });
}

/** What is wrong with a rule's lines, first in form order, or null. */
export function ruleProblem(rule: Pick<SplitRule, "fixed" | "percents">): string | null {
  if (rule.fixed.length + rule.percents.length === 0) return "Add a part.";
  if (rule.fixed.some((f) => f.cents <= 0)) return "Each amount must be above zero.";
  if (rule.percents.some((p) => p.bps <= 0)) return "Each percent must be above zero.";
  const sum = rule.percents.reduce((s, p) => s + p.bps, 0);
  if (rule.percents.length && sum !== 10000) return "The percents must add up to 100.";
  const seen = new Set<string>();
  for (const id of rule.percents.map((p) => p.category_id)) {
    if (seen.has(id)) return "Each category once in the percents.";
    seen.add(id);
  }
  return null;
}

/** One rule per merchant: a new one for the same merchant replaces it. */
export async function saveSplitRule(
  db: StackdDb,
  entry: Pick<Entry, "merchant" | "clean_description">,
  lines: Pick<SplitRule, "fixed" | "percents">,
): Promise<SplitRule> {
  const match = await merchantKey(bankText(entry));
  const rule: SplitRule = {
    id: newId(),
    match,
    label: entry.merchant,
    fixed: lines.fixed,
    percents: lines.percents,
    created_at: new Date().toISOString(),
  };
  await saveAll(db, [...(await splitRules(db)).filter((r) => r.match !== match), rule]);
  return rule;
}

/**
 * A category removed into another (`removeCategory`): every rule's parts move with it; two
 * percent parts that land in one category become one, so they still add up to 100.
 */
export function moveCategoryInRules(rules: SplitRule[], from: string, to: string): SplitRule[] {
  return rules.map((r) => {
    const percents: SplitRule["percents"] = [];
    for (const p of r.percents) {
      const id = p.category_id === from ? to : p.category_id;
      const same = percents.find((q) => q.category_id === id);
      if (same) same.bps += p.bps;
      else percents.push({ category_id: id, bps: p.bps });
    }
    return {
      ...r,
      fixed: r.fixed.map((f) => (f.category_id === from ? { ...f, category_id: to } : f)),
      percents,
    };
  });
}

export async function removeSplitRule(db: StackdDb, id: string): Promise<void> {
  await saveAll(
    db,
    (await splitRules(db)).filter((r) => r.id !== id),
  );
}

/**
 * Each category's share of a charge under a rule: the fixed amounts, then the rest by percent
 * (the leftover cent to the first), or the rest to the charge's own category. Null when the
 * fixed amounts are more than the charge: the rule leaves that one alone.
 */
export async function sharesFor(
  rule: Pick<SplitRule, "fixed" | "percents">,
  amountCents: number,
  ownCategory: string,
): Promise<Map<string, number> | null> {
  const fixed = rule.fixed.reduce((s, f) => s + f.cents, 0);
  if (fixed > amountCents) return null;
  const shares = new Map<string, number>();
  const add = (id: string, cents: number) => shares.set(id, (shares.get(id) ?? 0) + cents);
  for (const f of rule.fixed) add(f.category_id, f.cents);
  const rest = amountCents - fixed;
  if (rest > 0) {
    if (rule.percents.length) {
      const people = rule.percents.map((p) => p.category_id);
      const { parts } = await splitShare(
        rest,
        "percent",
        people,
        people[0] as string,
        Object.fromEntries(rule.percents.map((p) => [p.category_id, p.bps])),
      );
      for (const p of parts) add(p.person, p.cents);
    } else add(ownCategory, rest);
  }
  return shares;
}

/** Whether a rule may touch an entry: a whole charge out, not a transfer, settled, not split. */
function splittable(e: Entry, hasParts: Set<string>): boolean {
  return (
    e.direction === "out" &&
    !e.is_transfer &&
    !e.split_parent_id &&
    !e.pending &&
    !e.split_bill &&
    !hasParts.has(e.id)
  );
}

/** The entries a rule would split now (Also split the earlier ones), newest first. */
export async function entriesFor(db: StackdDb, rule: SplitRule): Promise<Entry[]> {
  const all = await db.entries.toArray();
  const hasParts = new Set(all.flatMap((e) => (e.split_parent_id ? [e.split_parent_id] : [])));
  const candidates = all.filter((e) => splittable(e, hasParts));
  const keys = await merchantKeys(candidates.map(bankText));
  return candidates
    .filter((e) => keys.get(bankText(e)) === rule.match)
    .sort((a, b) => compareText(b.date, a.date) || compareText(a.id, b.id));
}

/** Split one entry by a rule; false when the rule doesn't fit it. */
export async function applyRule(db: StackdDb, rule: SplitRule, entry: Entry): Promise<boolean> {
  const shares = await sharesFor(rule, entry.amount_cents, entry.category_id ?? "");
  if (!shares || shares.size < 2) return false;
  await splitByCategory(db, entry, shares);
  return true;
}

/**
 * New rows from an import or a linked sync: each one a rule names is split. Never throws, so an
 * import or a sync is never undone by a rule.
 */
export async function applySplitRules(db: StackdDb, ids: string[]): Promise<number> {
  try {
    if (ids.length === 0) return 0;
    const rules = await splitRules(db);
    if (rules.length === 0) return 0;
    const byMatch = new Map(rules.map((r) => [r.match, r]));
    const rows = (await db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
    const wanted = new Set(ids);
    const parentIds = new Set(
      (
        await db.entries
          .filter((p) => !!p.split_parent_id && wanted.has(p.split_parent_id))
          .toArray()
      ).map((p) => p.split_parent_id as string),
    );
    const fresh = rows.filter((e) => splittable(e, parentIds));
    const keys = await merchantKeys(fresh.map(bankText));
    let n = 0;
    for (const e of fresh) {
      const rule = byMatch.get(keys.get(bankText(e)) ?? "");
      if (rule && (await applyRule(db, rule, e))) n += 1;
    }
    return n;
  } catch {
    // A rule never undoes an import or a sync; the rows stay whole and can be split by hand.
    return 0;
  }
}
