import { useState } from "react";
import { formatCents } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import { shortMoney } from "../later/LaterChart.tsx";

export interface ChartSeries {
  label: string;
  /** a: the answer's own line; b: what you put in; debt: what you owe. */
  tone: "a" | "b" | "debt";
  /** Cents, one per x label; null where there is no number (a stalled payoff plan). */
  values: (number | null)[];
  dashed?: boolean;
}

const COLOR: Record<ChartSeries["tone"], string> = {
  a: "var(--c-a1)",
  b: "var(--c-sub)",
  debt: "var(--c-danger)",
};

/** "-$300" below zero, "$22k" above (shortMoney is for amounts of 0 or more). */
export function axisMoney(cents: number): string {
  return cents < 0 ? `-${shortMoney(-cents)}` : shortMoney(cents);
}

const H = 200;
const LEFT = 44;
const RIGHT = 8;
const TOP = 12;
const BOTTOM = 24;

/**
 * A year-by-year line chart for What if (December 3, 2026; the website's chart in the app): one
 * SVG unit per pixel, gridlines with short money, the first series drawn on top, a tap or hover
 * shows that year's numbers, and a table for screen readers says the same.
 */
export function ProjectionChart({
  x,
  series,
  summary,
}: {
  x: string[];
  series: ChartSeries[];
  summary: string;
}) {
  const [box, W] = useBoxWidth(354);
  const [at, setAt] = useState<number | null>(null);
  const last = x.length - 1;
  if (last < 1) return null;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = Math.max(1, ...all);
  const min = Math.min(0, ...all);
  const px = (i: number) => LEFT + (i / last) * (W - LEFT - RIGHT);
  const py = (v: number) => TOP + (1 - (v - min) / (max - min)) * (H - TOP - BOTTOM);
  const grid = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3);
  const line = (s: ChartSeries) => {
    const parts: string[] = [];
    s.values.forEach((v, i) => {
      if (v === null) return;
      const start = i === 0 || s.values[i - 1] === null;
      parts.push(`${start ? "M" : "L"}${px(i).toFixed(1)},${py(v).toFixed(1)}`);
    });
    return parts.join(" ");
  };
  // Every label when they fit, else the first, the middle and the last.
  const step = x.length <= Math.floor((W - LEFT) / 44) ? 1 : Math.ceil(last / 2);
  const shown = x.map((_, i) => i === 0 || i === last || i % step === 0);
  function pick(clientX: number, el: SVGSVGElement) {
    const r = el.getBoundingClientRect();
    const rel = ((clientX - r.left) / Math.max(1, r.width)) * W;
    const i = Math.round(((rel - LEFT) / (W - LEFT - RIGHT)) * last);
    setAt(Math.min(last, Math.max(0, i)));
  }
  const tip = at === null ? null : at;
  return (
    <div className="wi-chart">
      <ul className="wi-chart__key" aria-hidden="true">
        {series.map((s) => (
          <li key={s.label}>
            <span
              className={`wi-chart__swatch${s.dashed ? " wi-chart__swatch--dashed" : ""}`}
              style={{ borderColor: COLOR[s.tone] }}
            />
            {s.label}
          </li>
        ))}
      </ul>
      <div ref={box} className="chart-box">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={summary}
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
          onPointerLeave={() => setAt(null)}
        >
          {grid.map((g) => (
            <g key={g}>
              <line x1={LEFT} x2={W - RIGHT} y1={py(g)} y2={py(g)} stroke="var(--c-line)" />
              <text x={LEFT - 6} y={py(g) + 4} textAnchor="end" className="wi-chart__axis">
                {axisMoney(Math.round(g))}
              </text>
            </g>
          ))}
          {x.map((label, i) =>
            shown[i] ? (
              <text
                key={label}
                x={px(i)}
                y={H - 6}
                textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}
                className="wi-chart__axis"
              >
                {label}
              </text>
            ) : null,
          )}
          {tip !== null ? (
            <line x1={px(tip)} x2={px(tip)} y1={TOP} y2={H - BOTTOM} stroke="var(--c-sub)" />
          ) : null}
          {[...series].reverse().map((s) => (
            <path
              key={s.label}
              d={line(s)}
              fill="none"
              stroke={COLOR[s.tone]}
              strokeWidth={s.tone === "a" ? 3 : 2}
              strokeDasharray={s.dashed ? "5 4" : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {tip !== null
            ? series.map((s) => {
                const v = s.values[tip];
                return v === null || v === undefined ? null : (
                  <circle key={s.label} cx={px(tip)} cy={py(v)} r={4} fill={COLOR[s.tone]} />
                );
              })
            : null}
        </svg>
      </div>
      {tip !== null ? (
        <p className="wi-chart__tip" aria-hidden="true">
          <strong>{x[tip]}</strong>
          {series.map((s) => {
            const v = s.values[tip];
            return v === null || v === undefined ? null : (
              <span key={s.label}>
                {s.label} {formatCents(v)}
              </span>
            );
          })}
        </p>
      ) : null}
      <table className="sr-only">
        <caption>{summary}</caption>
        <thead>
          <tr>
            <th scope="col">When</th>
            {series.map((s) => (
              <th scope="col" key={s.label}>
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {x.map((label, i) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {series.map((s) => {
                const v = s.values[i];
                return (
                  <td key={s.label}>{v === null || v === undefined ? "—" : formatCents(v)}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
