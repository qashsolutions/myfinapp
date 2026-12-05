import "../ranges/ranges.css";
import "./yearreview.css";

import { buttonClass, Card } from "@stackd/ui";
import { Link } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, formatMonth, todayIso } from "../../lib/format.ts";
import { useLookups } from "../entries/useEntries.ts";
import { roomAmount, roomWhatIfLink } from "../fixed/room.ts";
import { InOutBars } from "../insights/InsightCard.tsx";
import { CategoryBreakdown } from "../money/CategoryBreakdown.tsx";
import { RangeBars } from "../ranges/RangeBars.tsx";
import { useSubscriptions } from "../subscriptions/useSubscriptions.ts";
import { useYearReview } from "./useYearReview.ts";

export const YEAR_PATH = "/year-review";

const pct = (bps: number | null) => (bps === null ? null : `${Math.round(bps / 100)}%`);

/** One card: one word first, a short line, a picture, then what to do about it. */
function Section({
  label,
  word,
  line,
  children,
  act,
}: {
  label: string;
  word: string;
  line: string;
  children?: React.ReactNode;
  act?: { text: string; to: string } | null;
}) {
  return (
    <Card as="section" aria-label={label} className="year-card">
      <p className="year-card__label">{label}</p>
      <Word>{word}</Word>
      <p className="year-card__line">{line}</p>
      {children}
      {act ? (
        <Link to={act.to} className={buttonClass({ variant: "secondary", size: "sm" })}>
          {act.text}
        </Link>
      ) : null}
    </Card>
  );
}

/**
 * Your year (`/year-review`, December 5, 2026): the year so far on this device. What came in and
 * what was kept, the best month, where it went, subscriptions a year, and one change to try next
 * year, each with a link to act on it. Nothing leaves the device.
 */
export function YearReviewScreen() {
  const today = todayIso();
  const review = useYearReview(today);
  const lookups = useLookups();
  const subs = useSubscriptions(today);
  const name = (id: string | null) =>
    id ? (lookups?.categories.get(id)?.name ?? "Uncategorized") : "Uncategorized";
  if (!review)
    return (
      <>
        <ScreenHeader title="Your year" actions={null} />
        <Card>
          <p>Nothing this year yet. Add a statement to start.</p>
        </Card>
      </>
    );
  const s = review.series;
  const want = review.want;
  // The try: What if's own suggested amount that fits a month of this want, a year of it.
  const monthly = want?.monthly ?? 0;
  const cut = want ? roomAmount(monthly) : 0;
  return (
    <>
      <ScreenHeader title="Your year" eyebrow={`${review.year} so far`} actions={null} />
      <Section
        label="Kept this year"
        word={review.kept < 0 ? "Over" : "Kept"}
        line={
          review.kept < 0
            ? `${formatCents(-review.kept)} more out than in`
            : `${formatCents(review.kept)} kept${pct(review.keptBps) ? ` · ${pct(review.keptBps)} of what came in` : ""}`
        }
        act={{ text: "See it month by month", to: "/money" }}
      >
        <InOutBars inCents={s.in_cents} outCents={s.out_cents} />
        <p className="year-card__small">
          In {formatCents(s.in_cents)} · Out {formatCents(s.out_cents)}
        </p>
      </Section>
      {review.best ? (
        <Section
          label="Best month"
          word={formatMonth(review.best.step.start).split(" ")[0] ?? "Best"}
          line={`${formatCents(review.best.kept)} more in than out`}
          act={{
            text: "Open that month",
            to: `/money?month=${review.best.step.start.slice(0, 7)}`,
          }}
        >
          <RangeBars steps={s.steps} kind={s.step} />
        </Section>
      ) : null}
      {review.top && lookups ? (
        <Section
          label="Where it went"
          word={name(review.top.categoryId)}
          line={`${formatCents(review.top.cents)} this year${pct(review.top.shareBps) ? ` · ${pct(review.top.shareBps)} of spending` : ""}`}
          act={
            want
              ? {
                  text: `Watch ${name(want.categoryId)} next year`,
                  to: `/watch/new?kind=category&value=${encodeURIComponent(want.categoryId)}`,
                }
              : null
          }
        >
          <CategoryBreakdown totals={s} categories={lookups.categories} />
        </Section>
      ) : null}
      {subs && subs.totals.yearly_cents > 0 ? (
        <Section
          label="Subscriptions"
          word={formatCents(subs.totals.yearly_cents)}
          line={`a year · ${subs.subscriptions.length} subscriptions`}
          act={{ text: "Check them", to: "/subscriptions" }}
        />
      ) : null}
      {want && cut > 0 ? (
        <Section
          label="One change for next year"
          word="Try"
          line={`${formatCents(cut)} less a month on ${name(want.categoryId)} · ${formatCents(cut * 12)} a year`}
          act={{ text: "Try it in What if", to: roomWhatIfLink(want.categoryId, monthly) }}
        />
      ) : null}
      <p className="auth__fineprint">Worked out on this device. Nothing is sent.</p>
    </>
  );
}
