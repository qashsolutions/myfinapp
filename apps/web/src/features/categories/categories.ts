/**
 * Your categories (docs/spec.md "Budgeting", October 20, 2026): add your own, rename any, move
 * any to another part of the budget, hide a built-in one, remove your own after moving what used
 * it. Names are tidied here; no money math, so nothing goes through the engine.
 */

import { recordDeletion } from "../../data/backup/snapshot.ts";
import type { Bucket, Category, StackdDb } from "../../data/db.ts";
import { compareText } from "../../lib/order.ts";
import { moveCategoryInRules, readSplitRules, SPLIT_RULES_KEY } from "../entries/splitRules.ts";
import { VIEWS_KEY } from "../money/views.ts";

export const NAME_MAX = 24;
/** Owner sign-off, October 27, 2026: enough for anyone's own list, few enough that the pickers stay usable. */
export const MAX_OWN = 40;

export type CategoryKind = Category["kind"];

export type NameProblem = "empty" | "too_long" | "taken";

/**
 * The name as a match key (owner, December 1, 2026: "any small case and mixed case is merged"):
 * spaces folded, case ignored, and a plural read as one ("-ies" as "-y", else one trailing "s"
 * past three letters), so "subscription" and "Subscriptions" are one name while "Gas" stays itself.
 */
function nameKey(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ").toLowerCase();
  if (name.length > 4 && name.endsWith("ies")) return `${name.slice(0, -3)}y`;
  return name.length > 3 && name.endsWith("s") ? name.slice(0, -1) : name;
}

/** Whether two category names read as the same one (invariant 127). */
export function sameName(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b);
}

/** Trims, folds runs of spaces, and checks the 1–24 characters and uniqueness within its kind. */
export function checkName(
  raw: string,
  kind: CategoryKind,
  existing: Category[],
  self?: string,
): { name: string } | { problem: NameProblem } {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return { problem: "empty" };
  if ([...name].length > NAME_MAX) return { problem: "too_long" };
  if (existing.some((c) => c.kind === kind && c.id !== self && sameName(c.name, name)))
    return { problem: "taken" };
  return { name };
}

export const NAME_PROBLEM: Record<NameProblem, string> = {
  empty: "Give it a name.",
  too_long: `Keep it to ${NAME_MAX} characters.`,
  taken: "You already have a category with that name.",
};

export const BUCKET_LABEL: Record<Bucket, string> = {
  need: "Needs",
  want: "Wants",
  save: "Save + pay down",
};

function currentMonth(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** Adds one of the person's own categories, last in its kind; joins zero-based budgets from this month. */
export async function createCategory(
  db: StackdDb,
  input: { name: string; kind: CategoryKind; bucket: Bucket | null },
  now: Date = new Date(),
): Promise<Category> {
  const all = await db.categories.toArray();
  const checked = checkName(input.name, input.kind, all);
  if ("problem" in checked) throw new Error(checked.problem);
  if (all.filter((c) => !c.is_default).length >= MAX_OWN) throw new Error("too_many");
  const sort = Math.max(0, ...all.filter((c) => c.kind === input.kind).map((c) => c.sort)) + 10;
  const category: Category = {
    id: crypto.randomUUID(),
    name: checked.name,
    kind: input.kind,
    bucket: input.kind === "expense" ? (input.bucket ?? "want") : null,
    is_default: false,
    sort,
    updated_at: now.toISOString(),
  };
  await db.transaction("rw", db.categories, db.budgets, db.budget_lines, async () => {
    await db.categories.add(category);
    if (category.kind !== "expense") return;
    const month = currentMonth(now);
    const budgets = (await db.budgets.toArray()).filter(
      (b) => b.method === "zero_based" && b.month >= month,
    );
    await db.budget_lines.bulkAdd(
      budgets.map((b) => ({
        id: crypto.randomUUID(),
        budget_id: b.id,
        category_id: category.id,
        planned_cents: 0,
      })),
    );
  });
  return category;
}

export async function updateCategory(
  db: StackdDb,
  id: string,
  changes: { name?: string; bucket?: Bucket; hidden?: boolean },
  now: Date = new Date(),
): Promise<void> {
  const current = await db.categories.get(id);
  if (!current) return;
  const patch: Partial<Category> = { updated_at: now.toISOString() };
  if (changes.name !== undefined) {
    const checked = checkName(changes.name, current.kind, await db.categories.toArray(), id);
    if ("problem" in checked) throw new Error(checked.problem);
    patch.name = checked.name;
  }
  if (changes.bucket !== undefined && current.kind === "expense") patch.bucket = changes.bucket;
  if (changes.hidden !== undefined && current.is_default) patch.hidden = changes.hidden;
  await db.categories.update(id, patch);
}

/** How many entries use each category, for the list and the remove sheet. */
export async function usageCounts(db: StackdDb): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  await db.entries.each((e) => {
    if (e.category_id) counts.set(e.category_id, (counts.get(e.category_id) ?? 0) + 1);
  });
  return counts;
}

