import "../../app/layout/customize.css";

import { Button, buttonClass, Card, Sheet } from "@stackd/ui";
import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { moveCard } from "../../app/layout/cardLayout.ts";
import { Word, wordTone } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { Goal } from "../../data/db.ts";
import { EngineError, type PaceBand, parseAmount } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { useAmountsHidden } from "../../lib/hideAmounts.ts";
import { compareText } from "../../lib/order.ts";
import { ChipsOrOwn, ChoiceChips } from "./CustomValueSheet.tsx";
import { goalCardLine } from "./GoalCard.tsx";
import { StartOverSheet } from "./StartOverSheet.tsx";
import {
  canStartOver,
  type GoalScore,
  SUGGESTED_BAND,
  saveBand,
  useGoalScores,
  usePaceBand,
} from "./useGoalScores.ts";
import { setPriorities } from "./useGoals.ts";

export type ScoreView = "mine" | "behind" | "done";

/** The sort chips: a view only, never the person's order (December 9, 2026). */
export const SCORE_VIEWS: Array<[ScoreView, string]> = [
  ["mine", "Your order"],
  ["behind", "Behind first"],
  ["done", "Closest to done"],
];

const AMOUNT_TEXT = /^\$?[0-9][0-9,]*(\.[0-9]{1,2})?$/;

/** The one word for a goal's row. */
export function scoreWord(s: GoalScore): string {
  switch (s.pace?.status) {
    case "behind":
    case "overdue":
      return "Behind";
    case "ahead":
      return "Ahead";
    case "on_track":
      return "On track";
    case "paused":
      return "Paused";
    case "reached":
      return "Reached";
    case "ongoing":
      return "Ongoing";
    case "start":
      return "Start";
    default:
      return "Check";
  }
}

/** The row's one line: how far ahead or behind, or when it's on track for. */
export function scoreLine(s: GoalScore, today: string): string {
  const p = s.pace;
  const habit = s.goal.kind === "habit";
  const amount = (n: number) => (habit ? `${n} ${n === 1 ? "day" : "days"}` : formatCents(n));
  if (!p) return "Too large to track here";
  switch (p.status) {
    case "behind":
      return `${amount(-(p.gap ?? 0))} behind its pace`;
    case "ahead":
      return `${amount(p.gap ?? 0)} ahead`;
    case "on_track":
      return p.finish_date ? `On track for ${formatDay(p.finish_date)}` : "On track";
    case "start":
      return compareText(s.goal.start_date, today) > 0
        ? `Starts ${formatDay(s.goal.start_date)}`
        : "Nothing in yet";
    case "paused":
      return "Paused for now";
    case "reached":
      return "Reached its target";
    case "overdue":
      return p.finish_date ? `Date passed ${formatDay(p.finish_date)}` : "Date passed";
    default:
      return s.goal.is_ongoing ? (goalCardLine(s.goal) ?? "No date set") : "No date set";
  }
}

/** "$200.00 of $500.00" (days for a habit) under the bar, from `goals.progress`. */
export function scoreAmount(s: GoalScore): string {
  const p = s.progress;
  if (!p) return "";
  return s.goal.kind === "habit"
    ? `${p.current} of ${p.target} days`
    : `${formatCents(p.current)} of ${formatCents(p.target)}`;
}

/** A view of the rows; "mine" keeps the person's order. Ties keep it too. */
export function sortScores(scores: GoalScore[], view: ScoreView): GoalScore[] {
  const indexed = scores.map((s, i) => ({ s, i }));
  if (view === "behind") {
    const rank = (s: GoalScore) =>
      s.pace?.status === "behind" || s.pace?.status === "overdue" ? 0 : 1;
    indexed.sort(
      (a, b) =>
        rank(a.s) - rank(b.s) ||
        (rank(a.s) === 0 ? (a.s.pace?.gap ?? 0) - (b.s.pace?.gap ?? 0) : 0) ||
        a.i - b.i,
    );
  } else if (view === "done") {
    const done = (s: GoalScore) => (s.progress ? s.progress.display_bps : -1);
    indexed.sort((a, b) => done(b.s) - done(a.s) || a.i - b.i);
  }
  return indexed.map((x) => x.s);
}

function bandValue(band: PaceBand): string {
  return band.kind === "cents" ? `cents:${band.cents}` : band.kind;
}

