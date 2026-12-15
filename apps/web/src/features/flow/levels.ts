import type { Category } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { partOfCategory } from "../four/four.ts";
import type { FlowTone } from "./flow.ts";

/**
 * Money flow in three columns (owner, December 5, 2026, after Monarch's cash-flow report): what
 * came in → Needs, Wants, Not sorted, Saved and Left over → each need and want category (the
 * biggest three each, the rest as one). Every amount is one of the month totals' own figures,
 * only grouped; both edges of every column add up to the same total.
 */
interface LevelNode {
  key: string;
  label: string;
  cents: number;
  tone: FlowTone;
  categoryId?: string | null;
}

export interface LevelLink {
  from: string;
  to: string;
  cents: number;
}

export interface Levels {
  columns: [LevelNode[], LevelNode[], LevelNode[]];
  links: LevelLink[];
  total: number;
}

const PER_BUCKET = 3;

export function buildLevels(
  totals: Pick<MonthTotals, "in_cents" | "out_cents" | "by_category">,
  categories: Map<string, Category>,
  /** "four": Fixed, Guilt-free, Investing, Savings and Not sorted, as Home's four read them. */
  grouping: "buckets" | "four" = "buckets",
): Levels | null {
  if (totals.in_cents <= 0) return null;
  const bucketOf = (id: string | null) => (id ? (categories.get(id)?.bucket ?? null) : null);
  const name = (id: string | null) =>
    id ? (categories.get(id)?.name ?? "Uncategorized") : "Uncategorized";
  const rows = totals.by_category
    .filter((r) => r.out_cents > 0)
    .sort(
      (a, b) => b.out_cents - a.out_cents || compareText(a.category_id ?? "", b.category_id ?? ""),
    );
  const sum = (list: typeof rows) => list.reduce((s, r) => s + r.out_cents, 0);
  const partOf = (id: string | null) => partOfCategory(id ? categories.get(id) : undefined);
  const four = grouping === "four";
  const need = rows.filter((r) =>
    four ? partOf(r.category_id) === "fixed" : bucketOf(r.category_id) === "need",
  );
  const want = rows.filter((r) =>
    four ? partOf(r.category_id) === "guilt" : bucketOf(r.category_id) === "want",
  );
  const save = rows.filter((r) =>
    four ? partOf(r.category_id) === "moves" : bucketOf(r.category_id) === "save",
  );
  const invest = four ? rows.filter((r) => partOf(r.category_id) === "investing") : [];
  const none = rows.filter((r) =>
    four ? partOf(r.category_id) === "unsorted" : bucketOf(r.category_id) === null,
  );
  const over = Math.max(0, totals.out_cents - totals.in_cents);
  const left = Math.max(0, totals.in_cents - totals.out_cents);
  // Refunds beyond a category's spending pay like money in, so every column adds up (QA, Dec 8).
  const refunds = -totals.by_category
    .filter((r) => r.out_cents < 0)
    .reduce((s, r) => s + r.out_cents, 0);
  const sources: LevelNode[] = [
    { key: "in", label: "In", cents: totals.in_cents, tone: "in" },
    ...(refunds > 0
      ? [{ key: "refunds", label: "Refunds", cents: refunds, tone: "in" as const }]
      : []),
    ...(over > 0 ? [{ key: "over", label: "Over", cents: over, tone: "danger" as const }] : []),
  ];
  const groups: Array<[string, string, FlowTone, typeof rows, string]> = four
    ? [
        ["need", "Fixed", "a1", need, "Other fixed"],
        ["want", "Guilt-free", "a3", want, "Other guilt-free"],
        ["none", "Not sorted", "sub", none, ""],
      ]
    : [
        ["need", "Needs", "a1", need, "Other needs"],
        ["want", "Wants", "a3", want, "Other wants"],
        ["none", "Not sorted", "sub", none, ""],
      ];
  const buckets: LevelNode[] = [];
  const cats: LevelNode[] = [];
  const links: LevelLink[] = [];
  for (const [key, label, tone, list, rest] of groups) {
    const cents = sum(list);
    if (cents <= 0) continue;
    buckets.push({ key: `b:${key}`, label, cents, tone });
    if (key === "none") continue;
    const shown = list.slice(0, PER_BUCKET);
    for (const r of shown) {
      const k = `c:${r.category_id ?? "none"}`;
      cats.push({
        key: k,
        label: name(r.category_id),
        cents: r.out_cents,
        tone,
        categoryId: r.category_id,
      });
      links.push({ from: `b:${key}`, to: k, cents: r.out_cents });
    }
    const restCents = sum(list.slice(PER_BUCKET));
    if (restCents > 0) {
      cats.push({ key: `c:rest:${key}`, label: rest, cents: restCents, tone: "sub" });
      links.push({ from: `b:${key}`, to: `c:rest:${key}`, cents: restCents });
    }
  }
  const invested = sum(invest);
  if (invested > 0)
    buckets.push({ key: "b:invest", label: "Investing", cents: invested, tone: "a2" });
  const saved = sum(save);
  if (saved > 0)
    buckets.push({ key: "b:save", label: four ? "Savings" : "Saved", cents: saved, tone: "save" });
  if (left > 0) buckets.push({ key: "b:left", label: "Left over", cents: left, tone: "left" });
  // Sources pour into the buckets in order (In first; Over pays for what In didn't cover).
  let si = 0;
  let used = 0;
  for (const b of buckets) {
    let need = b.cents;
    while (need > 0 && si < sources.length) {
      const s = sources[si];
      if (!s) break;
      const take = Math.min(need, s.cents - used);
      links.push({ from: s.key, to: b.key, cents: take });
      need -= take;
      used += take;
      if (used >= s.cents) {
        si += 1;
        used = 0;
      }
    }
  }
  return { columns: [sources, buckets, cats], links, total: totals.in_cents + refunds + over };
}

