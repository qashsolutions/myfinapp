import "./watch.css";

import { Button, buttonClass, Card, ProgressBar } from "@stackd/ui";
import { Link, useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, todayIso } from "../../lib/format.ts";
import type { MatchSpec } from "../search/dataSearch.ts";
import { useWatches, useWatchList, useWatchSuggestions, type WatchView } from "./useWatches.ts";
import type { Watch } from "./watches.ts";

export const WATCH_PATH = "/watch";

/** What "See the entries" matches for a watch (search's full list, by navigation state). */
export function watchMatch(w: Watch): MatchSpec {
  if (w.kind === "category") return { words: [], cents: null, category: w.value };
  if (w.kind === "tag") return { words: [], cents: null, tag: w.value };
  return { words: [], cents: null, merchant: w.value };
}

export function watchTone(view: WatchView): "danger" | "warning" | "accent" {
  return view.word === "Over" ? "danger" : view.word === "Close" ? "warning" : "accent";
}

/** One watch: its word, what's left, the bar, and what to do next. */
function WatchItem({ view }: { view: WatchView }) {
  const navigate = useNavigate();
  const w = view.watch;
  return (
    <Card as="section" aria-label={w.label} className="watch-item">
      <p className="watch-item__label">{w.label}</p>
      <Word>{view.word}</Word>
      <p className="watch-item__line">{view.line}</p>
      <ProgressBar
        fraction={(view.spentBps ?? 0) / 10000}
        tone={watchTone(view)}
        label={`${w.label} spent of limit`}
        valueText={`${formatCents(view.spent)} of ${formatCents(w.limit_cents)}`}
        showText
      />
      <div className="watch-item__acts">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            navigate("/search/entries", { state: { match: watchMatch(w), title: w.label } })
          }
        >
          See the entries
        </Button>
        <Link
          to={`/watch/new?id=${encodeURIComponent(w.id)}`}
          className={buttonClass({ variant: "secondary", size: "sm" })}
        >
          Change the limit
        </Link>
      </div>
    </Card>
  );
}

/** Watching (`/watch`): every watch, closest to its limit first, and what's worth watching. */
export function WatchScreen() {
  const today = todayIso();
  const views = useWatches(today);
  const list = useWatchList();
  const ideas = useWatchSuggestions(today, list);
  const navigate = useNavigate();
  return (
    <>
      <ScreenHeader
        title="Watching"
        back="/budget"
        actions={
          <Link to="/watch/new" className={buttonClass({ variant: "secondary", size: "sm" })}>
            Add
          </Link>
        }
      />
      {views === undefined ? (
        <p className="sr-only" role="status">
          Loading
        </p>
      ) : views.length === 0 ? (
        <Card>
          <Word>Watch</Word>
          <p>
            Pick a category, merchant or tag. Set a monthly limit. We'll say when it gets close.
          </p>
        </Card>
      ) : (
        views.map((v) => <WatchItem key={v.watch.id} view={v} />)
      )}
      {ideas.length > 0 ? (
        <Card as="section" aria-label="Worth watching" className="watch-ideas">
          <p className="watch-item__label">Worth watching</p>
          {ideas.map((s) => (
            <Button
              key={s.categoryId}
              variant="secondary"
              onClick={() =>
                navigate(`/watch/new?kind=category&value=${encodeURIComponent(s.categoryId)}`)
              }
            >
              {s.label} · {formatCents(s.cents)} {s.when}
            </Button>
          ))}
        </Card>
      ) : null}
      <p className="auth__fineprint">Kept on this device. Alerts use your Budget alert setting.</p>
    </>
  );
}