/** "On track means": one period (suggested), two periods, or the person's own amount. */
export function PaceBandSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { db } = useDb();
  const ids = useId();
  const band = usePaceBand() ?? SUGGESTED_BAND;
  const hidden = useAmountsHidden();
  const [error, setError] = useState<string | null>(null);
  async function pick(v: string) {
    setError(null);
    if (v === "period" || v === "two_periods") {
      await saveBand(db, { kind: v });
      return;
    }
    try {
      const cents = await parseAmount(v.slice("own:".length));
      if (cents <= 0) {
        setError("Enter an amount over $0.");
        return;
      }
      await saveBand(db, { kind: "cents", cents });
    } catch (err) {
      setError(
        err instanceof EngineError && err.code === "too_large"
          ? "That amount is too large."
          : "Enter an amount, like 25.",
      );
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="On track means">
      <p className="auth__hint">How far from its pace still counts.</p>
      <ChipsOrOwn
        key={bandValue(band)}
        name={`${ids}-band`}
        legend="Within"
        options={[
          ["period", "One period (suggested)"],
          ["two_periods", "Two periods"],
        ]}
        value={bandValue(band)}
        onPick={(v) => void pick(v)}
        display={() =>
          band.kind === "cents" && !hidden ? formatCents(band.cents).replace(/^\$/, "") : ""
        }
        own={{
          label: "Or your own amount",
          placeholder: "25",
          inputMode: "decimal",
          parse: (text) => {
            const t = text.trim();
            if (!AMOUNT_TEXT.test(t)) return { error: "Enter an amount, like 25." };
            if (!/[1-9]/.test(t)) return { error: "Enter an amount over $0." };
            return { value: `own:${t}` };
          },
        }}
      />
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="auth__fineprint">A period is one week, or one payday.</p>
      <Button
        variant="secondary"
        block
        onClick={() => {
          setError(null);
          void saveBand(db, SUGGESTED_BAND);
        }}
      >
        Back to suggested
      </Button>
      <Button block onClick={onClose}>
        Done
      </Button>
    </Sheet>
  );
}

/**
 * Your goals (December 9, 2026; spec "Your goals"): every goal in progress with its word (Ahead,
 * On track, Behind, …), one line and a bar, in the person's order. Drag or Move up / down to
 * reorder (saved as priority); the sort chips only change the view. Adjust sets how close
 * counts as on track; each row's … menu can start a goal over from today.
 */
