import { formatCents } from "../../lib/format.ts";
import { InsightCard } from "../insights/InsightCard.tsx";
import { useOrderInsights } from "./useOrderInsights.ts";

/**
 * The Insights card (INSIGHT_CARDS "orders", December 8, 2026): a refund still out first, then
 * Amazon charges no order explains, else where the Amazon money went. Hidden with no orders.
 */
export function OrdersInsight() {
  const o = useOrderInsights();
  if (!o) return null;
  const late = o.refunds.length;
  const review = o.noOrder.length;
  const top = o.where.rows[0];
  if (!late && !review && !top) return null;
  return (
    <InsightCard
      title="Store orders"
      to="/me/orders"
      word={late ? "Late" : review ? "Review" : "Sorted"}
      line={
        late
          ? `${late} ${late === 1 ? "return" : "returns"}, no refund yet`
          : review
            ? `${review} Amazon ${review === 1 ? "charge" : "charges"} with no order`
            : `${formatCents(o.where.total_cents)} at Amazon, most on ${top?.name}`
      }
    />
  );
}
