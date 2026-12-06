import { formatCents } from "../../lib/format.ts";
import { InsightCard } from "../insights/InsightCard.tsx";
import { useYearReview } from "./useYearReview.ts";

/** The Insights card (INSIGHT_CARDS "year"): this year so far, kept and its share. */
export function YearReviewInsight({ today }: { today: string }) {
  const review = useYearReview(today);
  if (!review) return null;
  return (
    <InsightCard
      title="Your year"
      to="/year-review"
      word={review.kept < 0 ? "Over" : "Kept"}
      line={
        review.kept < 0
          ? `${formatCents(-review.kept)} over in ${review.year}`
          : `${formatCents(review.kept)} kept in ${review.year}`
      }
    />
  );
}
