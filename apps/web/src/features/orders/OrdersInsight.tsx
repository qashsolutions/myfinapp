import { formatCents } from "../../lib/format.ts";
import { InsightCard } from "../insights/InsightCard.tsx";
import { useOrderInsights } from "./useOrderInsights.ts";

/**
 * The Insights card (INSIGHT_CARDS "orders", December 8, 2026): a refund still out first, then
 * Amazon charges no order explains, else this month's orders against last month. Hidden with no
 * orders.
 */
export function OrdersInsight() {
  const o = useOrderInsights();
  if (!o) return null;
  const late = o.refunds.length;
  const review = o.noOrder.length;
  const m = o.months;
  if (!late && !review && !m?.covered_from) return null;
  const change = m?.change_cents ?? null;
  return (
    <InsightCard
      title="Store orders"
      to="/me/orders"
      word={
        late
          ? "Late"
          : review
            ? "Review"
            : change === null
              ? "Spent"
              : change > 0
                ? "More"
                : change < 0
                  ? "Less"
                  : "Steady"
      }
      line={
        late
          ? `${late} ${late === 1 ? "return" : "returns"}, no refund yet`
          : review
            ? `${review} Amazon ${review === 1 ? "charge" : "charges"} with no order`
            : `${formatCents(m?.this_month_cents ?? 0)} at Amazon this month`
      }
    />
  );
}
