import "./watch.css";

import { Card, ProgressBar } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents } from "../../lib/format.ts";
import { useWatches } from "./useWatches.ts";
import { watchTone } from "./WatchScreen.tsx";

/**
 * Home's Watching card (HOME_CARDS "watch"): the watch closest to its limit leads with its word
 * and what's left; the others count under it. Hidden with no watches. Opens Watching.
 */
export function WatchHomeCard({ today }: { today: string }) {
  const views = useWatches(today);
  const top = views?.[0];
  if (!top) return null;
  const rest = (views?.length ?? 1) - 1;
  return (
    <Link to="/watch" className="card-link" aria-label="Open Watching">
      <Card as="section" aria-labelledby="home-watch">
        <h2 className="sk-card__title" id="home-watch">
          Watching
        </h2>
        <Word>{top.word}</Word>
        <p className="sk-card__eyebrow">
          {top.watch.label}: {top.line}
        </p>
        <ProgressBar
          fraction={(top.spentBps ?? 0) / 10000}
          tone={watchTone(top)}
          label={`${top.watch.label} spent of limit`}
          valueText={`${formatCents(top.spent)} of ${formatCents(top.watch.limit_cents)}`}
        />
        {rest > 0 ? <p className="watch-more">{`+ ${rest} more watched`}</p> : null}
      </Card>
    </Link>
  );
}

/**
 * Budget's Watching card: each watch as one row with its word and bar, so a budget alert that
 * came from a watch lands somewhere that shows it. With none, one line offers to start.
 */
export function WatchBudgetCard({ today }: { today: string }) {
  const views = useWatches(today);
  if (views === undefined) return null;
  return (
    <Card as="section" aria-label="Watching" className="watch-budget">
      <div className="watch-budget__top">
        <h2 className="sk-card__title">Watching</h2>
        <Link to={views.length ? "/watch" : "/watch/new"}>
          {views.length ? "See all" : "Add one"}
        </Link>
      </div>
      {views.length === 0 ? (
        <p className="watch-item__line">Watch one thing, no budget needed.</p>
      ) : (
        views.slice(0, 4).map((v) => (
          <div className="watch-row" key={v.watch.id}>
            <div className="watch-row__top">
              <span className="watch-row__label">{v.watch.label}</span>
              <span className={`watch-row__word watch-row__word--${watchTone(v)}`}>{v.word}</span>
            </div>
            <ProgressBar
              fraction={(v.spentBps ?? 0) / 10000}
              tone={watchTone(v)}
              label={`${v.watch.label} spent of limit`}
              valueText={`${formatCents(v.spent)} of ${formatCents(v.watch.limit_cents)}`}
            />
          </div>
        ))
      )}
    </Card>
  );
}
