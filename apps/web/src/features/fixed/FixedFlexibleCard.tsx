import "./fixed.css";

import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import type { Category } from "../../data/db.ts";
import type { FixedFlexible } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { useLookups } from "../entries/useEntries.ts";
import { InsightCard } from "../insights/InsightCard.tsx";
import { roomWhatIfLink } from "./room.ts";
import { type FixedFlexibleView, useFixedFlexible } from "./useFixedFlexible.ts";

export const FIXED_PATH = "/insights/fixed-flexible";

/** "11% kept": the kept rate as a whole percent (display only; the engine gives bps). */
export function keptRateText(result: FixedFlexible): string {
  // Over says the amount, never a negative percent ("-56% kept", M2, November 29, 2026).
  if (result.kept_rate_bps === null || result.kept_cents < 0)
    return result.kept_cents < 0
      ? `${formatCents(-result.kept_cents)} over`
      : `${formatCents(result.kept_cents)} kept`;
  return `${Math.round(result.kept_rate_bps / 100)}% kept`;
}

export function categoryName(
  id: string | null,
  categories: Map<string, Category> | undefined,
): string {
  if (id === null) return "Uncategorized";
  return categories?.get(id)?.name ?? "Uncategorized";
}

/** "Most room: Dining $310, Shopping $190": the largest flexible wants, up to two. */
export function roomText(
  result: FixedFlexible,
  categories: Map<string, Category> | undefined,
): string | null {
  const top = result.room.slice(0, 2);
  if (top.length === 0) return null;
  return `Most room: ${top
    .map((r) => `${categoryName(r.category_id, categories)} ${formatCents(r.flexible_cents)}`)
    .join(", ")}`;
}

/** Fixed, then flexible, with flexible wants marked as room; widths are shares of money out. */
export function FixedBar({ result }: { result: FixedFlexible }) {
  const total = Math.max(result.fixed_cents + result.flexible_cents, 1);
  const room = Math.max(result.flexible_by_bucket.want, 0);
  const otherFlexible = Math.max(result.flexible_cents - room, 0);
  const pct = (cents: number) => `${(Math.max(cents, 0) / total) * 100}%`;
  return (
    <div className="fixed-bar" aria-hidden="true">
      <span
        className="fixed-bar__seg fixed-bar__seg--fixed"
        style={{ width: pct(result.fixed_cents) }}
      />
      <span className="fixed-bar__seg fixed-bar__seg--flex" style={{ width: pct(otherFlexible) }} />
      <span className="fixed-bar__seg fixed-bar__seg--room" style={{ width: pct(room) }} />
    </div>
  );
}

export function FixedKey() {
  return (
    <span className="fixed-key" aria-hidden="true">
      <span className="fixed-key__fixed">Fixed</span>
      <span className="fixed-key__flex">Flexible</span>
      <span className="fixed-key__room">Wants (room)</span>
    </span>
  );
}

function splitText(result: FixedFlexible, fixed = "fixed"): string {
  return `${fixed} ${formatCents(result.fixed_cents)} · flexible ${formatCents(result.flexible_cents)}`;
}

/** No confirmed bills yet: everything reads flexible, so the card says how to see fixed (M2). */
function noBills(result: FixedFlexible): boolean {
  return result.fixed_cents === 0;
}

function line(result: FixedFlexible): string {
  if (noBills(result)) return `${keptRateText(result)} · confirm bills to see what's fixed`;
  return `${keptRateText(result)} · ${splitText(result)}`;
}

/** The Insights card (INSIGHT_CARDS "fixed"). */
export function FixedFlexibleInsight({ today }: { today: string }) {
  const view = useFixedFlexible(today, today);
  const lookups = useLookups();
  return (
    <InsightCard
      title="Fixed vs flexible"
      to={FIXED_PATH}
      word={view?.word ?? "Start"}
      line={view && view.word !== "Start" ? line(view.current) : "Ready when you add spending"}
    >
      {view && view.word !== "Start" ? (
        <FixedVisual view={view} categories={lookups?.categories} />
      ) : null}
    </InsightCard>
  );
}

function FixedVisual({
  view,
  categories,
  linkRoom = false,
}: {
  view: FixedFlexibleView;
  categories: Map<string, Category> | undefined;
  /** Each room category opens What if (never inside a card that is itself a link). */
  linkRoom?: boolean;
}) {
  const room = roomText(view.current, categories);
  const top = view.current.room.slice(0, 2);
  return (
    <>
      <FixedBar result={view.current} />
      <FixedKey />
      {room && linkRoom ? (
        <span className="fixed-room">
          Most room:{" "}
          {top.map((r, i) => (
            <span key={r.category_id ?? "none"}>
              {i > 0 ? ", " : null}
              {r.category_id ? (
                <Link to={roomWhatIfLink(r.category_id, r.flexible_cents)} className="auth__link">
                  {categoryName(r.category_id, categories)} {formatCents(r.flexible_cents)}
                </Link>
              ) : (
                `${categoryName(r.category_id, categories)} ${formatCents(r.flexible_cents)}`
              )}
            </span>
          ))}
        </span>
      ) : room ? (
        <span className="fixed-room">{room}</span>
      ) : null}
    </>
  );
}

/**
 * Money in & out's month card (MONEY_CARDS "fixed"), for the month on screen. Inside the month
 * review (`inReview`) How it went already leads with the word and the kept rate, so this card
 * keeps to the split: fixed and flexible, the bar and the room line.
 */
export function FixedFlexibleMonthCard({
  asOf,
  today,
  inReview = false,
}: {
  asOf: string;
  today: string;
  inReview?: boolean;
}) {
  const view = useFixedFlexible(asOf, today);
  const lookups = useLookups();
  if (!view || view.word === "Start") return null;
  // No bills confirmed: all of it reads flexible, so a bar and "Kept" add nothing under the
  // month's own Kept. One word, one line, the one action (round 8, November 30, 2026).
  if (!inReview && noBills(view.current))
    return (
      <Card as="section" aria-labelledby="money-fixed">
        <h2 className="sk-card__title" id="money-fixed">
          Fixed vs flexible
        </h2>
        <Word>Confirm</Word>
        <p className="fixed-line">See what's fixed each month.</p>
        <p className="fixed-more">
          <Link to="/bills" className="auth__link">
            Confirm your bills
          </Link>
        </p>
      </Card>
    );
  return (
    <Card as="section" aria-labelledby="money-fixed">
      <h2 className="sk-card__title" id="money-fixed">
        Fixed vs flexible
      </h2>
      {inReview ? null : <Word>{view.word}</Word>}
      <p className="fixed-line">
        {inReview ? splitText(view.current, "Fixed") : line(view.current)}
      </p>
      <FixedVisual view={view} categories={lookups?.categories} linkRoom />
      {noBills(view.current) ? (
        <p className="fixed-more">
          <Link to="/bills" className="auth__link">
            Confirm your bills
          </Link>
        </p>
      ) : null}
      <p className="fixed-more">
        <Link to={`${FIXED_PATH}?month=${asOf}`} className="auth__link">
          Each category, fixed and flexible
        </Link>
      </p>
    </Card>
  );
}
