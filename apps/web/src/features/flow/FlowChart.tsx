import { formatCents } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import { type Flow, labelSpots, layoutFlow } from "./flow.ts";
import { LevelsChart } from "./LevelsChart.tsx";
import { shortLabel } from "./label.ts";
import type { Levels } from "./levels.ts";

const LABEL_LEFT = 76;
const LABEL_RIGHT = 150;
const LABEL_SPACE = 32;
const NODE = 10;
const GAP = 8;

/**
 * The money-flow river: sources on the left, uses on the right, a band for each dollar's path.
 * Drawn one unit to one pixel (useBoxWidth) so its labels keep their size on any screen.
 */
/** From this width the card draws three columns (In → buckets → categories). */
export const LEVELS_MIN_WIDTH = 560;

export function FlowChart({
  flow,
  compact = false,
  levels = null,
  shares = new Map(),
}: {
  flow: Flow;
  compact?: boolean;
  levels?: Levels | null;
  shares?: ReadonlyMap<string, number>;
}) {
  const [box, W] = useBoxWidth(320);
  if (!compact && levels && W >= LEVELS_MIN_WIDTH)
    return (
      <div ref={box} className="flow-box">
        <LevelsChart levels={levels} W={W} shares={shares} />
      </div>
    );
  const rows = Math.max(flow.uses.length, flow.sources.length);
  const H = compact ? 120 : Math.max(160, rows * 44);
  const top = 6;
  const { left, right, bands } = layoutFlow(flow, H - top * 2, compact ? 4 : GAP);
  const x0 = LABEL_LEFT;
  const x1 = W - (compact ? NODE + 4 : LABEL_RIGHT);
  const mid = (x0 + NODE + x1) / 2;
  const spots = labelSpots(
    right.map((r) => r.top + top + r.h / 2),
    LABEL_SPACE,
    H,
  );
  const said = flow.uses.map((n) => `${n.label} ${formatCents(n.cents)}`).join(", ");
  return (
    <div ref={box} className="flow-box">
      <svg
        className="flow"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Came in ${formatCents(flow.inCents)}${flow.overCents > 0 ? `, plus ${formatCents(flow.overCents)} more than came in` : ""}. It went to: ${said}.`}
      >
        {bands.map((b) => {
          const a = x0 + NODE;
          const [f0, f1] = [b.from[0] + top, b.from[1] + top];
          const [t0, t1] = [b.to[0] + top, b.to[1] + top];
          return (
            <path
              key={b.key}
              className={`flow__band flow--${b.tone}`}
              d={`M${a},${f0} C${mid},${f0} ${mid},${t0} ${x1},${t0} L${x1},${t1} C${mid},${t1} ${mid},${f1} ${a},${f1} Z`}
            />
          );
        })}
        {left.map(({ node, top: y, h }) => (
          <g key={node.key}>
            <rect
              className={`flow__node flow--${node.tone}`}
              x={x0}
              y={y + top}
              width={NODE}
              height={Math.max(h, 2)}
              rx="2"
            />
            <text className="flow__label" x={x0 - 6} y={y + top + h / 2 - 2} textAnchor="end">
              {node.key === "in" ? "In" : "Over"}
            </text>
            <text className="flow__amount" x={x0 - 6} y={y + top + h / 2 + 12} textAnchor="end">
              {formatCents(node.cents)}
            </text>
          </g>
        ))}
        {right.map(({ node, top: y, h }, i) => {
          const mid = y + top + h / 2;
          const at = spots[i] ?? mid;
          const lx = x1 + NODE + 14;
          return (
            <g key={node.key}>
              <rect
                className={`flow__node flow--${node.tone}`}
                x={x1}
                y={y + top}
                width={NODE}
                height={Math.max(h, 2)}
                rx="2"
              />
              {compact ? null : (
                <>
                  {Math.abs(at - mid) > 1 ? (
                    <path className="flow__lead" d={`M${x1 + NODE + 1},${mid} L${lx - 3},${at}`} />
                  ) : null}
                  <text className="flow__label" x={lx} y={at - 2}>
                    {shortLabel(node.label, 16)}
                  </text>
                  <text className="flow__amount" x={lx} y={at + 12}>
                    {formatCents(node.cents)}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
