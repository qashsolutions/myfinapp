import type { Category, Entry } from "../../data/db.ts";
import { compareText } from "../../lib/order.ts";
import type { Flow, FlowNode, FlowTone } from "../flow/flow.ts";
import { categoryLines, type PeriodView } from "../four/periodView.ts";
import { merchantKey } from "../search/dataSearch.ts";

/**
 * One way to slice money out for Where it went's charts (owner, December 15, 2026, after
 * Monarch's Reports: pick the chart and what it's by). Every chart draws the same slices, so the
 * total, the legend and what a tap opens never differ between Flow, Donut and Bars. Your four and
 * categories come from the one calculation (`periodView.ts`), the same figures Home's bars read.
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

const FOUR_SLICES = [
  { id: "fixed", label: "Fixed", tone: "a1" },
  { id: "savings", label: "Savings", tone: "save" },
  { id: "investing", label: "Investing", tone: "a2" },
  { id: "guilt", label: "Guilt-free", tone: "a3" },
  { id: "unsorted", label: "Not sorted", tone: "sub" },
] as const;

function topAndRest(list: Slice[]): Slice[] {
  const sorted = [...list].sort((a, b) => b.cents - a.cents || compareText(a.label, b.label));
  const shown = sorted
    .slice(0, SHOWN)
    .map((s, i) => ({ ...s, tone: TONES[i % TONES.length] ?? "sub" }));
  const rest = sorted.slice(SHOWN).reduce((sum, s) => sum + s.cents, 0);
  return rest > 0
    ? [...shown, { key: "rest", label: "Everything else", cents: rest, tone: "sub", open: null }]
    : shown;
}

/** A part's categories as slices, biggest first (what a part of your four opens to). */
export function partSlices(
  view: PeriodView,
  part: string,
  categories: ReadonlyMap<string, Category>,
): Slice[] {
  return categoryLines(view)
    .filter((c) => c.part === part && c.cents > 0)
    .map((c) => ({
      key: `c:${c.id ?? "none"}`,
      label: c.id ? (categories.get(c.id)?.name ?? "Not sorted") : "Not sorted",
      cents: c.cents,
      tone: "sub",
      open: { kind: "category", id: c.id },
    }));
}

/**
 * The slices: only money out above 0 is drawn; refunds beyond a slice's own spending are the
 * flow's Refunds (`sliceFlow`), so the slices less refunds are always the period's Out.
 */
export function buildSlices(
  by: SliceBy,
  view: PeriodView,
  categories: ReadonlyMap<string, Category>,
  entries: readonly Entry[],
): Slice[] {
  if (by === "four") {
    // A part's own net (refunds netted inside it), so the four read as Home's bars do.
    return FOUR_SLICES.map((p) => ({
      p,
      cents: view.parts.find((x) => x.id === p.id)?.cents ?? 0,
    }))
      .filter(({ cents }) => cents > 0)
      .map(({ p, cents }) => ({
        key: p.id,
        label: p.label,
        cents,
        tone: p.tone,
        open: { kind: "part", part: p.id },
      }));
  }
  if (by === "category")
    return topAndRest(
      categoryLines(view)
        .filter((c) => c.cents > 0)
        .map((c) => ({
          key: `c:${c.id ?? "none"}`,
          label: c.id ? (categories.get(c.id)?.name ?? "Not sorted") : "Not sorted",
          cents: c.cents,
          tone: "sub",
          open: { kind: "category", id: c.id },
        })),
    );
  // By merchant: the money out the totals count (no transfers, nothing left out), by payee; a
  // split's parts are counted rows too.
  const sums = new Map<string, { label: string; cents: number }>();
  for (const e of entries) {
    if (e.direction !== "out" || e.is_transfer || e.not_counted) continue;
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

/**
 * The slices as a two-column flow, read like the three-column one (`buildLevels`): In, Refunds
 * and Over on the left; each slice and Left over on the right, from the period's own Out. Both
 * sides add up: the slices less the refunds are Out.
 */
export function sliceFlow(slices: Slice[], view: PeriodView): Flow {
  const drawn = slices.reduce((s, x) => s + x.cents, 0);
  const refunds = Math.max(0, drawn - view.outCents);
  const over = Math.max(0, -view.leftCents);
  const left = Math.max(0, view.leftCents);
  const sources: FlowNode[] = [
    { key: "in", label: "In", cents: view.inCents, tone: "in" },
    ...(refunds > 0
      ? [{ key: "refunds", label: "Refunds", cents: refunds, tone: "in" as const }]
      : []),
    ...(over > 0 ? [{ key: "over", label: "Over", cents: over, tone: "danger" as const }] : []),
  ];
  const uses: FlowNode[] = [
    ...slices.map((s) => ({ key: s.key, label: s.label, cents: s.cents, tone: s.tone })),
    ...(left > 0 ? [{ key: "left", label: "Left over", cents: left, tone: "left" as const }] : []),
  ];
  return {
    sources,
    uses,
    total: view.inCents + refunds + over,
    inCents: view.inCents,
    overCents: over,
    leftCents: left,
    want: null,
    uncategorizedCents: 0,
  };
}
