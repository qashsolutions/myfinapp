import type { PaycheckRow } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { keyed } from "./paycheckLines.ts";

/** The last paychecks as bars, tallest = the biggest; the newest one is green. */
export function PaycheckBars({ rows, tall = false }: { rows: PaycheckRow[]; tall?: boolean }) {
  if (rows.length < 2) return null;
  const top = Math.max(...rows.map((r) => r.amount_cents));
  const label = rows.map((r) => `${formatDay(r.date)} ${formatCents(r.amount_cents)}`).join(", ");
  return (
    <div className={`pc-bars${tall ? " pc-bars--tall" : ""}`} role="img" aria-label={label}>
      {keyed(rows).map(({ row: r, key }, i) => (
        <span
          key={key}
          className={`pc-bar${i === rows.length - 1 ? " pc-bar--last" : ""}`}
          style={{ height: `${Math.max(8, Math.round((r.amount_cents / top) * 100))}%` }}
        />
      ))}
    </div>
  );
}
