import { formatCents } from "../../lib/format.ts";
import { labelSpots } from "./flow.ts";
import { type Levels, layoutColumns } from "./levels.ts";

const NODE = 10;
const GAP = 10;
const LABEL_SPACE = 32;
const LEFT_LABEL = 112;
const RIGHT_LABEL = 170;

/**
 * The three-column money flow, for a wide card (from 560px): In → buckets → categories, each
 * node with its amount and its share of the month's total. `shares` holds the engine's bps per
 * node key. Drawn one unit to one pixel at width `W`.
 */
export function LevelsChart({
  levels,
  W,
  shares,
}: {
  levels: Levels;
  W: number;
  shares: ReadonlyMap<string, number>;
}) {
  const rows = Math.max(...levels.columns.map((c) => c.length));
  const H = Math.max(220, rows * 46);
  const top = 6;
  const { nodes, links } = layoutColumns(levels, H - top * 2, GAP);
  const xs = [LEFT_LABEL, (LEFT_LABEL + W - RIGHT_LABEL) / 2, W - RIGHT_LABEL];
  const share = (key: string) => {
    const bps = shares.get(key);
    return bps === undefined ? "" : ` · ${Math.round(bps / 100)}%`;
  };
  const right = nodes.filter((n) => n.column === 2);
  const spots = labelSpots(
    right.map((n) => n.top + top + n.h / 2),
    LABEL_SPACE,
    H,
  );
  const spotOf = new Map(right.map((n, i) => [n.node.key, spots[i] ?? n.top + n.h / 2]));
  const said = levels.columns[1].map((n) => `${n.label} ${formatCents(n.cents)}`).join(", ");
  return (
    <svg
      className="flow"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Where it went: ${said}.`}
    >
      {links.map((l) => {
        const a = (xs[l.fromColumn] ?? 0) + NODE;
        const b = xs[l.fromColumn + 1] ?? W;
        const mid = (a + b) / 2;
        const [f0, f1] = [l.from[0] + top, l.from[1] + top];
        const [t0, t1] = [l.to[0] + top, l.to[1] + top];
        return (
          <path
            key={`${l.link.from}>${l.link.to}`}
            className={`flow__band flow--${l.tone}`}
            d={`M${a},${f0} C${mid},${f0} ${mid},${t0} ${b},${t0} L${b},${t1} C${mid},${t1} ${mid},${f1} ${a},${f1} Z`}
          />
        );
      })}
      {nodes.map(({ node, column, top: y, h }) => {
        const x = xs[column] ?? 0;
        const midY = y + top + h / 2;
        const labelY = column === 2 ? (spotOf.get(node.key) ?? midY) : midY;
        const leftSide = column < 2;
        const lx = leftSide ? x - 6 : x + NODE + 14;
        return (
          <g key={node.key}>
            <rect
              className={`flow__node flow--${node.tone}`}
              x={x}
              y={y + top}
              width={NODE}
              height={Math.max(h, 2)}
              rx="2"
            />
            {column === 2 && Math.abs(labelY - midY) > 1 ? (
              <path className="flow__lead" d={`M${x + NODE + 1},${midY} L${lx - 3},${labelY}`} />
            ) : null}
            <text
              className="flow__label"
              x={lx}
              y={labelY - 2}
              textAnchor={leftSide ? "end" : "start"}
            >
              {node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label}
            </text>
            <text
              className="flow__amount"
              x={lx}
              y={labelY + 12}
              textAnchor={leftSide ? "end" : "start"}
            >
              {formatCents(node.cents)}
              {share(node.key)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
