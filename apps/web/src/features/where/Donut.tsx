import { formatCents } from "../../lib/format.ts";
import type { Slice } from "./slices.ts";

/** A donut of the slices with the total in the middle; the legend below carries the words. */
export function Donut({ slices }: { slices: Slice[] }) {
  const total = slices.reduce((s, x) => s + x.cents, 0);
  const r = 70;
  const c = 2 * Math.PI * r;
  let at = 0;
  return (
    <svg
      className="where-donut"
      viewBox="0 0 200 200"
      width="200"
      height="200"
      role="img"
      aria-label={`${formatCents(total)} out: ${slices.map((s) => `${s.label} ${formatCents(s.cents)}`).join(", ")}.`}
    >
      <circle cx="100" cy="100" r={r} className="where-donut__track" />
      {slices.map((s) => {
        const len = total > 0 ? (s.cents / total) * c : 0;
        const gap = slices.length > 1 ? Math.min(2, len / 2) : 0;
        const dash = `${Math.max(0, len - gap)} ${c}`;
        const offset = -at;
        at += len;
        return (
          <circle
            key={s.key}
            cx="100"
            cy="100"
            r={r}
            className={`where-donut__arc where-stroke--${s.tone}`}
            strokeDasharray={dash}
            strokeDashoffset={offset}
            transform="rotate(-90 100 100)"
          />
        );
      })}
      <text x="100" y="98" textAnchor="middle" className="where-donut__total">
        {formatCents(total)}
      </text>
      <text x="100" y="120" textAnchor="middle" className="where-donut__label">
        out
      </text>
    </svg>
  );
}
