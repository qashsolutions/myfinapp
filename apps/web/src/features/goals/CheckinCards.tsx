import { buttonClass, Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { formatDay } from "../../lib/format.ts";
import { CHECKIN_PATH, type CheckinState, dueOnHome, useCheckin } from "./checkin.ts";

/**
 * Home's `checkin` card (December 9, 2026): for a quarterly, yearly or own schedule, only while
 * the check-in is due and not done. A monthly one lives on the Your month card instead, so
 * Home never shows two cards in the first week.
 */
export function CheckinHomeCard({ today }: { today: string }) {
  const state = useCheckin(today);
  if (!state || state.schedule.every === "month" || !dueOnHome(state) || !state.period) return null;
  const n = state.goalCount;
  return (
    <Link
      to={CHECKIN_PATH}
      className="card-link"
      aria-label={`Goal check-in, due by ${formatDay(state.period.due_until)}`}
    >
      <Card as="section" aria-labelledby="home-checkin">
        <h2 className="sk-card__title" id="home-checkin">
          Goal check-in
        </h2>
        <Word>Due</Word>
        <p className="sk-card__eyebrow">
          {n} {n === 1 ? "goal" : "goals"} to look at · by {formatDay(state.period.due_until)}
        </p>
      </Card>
    </Link>
  );
}

/** A monthly check-in to show on the Your month card: in its window with goals; else null. */
export function monthlyCheckin(state: CheckinState | undefined): CheckinState | null {
  return state &&
    state.schedule.every === "month" &&
    state.home &&
    state.goalCount > 0 &&
    state.period?.in_window
    ? state
    : null;
}

/** The Your month card's action: "Check in on goals", or "Goals checked ✓" once done. */
export function CheckinAction({ state }: { state: CheckinState }) {
  return state.done ? (
    <Link to={CHECKIN_PATH} className={buttonClass({ variant: "secondary", block: true })}>
      Goals checked ✓
    </Link>
  ) : (
    <Link to={CHECKIN_PATH} className={buttonClass({ block: true })}>
      Check in on goals
    </Link>
  );
}
