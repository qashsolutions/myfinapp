import { formatCents } from "../../lib/format.ts";

/**
 * The third box of In · Out · Kept. A month that kept money is highlighted "Kept $X"; one that
 * spent more than came in reads "Over $X" in red, never highlighted (M3, November 29, 2026:
 * "Kept −$2,129.17" sat in the good colour while Home said Over).
 */
export function KeptStat({ net }: { net: number }) {
  if (net < 0)
    return (
      <div className="stat stat--over">
        <span className="stat__l">Over</span>
        <span className="stat__n stat__n--bad">{formatCents(-net)}</span>
      </div>
    );
  return (
    <div className="stat stat--kept">
      <span className="stat__l">Kept</span>
      <span className="stat__n">{formatCents(net)}</span>
    </div>
  );
}
