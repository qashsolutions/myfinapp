import type { Category, Entry } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import type { Flow, FlowNode, FlowTone } from "../flow/flow.ts";
import { partOfCategory } from "../four/four.ts";
import { merchantKey } from "../search/dataSearch.ts";

/**
 * One way to slice money out for Where it went's charts (owner, December 15, 2026, after
 * Monarch's Reports: pick the chart and what it's by). Every chart draws the same slices, so the
 * total, the legend and what a tap opens never differ between Flow, Donut and Bars.
 */
export type SliceBy = "four" | "category" | "merchant";

export interface Slice {
  key: string;
  label: string;
  cents: number;
  tone: FlowTone;
  /** What a tap opens: one of the four (its categories), one category or one merchant. */
  open:
    | { kind: "part"; part: string }
    | { kind: "category"; id: string | null }
    | { kind: "merchant"; key: string }
    | null;
}

/** Slices shown one by one, one colour each; the rest are one "Everything else". */
const SHOWN = 6;
// No two greens: Investing and Savings are green elsewhere, so neighbours never share one.
const TONES: FlowTone[] = ["a1", "a3", "warning", "a2", "danger", "sub"];

const FOUR = [
  { id: "fixed", label: "Fixed", tone: "a1" },
  { id: "moves", label: "Savings", tone: "save" },
  { id: "investing", label: "Investing", tone: "a2" },
  { id: "guilt", label: "Guilt-free", tone: "a3" },
  { id: "unsorted", label: "Not sorted", tone: "sub" },
] as const;

function topAndRest(list: Slice[]): Slice[] {
  const sorted = [...list].sort((a, b) => b.cents - a.cents || (a.label < b.label ? -1 : 1));
  const shown = sorted
    .slice(0, SHOWN)
    .map((s, i) => ({ ...s, tone: TONES[i % TONES.length] ?? "sub" }));
  const rest = sorted.slice(SHOWN).reduce((sum, s) => sum + s.cents, 0);
  return rest > 0
    ? [...shown, { key: "rest", label: "Everything else", cents: rest, tone: "sub", open: null }]
    : shown;
}

export function buildSlices(
  by: SliceBy,
  totals: Pick<MonthTotals, "by_category">,
  categories: Map<string, Category>,
  entries: readonly Entry[],
): Slice[] {
  const rows = totals.by_category.filter((r) => r.out_cents > 0);
  if (by === "four") {
    const sums = new Map<string, number>();
    for (const r of rows) {
      const part = partOfCategory(r.category_id ? categories.get(r.category_id) : undefined);
      sums.set(part, (sums.get(part) ?? 0) + r.out_cents);
    }
    return FOUR.filter((p) => (sums.get(p.id) ?? 0) > 0).map((p) => ({
      key: p.id,
      label: p.label,
      cents: sums.get(p.id) ?? 0,
      tone: p.tone,
      open: { kind: "part", part: p.id },
    }));
  }
  if (by === "category")
    return topAndRest(
      rows.map((r) => ({
        key: `c:${r.category_id ?? "none"}`,
        label: r.category_id ? (categories.get(r.category_id)?.name ?? "Not sorted") : "Not sorted",
        cents: r.out_cents,
        tone: "sub",
        open: { kind: "category", id: r.category_id },
      })),
    );
  // By merchant: the money out the totals count (no transfers, nothing left out), by payee.
  const sums = new Map<string, { label: string; cents: number }>();
  for (const e of entries) {
    if (e.direction !== "out" || e.is_transfer || e.not_counted || e.split_parent_id) continue;
    const key = merchantKey(e);
    const row = sums.get(key) ?? { label: e.merchant, cents: 0 };
    row.cents += e.amount_cents;
    sums.set(key, row);
  }
  return topAndRest(
    [...sums].map(([key, v]) => ({
      key: `m:${key}`,
      label: v.label,
      cents: v.cents,
      tone: "sub",
      open: { kind: "merchant", key },
    })),
  );
}

/** The slices as a two-column flow: In (and Over) on the left, each slice and Left over on the right. */
export function sliceFlow(slices: Slice[], inCents: number): Flow {
  const out = slices.reduce((s, x) => s + x.cents, 0);
  const over = Math.max(0, out - inCents);
  const left = Math.max(0, inCents - out);
  const sources: FlowNode[] = [
    { key: "in", label: "In", cents: inCents, tone: "in" },
    ...(over > 0 ? [{ key: "over", label: "Over", cents: over, tone: "danger" as const }] : []),
  ];
  const uses: FlowNode[] = [
    ...slices.map((s) => ({ key: s.key, label: s.label, cents: s.cents, tone: s.tone })),
    ...(left > 0 ? [{ key: "left", label: "Left over", cents: left, tone: "left" as const }] : []),
  ];
  return {
    sources,
    uses,
    total: inCents + over,
    inCents,
    overCents: over,
    leftCents: left,
    want: null,
    uncategorizedCents: 0,
  };
}
