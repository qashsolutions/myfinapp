import type { Category } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { partOfCategory } from "../four/periodView.ts";

/**
 * Money flow (owner, December 5, 2026: Monarch's cash-flow river, made ours): what came in on the
 * left, where it went on the right. Every amount is one of the month totals' own figures, only
 * grouped: the biggest spending categories, the rest as one, saving (Savings and Investing as the
 * one calculation reads them, never Debt payoff: `partOfCategory`) as one, and
 * what's left over. Both sides add up to the same total, so the bands always meet.
 */
export type FlowTone = "a1" | "a2" | "a3" | "warning" | "danger" | "sub" | "save" | "left" | "in";

export interface FlowNode {
  key: string;
  label: string;
  cents: number;
  tone: FlowTone;
  /** A spending category's id (null for Uncategorized); absent on grouped nodes. */
  categoryId?: string | null;
  bucket?: Category["bucket"];
}

export interface Flow {
  sources: FlowNode[];
  uses: FlowNode[];
  total: number;
  inCents: number;
  /** Money out beyond what came in (from savings or balances), 0 when in covers out. */
  overCents: number;
  leftCents: number;
  /** The biggest want of all spending, drawn or folded into the rest: the one to try trimming. */
  want: FlowNode | null;
  /** Spending with no category this month, in cents. */
  uncategorizedCents: number;
}

/** Spending categories drawn one by one; the rest share one band. */
const FLOW_SHOWN = 5;
// Green and red mean good and bad elsewhere, so spending bands start with the neutral accents.
const SPEND_TONES: FlowTone[] = ["a1", "a3", "warning", "a2", "sub"];

export function buildFlow(
  totals: Pick<MonthTotals, "in_cents" | "out_cents" | "by_category">,
  categories: Map<string, Category>,
): Flow | null {
  if (totals.in_cents <= 0) return null;
  const rows = totals.by_category.filter((r) => r.out_cents > 0);
  const bucketOf = (id: string | null) => (id ? (categories.get(id)?.bucket ?? null) : null);
  const name = (id: string | null) =>
    id ? (categories.get(id)?.name ?? "Uncategorized") : "Uncategorized";
  const saves = (id: string | null) => {
    const part = partOfCategory(id ? categories.get(id) : undefined);
    return part === "savings" || part === "investing";
  };
  const saving = rows.filter((r) => saves(r.category_id));
  const spending = rows
    .filter((r) => !saves(r.category_id))
    .sort(
      (a, b) => b.out_cents - a.out_cents || compareText(a.category_id ?? "", b.category_id ?? ""),
    );
  const shown = spending.slice(0, FLOW_SHOWN);
  const restCents = spending.slice(FLOW_SHOWN).reduce((s, r) => s + r.out_cents, 0);
  const savedCents = saving.reduce((s, r) => s + r.out_cents, 0);
  const leftCents = Math.max(0, totals.in_cents - totals.out_cents);
  const overCents = Math.max(0, totals.out_cents - totals.in_cents);
  // A category whose refunds beat its spending this month (a return from last month) pays for
  // the rest like money in, so both sides still add up (QA, December 8, 2026).
  const refundCents = -totals.by_category
    .filter((r) => r.out_cents < 0)
    .reduce((s, r) => s + r.out_cents, 0);
  const uses: FlowNode[] = [
    ...shown.map((r, i) => ({
      key: `cat:${r.category_id ?? "none"}`,
      label: name(r.category_id),
      cents: r.out_cents,
      tone: SPEND_TONES[i] ?? "sub",
      categoryId: r.category_id,
      bucket: bucketOf(r.category_id),
    })),
    ...(restCents > 0
      ? [{ key: "rest", label: "Everything else", cents: restCents, tone: "sub" as const }]
      : []),
    ...(savedCents > 0
      ? [{ key: "saved", label: "Saved", cents: savedCents, tone: "save" as const }]
      : []),
    ...(leftCents > 0
      ? [{ key: "left", label: "Left over", cents: leftCents, tone: "left" as const }]
      : []),
  ];
  const sources: FlowNode[] = [
    { key: "in", label: "Came in", cents: totals.in_cents, tone: "in" },
    ...(refundCents > 0
      ? [{ key: "refunds", label: "Refunds", cents: refundCents, tone: "in" as const }]
      : []),
    ...(overCents > 0
      ? [{ key: "over", label: "More than came in", cents: overCents, tone: "danger" as const }]
      : []),
  ];
  const biggestWant = spending.find((r) => r.category_id && bucketOf(r.category_id) === "want");
  return {
    want: biggestWant
      ? {
          key: `cat:${biggestWant.category_id}`,
          label: name(biggestWant.category_id),
          cents: biggestWant.out_cents,
          tone: "a1",
          categoryId: biggestWant.category_id,
          bucket: "want",
        }
      : null,
    uncategorizedCents: spending.find((r) => r.category_id === null)?.out_cents ?? 0,
    sources,
    uses,
    total: totals.in_cents + refundCents + overCents,
    inCents: totals.in_cents,
    overCents,
    leftCents,
  };
}

