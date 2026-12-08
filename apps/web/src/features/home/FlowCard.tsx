import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import type { Category } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";

export type FlowTone = "in" | "over" | "need" | "want" | "save" | "none" | "left";

export interface FlowNode {
  key: string;
  label: string;
  cents: number;
  tone: FlowTone;
}

/** Categories shown by name; the rest fold into Other. */
export const FLOW_TOP = 5;

/**
 * The month's money as one flow (December 8, 2026; owner: "one flow picture on the home page").
 * Every amount comes from `cashflow.month_totals`; this only arranges them so both sides add up:
 * money in, plus refunds, plus what came from the balance when out beat in, equals each category
 * spent plus what was left over. A refund larger than its category's spending stays a refund.
 */
export function flowNodes(
  totals: Pick<MonthTotals, "in_cents" | "net_cents" | "by_category">,
  categories: Map<string, Category> | undefined,
): { left: FlowNode[]; right: FlowNode[] } {
  const spent = totals.by_category.filter((c) => c.out_cents > 0);
  const refunds = -totals.by_category
    .filter((c) => c.out_cents < 0)
    .reduce((t, c) => t + c.out_cents, 0);
  const left: FlowNode[] = [];
  if (totals.in_cents > 0)
    left.push({ key: "in", label: "Money in", cents: totals.in_cents, tone: "in" });
  if (refunds > 0) left.push({ key: "refunds", label: "Refunds", cents: refunds, tone: "in" });
  if (totals.net_cents < 0)
    left.push({ key: "over", label: "From your balance", cents: -totals.net_cents, tone: "over" });
  const right: FlowNode[] = spent.slice(0, FLOW_TOP).map((c) => {
    const cat = c.category_id ? categories?.get(c.category_id) : undefined;
    return {
      key: c.category_id ?? "none",
      label: cat?.name ?? "Not sorted yet",
      cents: c.out_cents,
      tone: cat?.bucket ?? "none",
    };
  });
  const rest = spent.slice(FLOW_TOP).reduce((t, c) => t + c.out_cents, 0);
  if (rest > 0) right.push({ key: "other", label: "Other", cents: rest, tone: "none" });
  if (totals.net_cents > 0)
    right.push({ key: "left", label: "Left over", cents: totals.net_cents, tone: "left" });
  return { left, right };
}

const NODE = 10;
const BARS = 150; // pixels the whole flow's bars share
const SLOT = 34; // room for a two-line label
const GAP = 6;

interface Placed extends FlowNode {
  y: number; // bar top
  h: number;
  slotTop: number;
  slotH: number;
}

function place(nodes: FlowNode[], scale: number): { placed: Placed[]; height: number } {
  let top = 0;
  const placed = nodes.map((n) => {
    const h = Math.max(2, n.cents * scale);
    const slotH = Math.max(h, SLOT);
    const p = { ...n, h, slotTop: top, slotH, y: top + (slotH - h) / 2 };
    top += slotH + GAP;
    return p;
  });
  return { placed, height: Math.max(0, top - GAP) };
}

function FlowPicture({ left, right }: { left: FlowNode[]; right: FlowNode[] }) {
  const [box, width] = useBoxWidth(320);
  const total = left.reduce((t, n) => t + n.cents, 0) || 1;
  const scale = BARS / total;
  const L = place(left, scale);
  const R = place(right, scale);
  const height = Math.max(L.height, R.height);
  const lShift = (height - L.height) / 2;
  const rShift = (height - R.height) / 2;
  const rx = Math.round(width * 0.45);
  const mx = (NODE + rx) / 2;
  // Bands leave the left bars top to bottom and arrive at each right bar in order.
  const sources = L.placed.map((n) => ({ y: n.y + lShift, end: n.y + lShift + n.h }));
  let s = 0;
  let sy = sources[0]?.y ?? 0;
  const bands: Array<{ d: string; tone: FlowTone; key: string }> = [];
  for (const n of R.placed) {
    let need = n.h;
    let ty = n.y + rShift;
    while (need > 0.01 && s < sources.length) {
      const src = sources[s];
      if (!src) break;
      const take = Math.min(need, src.end - sy);
      if (take > 0.01) {
        const tone = L.placed[s]?.tone === "over" ? "over" : n.tone;
        bands.push({
          key: `${n.key}-${s}`,
          tone,
          d: `M${NODE},${sy} C${mx},${sy} ${mx},${ty} ${rx},${ty} L${rx},${ty + take} C${mx},${ty + take} ${mx},${sy + take} ${NODE},${sy + take} Z`,
        });
      }
      need -= take;
      sy += take;
      ty += take;
      if (src.end - sy <= 0.01) {
        s += 1;
        sy = sources[s]?.y ?? sy;
      }
    }
  }
  const label = `${left.map((n) => `${n.label} ${formatCents(n.cents)}`).join(", ")}. Went to ${right
    .map((n) => `${n.label} ${formatCents(n.cents)}`)
    .join(", ")}.`;
  return (
    <div ref={box} className="flow">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
      >
        {bands.map((b) => (
          <path key={b.key} d={b.d} className={`flow__band flow__band--${b.tone}`} />
        ))}
        {L.placed.map((n) => (
          <g key={n.key}>
            <rect
              x={0}
              y={n.y + lShift}
              width={NODE}
              height={n.h}
              rx={3}
              className={`flow__node flow__node--${n.tone}`}
            />
            <text x={NODE + 6} y={n.slotTop + lShift + n.slotH / 2} className="flow__label">
              <tspan x={NODE + 6} dy="-0.2em">
                {n.label}
              </tspan>
              <tspan x={NODE + 6} dy="1.2em" className="flow__amount">
                {formatCents(n.cents)}
              </tspan>
            </text>
          </g>
        ))}
        {R.placed.map((n) => (
          <g key={n.key}>
            <rect
              x={rx}
              y={n.y + rShift}
              width={NODE}
              height={n.h}
              rx={3}
              className={`flow__node flow__node--${n.tone}`}
            />
            <text x={rx + NODE + 6} y={n.slotTop + rShift + n.slotH / 2} className="flow__label">
              <tspan x={rx + NODE + 6} dy="-0.2em">
                {n.label}
              </tspan>
              <tspan x={rx + NODE + 6} dy="1.2em" className="flow__amount">
                {formatCents(n.cents)}
              </tspan>
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/** Home's money flow card: hidden until the month has money in or spending. */
export function FlowCard({
  totals,
  categories,
}: {
  totals: MonthTotals | null;
  categories: Map<string, Category> | undefined;
}) {
  if (!totals) return null;
  const { left, right } = flowNodes(totals, categories);
  if (left.length === 0 || right.length === 0) return null;
  const covered = totals.net_cents >= 0;
  return (
    <Link to="/money" className="card-link" aria-label="Money flow, open Money in & out">
      <Card as="section" aria-labelledby="home-flow">
        <h2 className="sk-card__title" id="home-flow">
          Money flow
        </h2>
        <Word>{covered ? "Covered" : "Over"}</Word>
        <p className="sk-card__eyebrow">
          {covered
            ? "Money in covered this month's spending."
            : `Spending beat money in by ${formatCents(-totals.net_cents)}.`}
        </p>
        <FlowPicture left={left} right={right} />
      </Card>
    </Link>
  );
}