/**
 * Removes one of the person's own categories. Its entries, category rules, plan lines and
 * spend-less goals move to `moveTo` first (a plan line's amount adds to the target's line in the
 * same month), so no total changes except which category it shows under.
 */
export async function removeCategory(
  db: StackdDb,
  id: string,
  moveTo: string,
  now: Date = new Date(),
): Promise<void> {
  const stamp = now.toISOString();
  await db.transaction(
    "rw",
    [
      db.categories,
      db.entries,
      db.merchant_rules,
      db.budget_lines,
      db.goals,
      db.tombstones,
      db.settings,
    ],
    async () => {
      const source = await db.categories.get(id);
      const target = await db.categories.get(moveTo);
      if (!source || source.is_default || !target || target.id === id) throw new Error("invalid");
      if (target.kind !== source.kind) throw new Error("invalid");
      await db.entries
        .where("category_id")
        .equals(id)
        .modify({ category_id: moveTo, updated_at: stamp });
      const merchantRules = await db.merchant_rules.where("category_id").equals(id).toArray();
      for (const r of merchantRules) await db.merchant_rules.update(r.id, { category_id: moveTo });
      const lines = await db.budget_lines.toArray();
      const gone: string[] = [];
      for (const line of lines.filter((l) => l.category_id === id)) {
        const into = lines.find((l) => l.budget_id === line.budget_id && l.category_id === moveTo);
        if (into) {
          await db.budget_lines.update(into.id, {
            planned_cents: into.planned_cents + line.planned_cents,
          });
          await db.budget_lines.delete(line.id);
          gone.push(line.id);
        } else {
          await db.budget_lines.update(line.id, { category_id: moveTo });
        }
      }
      await db.goals
        .filter((g) => g.category_id === id)
        .modify({ category_id: moveTo, label: target.name, updated_at: stamp });
      // Split rules and saved views name categories too (December 7, 2026).
      const rules = readSplitRules((await db.settings.get(SPLIT_RULES_KEY))?.value);
      if (rules.some((r) => [...r.fixed, ...r.percents].some((p) => p.category_id === id)))
        await db.settings.put({
          key: SPLIT_RULES_KEY,
          value: moveCategoryInRules(rules, id, moveTo),
          updated_at: stamp,
        });
      const views = (await db.settings.get(VIEWS_KEY))?.value;
      if (Array.isArray(views) && views.some((v) => v?.category_id === id))
        await db.settings.put({
          key: VIEWS_KEY,
          value: views.map((v) => (v?.category_id === id ? { ...v, category_id: moveTo } : v)),
          updated_at: stamp,
        });
      await db.categories.delete(id);
      await recordDeletion(db, "budget_lines", gone, now);
      await recordDeletion(db, "categories", [id], now);
    },
  );
}

/**
 * One category per name (invariant 127): the person's own categories that read as the same name
 * as another in the same kind move into it, a built-in one first, else the one listed first.
 * Everything that used them moves with them (`removeCategory`). Returns how many were merged.
 */
export async function mergeSameNames(db: StackdDb, now: Date = new Date()): Promise<number> {
  const all = await db.categories.toArray();
  const order = [...all].sort(
    (a, b) =>
      Number(b.is_default) - Number(a.is_default) || a.sort - b.sort || compareText(a.id, b.id),
  );
  const keepers = new Map<string, Category>();
  let merged = 0;
  for (const c of order) {
    const key = `${c.kind}:${nameKey(c.name)}`;
    const keep = keepers.get(key);
    if (!keep) {
      keepers.set(key, c);
      continue;
    }
    if (c.is_default) continue;
    // A look-alike still in use keeps its keeper in the pickers.
    if (keep.hidden && !c.hidden) {
      await db.categories.update(keep.id, { hidden: false, updated_at: now.toISOString() });
      keep.hidden = false;
    }
    await removeCategory(db, c.id, keep.id, now);
    merged += 1;
  }
  return merged;
}
