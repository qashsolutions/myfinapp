import type { PaycheckRow } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { keyed } from "./paycheckLines.ts";

/**
 * The last paychecks as bars, tallest = the biggest; the newest one is green. With `grossOf`,
 * a paycheck whose stub is known is split: take-home below, what came out first above
 * (Paycheck P.4, the design's "Every paycheck").
 */
export function PaycheckBars({
  rows,
  tall = false,
  grossOf,
}: {
  rows: PaycheckRow[];
  tall?: boolean;
  grossOf?: (row: PaycheckRow) => number | null;
}) {
  if (rows.length < 2) return null;
  const gross = rows.map((r) => grossOf?.(r) ?? null);
  const top = Math.max(...rows.map((r, i) => gross[i] ?? r.amount_cents));
  const pct = (cents: number) => Math.max(4, Math.round((cents / top) * 100));
  const label = rows
    .map((r, i) => {
      const g = gross[i];
      return `${formatDay(r.date)} ${formatCents(r.amount_cents)}${g ? ` of ${formatCents(g)}` : ""}`;
    })
    .join(", ");
  return (
    <div className={`pc-bars${tall ? " pc-bars--tall" : ""}`} role="img" aria-label={label}>
      {keyed(rows).map(({ row: r, key }, i) => {
        const g = gross[i];
        if (g && g > r.amount_cents)
          return (
            <span key={key} className="pc-bar-stack">
              <span
                className="pc-bar pc-bar--out"
                style={{ height: `${pct(g - r.amount_cents)}%` }}
              />
              <span className="pc-bar pc-bar--last" style={{ height: `${pct(r.amount_cents)}%` }} />
            </span>
          );
        return (
          <span
            key={key}
            className={`pc-bar${i === rows.length - 1 ? " pc-bar--last" : ""}`}
            style={{ height: `${Math.max(8, pct(r.amount_cents))}%` }}
          />
        );
      })}
    </div>
  );
}
