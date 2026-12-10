import { buttonClass, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { MonthTotals } from "../../engine/bridge.ts";
import { formatCents, formatMonth } from "../../lib/format.ts";
import { CheckinAction, monthlyCheckin } from "../goals/CheckinCards.tsx";
import { type CheckinState, useCheckin } from "../goals/checkin.ts";
import { InOutBars, InsightCard } from "../insights/InsightCard.tsx";
import { keptOf, spentOf } from "../money/kept.ts";
import { useMonthTotals } from "../money/useMonthTotals.ts";
import {
  dayOfMonth,
  doneKey,
  homeCardDue,
  MONTH_REVIEW_PATH,
  useMonthReviewPrefs,
} from "./monthReview.ts";
import { type MonthSpan, useMonthSpan } from "./useMonthReview.ts";

/** "October 2026: $420 kept" for the month reviewed. */
export function monthLine(span: MonthSpan, totals: MonthTotals): string {
  const net = keptOf(totals);
  return `${formatMonth(span.start)}: ${formatCents(Math.abs(net))} ${net < 0 ? "over" : "kept"}`;
}

/** The month's totals from Money in & out's own hook; nothing until `span` is known. */
function useLastMonthTotals(span: MonthSpan | null, today: string) {
  const month = useMonthTotals(span?.end ?? today);
  const ready = span !== null && month.bounds?.start === span.start;
  return {
    totals: ready ? month.totals : null,
    hasEntries: ready && (month.entries?.length ?? 0) > 0,
    loading: !ready || month.entries === undefined,
  };
}

function HomeCardFor({
  span,
  checkin,
  today,
}: {
  span: MonthSpan | null;
  checkin: CheckinState | null;
  today: string;
}) {
  const { db } = useDb();
  const done = useLiveQuery(
    async () => (span ? Boolean((await db.settings.get(doneKey(span.month)))?.value) : true),
    [db, span?.month],
  );
  const { totals, hasEntries, loading } = useLastMonthTotals(span, span?.end ?? today);
  if (done === undefined || (span && !done && loading)) return null;
  const month = span && done === false && hasEntries && totals ? { span, totals } : null;
  // The goal check-in (December 9, 2026): a monthly one is this card's first action.
  if (checkin && (month || !checkin.done))
    return (
      <Card as="section" aria-labelledby="home-month-review">
        <h2 className="sk-card__title" id="home-month-review">
          Your month
        </h2>
        {month ? (
          <>
            <Word>{keptOf(month.totals) < 0 ? "Over" : "Kept"}</Word>
            <p className="sk-card__eyebrow">{monthLine(month.span, month.totals)}</p>
            <InOutBars inCents={month.totals.in_cents} outCents={spentOf(month.totals)} />
          </>
        ) : (
          <>
            <Word>Due</Word>
            <p className="sk-card__eyebrow">Look at your goals this month.</p>
          </>
        )}
        <div className="install-actions">
          <CheckinAction state={checkin} />
          {month ? (
            <Link
              to={MONTH_REVIEW_PATH}
              className={buttonClass({ variant: "secondary", block: true })}
              aria-label={`See Your month: ${monthLine(month.span, month.totals)}`}
            >
              See your month
            </Link>
          ) : null}
        </div>
      </Card>
    );
  if (!month) return null;
  return (
    <Link
      to={MONTH_REVIEW_PATH}
      className="card-link"
      aria-label={`Your month: ${monthLine(month.span, month.totals)}, open the review`}
    >
      <Card as="section" aria-labelledby="home-month-review">
        <h2 className="sk-card__title" id="home-month-review">
          Your month
        </h2>
        <Word>{keptOf(month.totals) < 0 ? "Over" : "Kept"}</Word>
        <p className="sk-card__eyebrow">{monthLine(month.span, month.totals)}</p>
        <InOutBars inCents={month.totals.in_cents} outCents={spentOf(month.totals)} />
      </Card>
    </Link>
  );
}

/**
 * Home's card (HOME_CARDS "month_review"; October 28, 2026, signed off October 29, 2026): during
 * the first days of a month (the person's own number from Adjust, else the config's
 * `month_review.show_days`), for the month just ended once it has entries, until the person taps
 * Done on the review, and never when they switched it off. Since December 9, 2026 a monthly goal
 * check-in due in its window adds "Check in on goals" (then "Goals checked ✓"), and keeps the
 * card up for the check-in alone ("Due") while the month part is not shown.
 */
export function MonthReviewHomeCard({ today }: { today: string }) {
  const span = useMonthSpan(null, today);
  const prefs = useMonthReviewPrefs();
  const state = useCheckin(today);
  // Everything known first, so one kind of card never flashes before the other.
  if (!span || !prefs || state === undefined) return null;
  const checkin = monthlyCheckin(state);
  const reviewDue = homeCardDue(prefs, dayOfMonth(today));
  if (!reviewDue && !(checkin && !checkin.done)) return null;
  return <HomeCardFor span={reviewDue ? span : null} checkin={checkin} today={today} />;
}

/** The Insights card (INSIGHT_CARDS "month_review"): the month just ended, always there. */
export function MonthReviewInsight({ today }: { today: string }) {
  const span = useMonthSpan(null, today);
  const { totals, hasEntries } = useLastMonthTotals(span, today);
  const ready = span && hasEntries && totals ? { span, totals } : null;
  return (
    <InsightCard
      title="Your month"
      to={MONTH_REVIEW_PATH}
      word={ready ? (keptOf(ready.totals) < 0 ? "Over" : "Kept") : "Start"}
      line={ready ? monthLine(ready.span, ready.totals) : "Ready after a month of entries"}
    >
      {ready ? (
        <InOutBars inCents={ready.totals.in_cents} outCents={spentOf(ready.totals)} />
      ) : null}
    </InsightCard>
  );
}