/** The spending a "spend less" try opens with: the biggest want, else nothing to try. */
export function trimTarget(flow: Flow): FlowNode | null {
  return flow.want;
}

/**
 * Label positions for the right-hand nodes: each at its node's middle, pushed down so no two are
 * closer than `space`; then, from the bottom up, only as far up as needed to stay inside `height`.
 */
export function labelSpots(mids: number[], space: number, height: number): number[] {
  const out: number[] = [];
  for (const m of mids) {
    const prev = out.at(-1);
    out.push(prev === undefined ? Math.max(m, space / 2) : Math.max(m, prev + space));
  }
  let limit = height - space / 2;
  for (let i = out.length - 1; i >= 0; i--) {
    const v = Math.min(out[i] ?? 0, limit);
    out[i] = v;
    limit = v - space;
  }
  return out;
}

/** The biggest spending category drawn (never a grouped band). */
export function topSpend(flow: Flow): FlowNode | null {
  return flow.uses.find((n) => n.key.startsWith("cat:")) ?? null;
}

interface Band {
  key: string;
  tone: FlowTone;
  /** Top and bottom of the band where it leaves its source and where it reaches its use. */
  from: [number, number];
  to: [number, number];
}

/**
 * Where each node and band sits, top to bottom, at `k` pixels a cent with `gap` between nodes.
 * Sources pour into uses in order, like water filling glasses, so each band joins one source to
 * one use. Display only: no amount is changed.
 */
export function layoutFlow(flow: Flow, height: number, gap: number) {
  const gaps = Math.max(flow.sources.length, flow.uses.length) - 1;
  const k = (height - gaps * gap) / Math.max(flow.total, 1);
  const place = (nodes: FlowNode[]) => {
    let y = 0;
    return nodes.map((n) => {
      const top = y;
      const h = n.cents * k;
      y += h + gap;
      return { node: n, top, h };
    });
  };
  const left = place(flow.sources);
  const right = place(flow.uses);
  const bands: Band[] = [];
  let si = 0;
  let sUsed = 0;
  for (const r of right) {
    let need = r.node.cents;
    let rUsed = 0;
    while (need > 0 && si < left.length) {
      const s = left[si];
      if (!s) break;
      const take = Math.min(need, s.node.cents - sUsed);
      const fromTop = s.top + sUsed * k;
      const toTop = r.top + rUsed * k;
      bands.push({
        key: `${s.node.key}>${r.node.key}`,
        tone: s.node.key === "over" ? "danger" : r.node.tone,
        from: [fromTop, fromTop + take * k],
        to: [toTop, toTop + take * k],
      });
      need -= take;
      rUsed += take;
      sUsed += take;
      if (sUsed >= s.node.cents) {
        si += 1;
        sUsed = 0;
      }
    }
  }
  return { left, right, bands };
}
