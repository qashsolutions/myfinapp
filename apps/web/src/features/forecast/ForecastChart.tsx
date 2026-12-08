import type { UpcomingItem } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";

const DESIGN_W = 354;
const H = 170;
const TOP = 22; // room for the "Today" label

type Day = { date: string; balance_cents: number };

/**
 * The day-by-day balance (mockup F3Forecast; markers October 25, 2026): the line, the cushion as
 * a dashed floor, today, a green "$" where pay lands and a red dot where a bill does, the lowest
 * point, and, when a what-if is set, its line dashed beside the real one. With `past`
 * (December 8, 2026: "Past and ahead") the month so far comes first, solid with a soft fill,
 * today divides it from the estimate, which is then dashed.
 */
export function ForecastChart({
  days,
  bufferCents,
  lowestDate,
  lowestCents,
  items = [],
  whatIf = null,
  past = null,
}: {
  days: Day[];
  bufferCents: number;
  lowestDate: string;
  lowestCents: number;
  items?: UpcomingItem[];
  whatIf?: Day[] | null;
  /** Closing balances of the days before today, oldest first; empty or null shows ahead only. */
  past?: Day[] | null;
}) {
  const [box, W] = useBoxWidth(DESIGN_W);
  if (days.length < 2) return null;
  const before = past ?? [];
  const offset = before.length; // today's index on the x-axis
  const all = [...before, ...days];
  const values = [...all, ...(whatIf ?? [])].map((d) => d.balance_cents);
  const max = Math.max(...values, bufferCents, 0);
  const min = Math.min(...values, bufferCents, 0);
  const span = max - min || 1;
  const y = (v: number) => TOP + ((max - v) / span) * (H - TOP - 10);
  const x = (i: number) => (i / (all.length - 1)) * W;
  // `from` is the index of the line's first day on the shared x-axis.
  const line = (ds: Day[], from = offset) =>
    ds.map((d, i) => `${x(from + i).toFixed(1)},${y(d.balance_cents).toFixed(1)}`).join(" ");
  const index = new Map(days.map((d, i) => [d.date, i + offset]));
  const lowIndex = index.get(lowestDate) ?? offset;
  const first = all[0] as Day;
  const mid = all[Math.floor((all.length - 1) / 2)] as Day;
  const last = days[days.length - 1] as Day;
  const todayX = x(offset);
  // The month so far runs into today's point, so the solid line meets the dashed one.
  const pastLine = offset > 0 ? [...before, days[0] as Day] : [];
  const pastFill = offset > 0 ? `0,${H} ${line(pastLine, 0)} ${todayX.toFixed(1)},${H}` : "";
  const label =
    offset > 0
      ? `Balance since ${formatDay(first.date)}, then estimated ahead.`
      : `Estimated balance over the next ${days.length - 1} days.`;
  const floor = y(bufferCents);
  const dense = days.length > 120; // a year: smaller marks, no "$"
  const marks = items.filter((i) => !i.matched && index.has(i.date));
  const pays = marks.filter((i) => i.kind === "income").length;
  const bills = marks.length - pays;
  return (
    <>
      <div ref={box} className="chart-box">
        <svg
          className="forecast__chart"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${label} Lowest ${formatCents(lowestCents)} on ${formatDay(lowestDate)}. ${pays} ${pays === 1 ? "payday" : "paydays"} and ${bills} ${bills === 1 ? "bill" : "bills"} marked.`}
        >
          <rect
            x="0"
            y={floor}
            width={W}
            height={Math.max(0, H - floor)}
            fill="var(--c-pending-bg)"
          />
          <line
            x1="0"
            y1={floor}
            x2={W}
            y2={floor}
            stroke="var(--c-sub)"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
          {offset > 0 ? (
            <>
              <polygon points={pastFill} fill="var(--c-a1)" fillOpacity="0.15" />
              <polyline
                points={line(pastLine, 0)}
                fill="none"
                stroke="var(--c-a1)"
                strokeWidth="3"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </>
          ) : null}
          <line
            x1={Math.max(1, todayX)}
            y1={TOP - 4}
            x2={Math.max(1, todayX)}
            y2={H}
            stroke="var(--c-sub)"
            strokeWidth="1"
          />
          <text
            x={todayX > W / 2 ? todayX - 4 : Math.max(1, todayX) + 3}
            y="12"
            className="forecast__today"
            textAnchor={todayX > W / 2 ? "end" : "start"}
          >
            Today
          </text>
          {whatIf ? (
            <polyline
              points={line(whatIf)}
              fill="none"
              stroke="var(--c-success)"
              strokeWidth="2.5"
              strokeDasharray="6 4"
              strokeLinejoin="round"
            />
          ) : null}
          <polyline
            points={line(days)}
            fill="none"
            stroke="var(--c-a1)"
            strokeWidth="3"
            strokeDasharray={offset > 0 ? "7 5" : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {marks.map((item) => {
            const i = index.get(item.date) as number;
            const cy = y((all[i] as Day).balance_cents);
            if (item.kind === "bill")
              return (
                <circle
                  key={`${item.series_id}:${item.date}`}
                  cx={x(i)}
                  cy={cy}
                  r={dense ? 2.5 : 4.5}
                  fill="var(--c-danger)"
                />
              );
            return (
              <g key={`${item.series_id}:${item.date}`}>
                <circle cx={x(i)} cy={cy} r={dense ? 3.5 : 8} fill="var(--c-success)" />
                {dense ? null : (
                  <text x={x(i)} y={cy + 4} className="forecast__pay">
                    $
                  </text>
                )}
              </g>
            );
          })}
          <circle
            cx={x(lowIndex)}
            cy={y(lowestCents)}
            r="5"
            fill={lowestCents < bufferCents ? "var(--c-danger)" : "var(--c-a1)"}
            stroke="var(--c-card)"
            strokeWidth="2"
          />
        </svg>
      </div>
      <div className="forecast__axis" aria-hidden="true">
        <span>{formatDay(first.date)}</span>
        <span>{formatDay(mid.date)}</span>
        <span>{formatDay(last.date)}</span>
      </div>
      <div className="forecast__legend" aria-hidden="true">
        {offset > 0 ? (
          <>
            <span>
              <i className="forecast__key forecast__key--past" /> So far
            </span>
            <span>
              <i className="forecast__key forecast__key--ahead" /> Estimate
            </span>
          </>
        ) : null}
        <span>
          <i className="forecast__key forecast__key--pay" /> Pay
        </span>
        <span>
          <i className="forecast__key forecast__key--bill" /> Bill
        </span>
        <span>
          <i className="forecast__key forecast__key--floor" /> Cushion
        </span>
        {whatIf ? (
          <span>
            <i className="forecast__key forecast__key--whatif" /> What if
          </span>
        ) : null}
      </div>
    </>
  );
}