export function GoalScoreboard({
  goals,
  after = [],
  today,
  orderOnly = false,
}: {
  goals: Goal[];
  /** Goals not on the board (reached ones), kept after it when the order is saved. */
  after?: string[];
  today: string;
  /**
   * Only the person's order (What matters to you?, December 9, 2026): drag and Move up / down,
   * with no sort views, Adjust or … menu, so nothing on that step reads as a ranking.
   */
  orderOnly?: boolean;
}) {
  const { db } = useDb();
  const ids = useId();
  const scores = useGoalScores(goals, today);
  const [view, setView] = useState<ScoreView>("mine");
  const [adjust, setAdjust] = useState(false);
  const [menu, setMenu] = useState<GoalScore | null>(null);
  const [restart, setRestart] = useState<Goal | null>(null);
  const [said, setSaid] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [order, setOrder] = useState<string[]>(goals.map((g) => g.id));
  const latest = useRef(order);
  const list = useRef<HTMLOListElement>(null);
  const goalKey = goals.map((g) => g.id).join(",");
  // Follow the saved order, except mid-drag (the row under the finger stays put).
  // biome-ignore lint/correctness/useExhaustiveDependencies: goalKey stands for the order
  useEffect(() => {
    if (dragging) return;
    const next = goals.map((g) => g.id);
    latest.current = next;
    setOrder(next);
  }, [goalKey, dragging]);

  const byId = new Map((scores ?? []).map((s) => [s.goal.id, s]));
  const titleOf = (id: string) => goals.find((g) => g.id === id)?.title ?? "";
  const mineRows = order.map((id) => byId.get(id)).filter((s): s is GoalScore => !!s);
  const rows = view === "mine" ? mineRows : sortScores(scores ?? [], view);
  const canMove = view === "mine" && rows.length > 1;

  async function save(next: string[]) {
    latest.current = next;
    setOrder(next);
    await setPriorities(db, [...next, ...after]);
  }
  function move(id: string, by: number) {
    const now = latest.current;
    const from = now.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= now.length) return;
    void save(moveCard(now, from, to));
    setSaid(`${titleOf(id)} moved to ${to + 1} of ${now.length}`);
  }
  function startDrag(e: PointerEvent<HTMLButtonElement>, id: string) {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(id);
  }
  function dragOver(e: PointerEvent<HTMLButtonElement>, id: string) {
    if (dragging !== id || !list.current) return;
    const items = [...list.current.querySelectorAll<HTMLElement>("[data-goal]")];
    const over = items.findIndex((r) => {
      const box = r.getBoundingClientRect();
      return e.clientY >= box.top && e.clientY <= box.bottom;
    });
    const now = latest.current;
    const from = now.indexOf(id);
    if (over >= 0 && over !== from) void save(moveCard(now, from, over));
  }
  function endDrag(id: string) {
    if (dragging !== id) return;
    setSaid(`${titleOf(id)} is now ${latest.current.indexOf(id) + 1} of ${latest.current.length}`);
    setDragging(null);
  }

  const behind = (scores ?? []).filter(
    (s) => s.pace?.status === "behind" || s.pace?.status === "overdue",
  ).length;
  const onPace = (scores ?? []).some(
    (s) => s.pace?.status === "on_track" || s.pace?.status === "ahead",
  );
  const word = behind > 0 ? "Behind" : onPace ? "On track" : "Start";
  const line = !scores
    ? "Working it out"
    : behind > 0
      ? `${behind} of ${scores.length} behind their pace`
      : onPace
        ? "No goal is behind its pace"
        : "Add money to get going";

  return (
    <Card as="section" aria-labelledby={`${ids}-h`} className="gscore">
      <div className="gscore__head">
        <h2 className="sk-card__title" id={`${ids}-h`}>
          Your goals
        </h2>
        {orderOnly ? null : (
          <Button size="sm" variant="secondary" onClick={() => setAdjust(true)}>
            Adjust
          </Button>
        )}
      </div>
      <Word>{word}</Word>
      <p className="sk-card__eyebrow" role="status">
        {line}
      </p>
      {rows.length > 1 && !orderOnly ? (
        <div className="gscore__views">
          <ChoiceChips
            name={`${ids}-view`}
            options={SCORE_VIEWS}
            value={view}
            onPick={(v) => setView(v as ScoreView)}
          />
        </div>
      ) : null}
      <ol ref={list} className="gscore__list" aria-label="Your goals">
        {rows.map((s, i) => {
          const g = s.goal;
          const w = scoreWord(s);
          const pct = s.progress ? Math.round(s.progress.display_bps / 100) : 0;
          return (
            <li
              key={g.id}
              data-goal={g.id}
              className={`gscore__row${dragging === g.id ? " gscore__row--dragging" : ""}`}
            >
              {canMove ? (
                <button
                  type="button"
                  className="customize__handle"
                  aria-label={`Drag ${g.title}`}
                  onPointerDown={(e) => startDrag(e, g.id)}
                  onPointerMove={(e) => dragOver(e, g.id)}
                  onPointerUp={() => endDrag(g.id)}
                  onPointerCancel={() => endDrag(g.id)}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M8 6h.01M16 6h.01M8 12h.01M16 12h.01M8 18h.01M16 18h.01"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              ) : null}
              <Link to={`/goals/${g.id}`} className="gscore__link">
                <span className={`gscore__word word--${wordTone(w)}`}>{w}</span>
                <span className="gscore__name">{g.title}</span>
                <span className="gscore__line">{scoreLine(s, today)}</span>
                <span className="gscore__bar" aria-hidden="true">
                  <span
                    className={`gscore__fill gscore__fill--${wordTone(w)}`}
                    style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
                  />
                </span>
                {s.progress ? <span className="gscore__amount">{scoreAmount(s)}</span> : null}
              </Link>
              {canMove ? (
                <span className="customize__moves">
                  <button
                    type="button"
                    className="customize__move"
                    aria-label={`Move ${g.title} up`}
                    disabled={i === 0}
                    onClick={() => move(g.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="customize__move"
                    aria-label={`Move ${g.title} down`}
                    disabled={i === rows.length - 1}
                    onClick={() => move(g.id, 1)}
                  >
                    ↓
                  </button>
                </span>
              ) : null}
              {orderOnly ? null : (
                <button
                  type="button"
                  className="gscore__more"
                  aria-label={`More for ${g.title}`}
                  onClick={() => setMenu(s)}
                >
                  …
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <p className="sr-only" role="status">
        {said}
      </p>
      {view === "mine" ? null : <p className="auth__fineprint">A view only. Your order stays.</p>}
      <PaceBandSheet open={adjust} onClose={() => setAdjust(false)} />
      <Sheet open={menu !== null} onClose={() => setMenu(null)} title={menu?.goal.title ?? ""}>
        {menu ? (
          <>
            <Link
              to={`/goals/${menu.goal.id}`}
              className={buttonClass({ variant: "secondary", block: true })}
            >
              Open goal
            </Link>
            {canStartOver(menu.goal, menu.pace, today) ? (
              <Button
                block
                onClick={() => {
                  setRestart(menu.goal);
                  setMenu(null);
                }}
              >
                Start over from today
              </Button>
            ) : (
              <p className="auth__fineprint">Start over works on a goal under way.</p>
            )}
          </>
        ) : null}
      </Sheet>
      <StartOverSheet goal={restart} today={today} onClose={() => setRestart(null)} />
    </Card>
  );
}