export interface PlacedNode {
  node: LevelNode;
  column: number;
  top: number;
  h: number;
}

interface PlacedLink {
  link: LevelLink;
  tone: FlowTone;
  from: [number, number];
  to: [number, number];
  fromColumn: number;
}

/**
 * Where everything sits: every column stacked top down at one scale (`k` pixels a cent) with
 * `gap` between nodes; a node's outgoing bands leave in the order of their targets and incoming
 * ones arrive in the order of their sources, so bands never cross inside a node.
 */
export function layoutColumns(levels: Levels, height: number, gap: number) {
  const gaps = Math.max(...levels.columns.map((c) => c.length)) - 1;
  const k = (height - Math.max(0, gaps) * gap) / Math.max(levels.total, 1);
  const placed = new Map<string, PlacedNode>();
  levels.columns.forEach((col, column) => {
    let y = 0;
    for (const node of col) {
      const h = node.cents * k;
      placed.set(node.key, { node, column, top: y, h });
      y += h + gap;
    }
  });
  const order = (key: string) => {
    const p = placed.get(key);
    return p ? p.column * 1e6 + p.top : 0;
  };
  const outUsed = new Map<string, number>();
  const inUsed = new Map<string, number>();
  const byOut = [...levels.links].sort(
    (a, b) => order(a.from) - order(b.from) || order(a.to) - order(b.to),
  );
  const fromOff = new Map<LevelLink, number>();
  for (const l of byOut) {
    const off = outUsed.get(l.from) ?? 0;
    fromOff.set(l, off);
    outUsed.set(l.from, off + l.cents * k);
  }
  const byIn = [...levels.links].sort(
    (a, b) => order(a.to) - order(b.to) || order(a.from) - order(b.from),
  );
  const out: PlacedLink[] = [];
  for (const l of byIn) {
    const a = placed.get(l.from);
    const b = placed.get(l.to);
    if (!a || !b) continue;
    const off = inUsed.get(l.to) ?? 0;
    inUsed.set(l.to, off + l.cents * k);
    const f = a.top + (fromOff.get(l) ?? 0);
    const t = b.top + off;
    out.push({
      link: l,
      tone: a.node.key === "over" ? "danger" : b.node.tone,
      from: [f, f + l.cents * k],
      to: [t, t + l.cents * k],
      fromColumn: a.column,
    });
  }
  return { nodes: [...placed.values()], links: out };
}
