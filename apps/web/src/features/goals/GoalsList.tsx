import "./goals.css";
import "../entries/entries.css";

import { buttonClass, Card, Chip, Illustration, List } from "@stackd/ui";
import { useId, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import type { Goal } from "../../data/db.ts";
import { formatDay, todayIso } from "../../lib/format.ts";
import { DESKTOP_QUERY, useMediaQuery } from "../../lib/useMediaQuery.ts";
import { ChallengesTab } from "../groups/ChallengesTab.tsx";
import { StreaksTab } from "../streaks/StreaksTab.tsx";
import { CHECKIN_PATH, useCheckin } from "./checkin.ts";
import { GoalRow } from "./GoalCard.tsx";
import { GoalScoreboard } from "./GoalScoreboard.tsx";
import { RainyDayCard } from "./RainyDay.tsx";
import { useGoalCaps } from "./useGoalCaps.ts";
import { useGoals } from "./useGoals.ts";

/**
 * The Goals tab (mockup F4Goals): Jars (every goal kind), Challenges and Streaks (November 19,
 * 2026; on a computer Streaks sits under Jars, so the two panes balance). Splits moved to its own
 * tab on November 11, 2026; an old `?tab=splits` link goes there. Since December 9, 2026 the
 * jars in progress and paused are "Your goals" (`GoalScoreboard`): one row each with Ahead / On
 * track / Behind, in the person's order; reached ones stay folded away. The plan's usage sits above ("Using 3 of 4");
 * every kept goal counts, finished ones too; moving one to templates frees its place.
 */
export function GoalsList() {
  const ids = useId();
  const goals = useGoals();
  const caps = useGoalCaps();
  const [params] = useSearchParams();
  const asked = params.get("tab");
  const [tab, setTab] = useState<"jars" | "challenges" | "streaks">(
    asked === "challenges" || asked === "streaks" ? asked : "jars",
  );
  const desktop = useMediaQuery(DESKTOP_QUERY); // both panes side by side from 900px
  const asOf = todayIso();
  const mine = (goals ?? []).filter((g) => g.group_id === null);
  const going = mine.filter((g) => g.status !== "reached" && !g.paused_at);
  const paused = mine.filter((g) => g.status !== "reached" && g.paused_at);
  const reached = mine.filter((g) => g.status === "reached");
  // Goal check-in (December 9, 2026): a small link while it's due; a quiet one otherwise.
  const checkin = useCheckin(asOf);
  const checkinDue = Boolean(checkin?.period?.in_window && !checkin.done && checkin.goalCount > 0);
  const usage =
    caps.max === null ? null : (
      <p className="jar-usage" role="status">
        <span>
          Using {caps.active} of {caps.max} on your plan
          {caps.challenges > 0
            ? ` · ${caps.challenges} ${caps.challenges === 1 ? "challenge" : "challenges"}`
            : ""}
        </span>
        {caps.full ? (
          <Link to="/me/plan" className="auth__link">
            See plans
          </Link>
        ) : (
          <Chip tone={caps.left === 1 ? "pending" : "neutral"}>{caps.left} left</Chip>
        )}
      </p>
    );
  const folded = (title: string, list: Goal[], note?: string) =>
    list.length === 0 ? null : (
      <details className="jar-group">
        <summary className="jar-group__summary">
          {title} · {list.length}
        </summary>
        {note ? <p className="sk-card__eyebrow">{note}</p> : null}
        <List card aria-label={title}>
          {list.map((g) => (
            <GoalRow key={g.id} goal={g} asOf={asOf} />
          ))}
        </List>
      </details>
    );
  const jars =
    mine.length === 0 && goals ? (
      <>
        <Card as="section" aria-labelledby={`${ids}-empty`}>
          <Illustration name="jar" tone="a2" />
          <h2 className="sk-card__title" id={`${ids}-empty`}>
            What matters to you?
          </h2>
          <Word>Start</Word>
          <p>Pick yours on Home. Or tap + New.</p>
          <Link to="/?focus=priorities" className={buttonClass({ block: true })}>
            Pick my priorities
          </Link>
        </Card>
        {/* Rainy day funds live on Goals, also before the first jar (December 10, 2026). */}
        <RainyDayCard />
      </>
    ) : (
      <>
        {usage}
        {checkinDue && checkin?.period ? (
          <p className="gcheck__due">
            <Link to={CHECKIN_PATH} className="auth__link">
              Check in
            </Link>{" "}
            · due by {formatDay(checkin.period.due_until)}
          </p>
        ) : null}
        {/* Your goals (December 9, 2026): every goal in progress or paused, in the person's
            order, with Ahead / On track / Behind; drag or Move up / down to reorder. First, so
            the person's own goals lead the tab. */}
        {going.length + paused.length > 0 ? (
          <GoalScoreboard
            goals={mine.filter((g) => g.status !== "reached")}
            after={reached.map((g) => g.id)}
            today={asOf}
          />
        ) : null}
        <RainyDayCard />
        {going.length === 0 && !caps.full ? (
          <p className="sk-card__eyebrow">Nothing in progress. Tap + New to start a jar.</p>
        ) : null}
        {checkinDue ? null : (
          <p className="auth__fineprint">
            <Link to={CHECKIN_PATH} className="auth__link">
              Goal check-in
            </Link>
          </p>
        )}
        {folded(
          "Reached",
          reached,
          "Finished jars still count toward your plan. To free a place, open one. Move it to your templates.",
        )}
      </>
    );
  if (asked === "splits") return <Navigate to="/splits" replace />;
  return (
    <>
      <ScreenHeader
        title="Goals"
        actions={
          <Link to="/goals/new" className={buttonClass({ size: "sm", variant: "secondary" })}>
            + New
          </Link>
        }
      />
      {desktop ? null : (
        <fieldset className="segmented segmented--3" style={{ border: 0, margin: 0 }}>
          <legend className="sr-only">Show</legend>
          {(
            [
              ["jars", `Jars · ${mine.length}`],
              ["challenges", "Challenges"],
              ["streaks", "Streaks"],
            ] as const
          ).map(([value, label]) => (
            <label className="segmented__option" key={value}>
              <input
                className="segmented__input"
                type="radio"
                name={`${ids}-tab`}
                value={value}
                checked={tab === value}
                onChange={() => setTab(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      {desktop ? (
        <div className="two-pane">
          <section className="pane" aria-labelledby="jars-pane-h">
            <h2 className="section-title" id="jars-pane-h">
              Jars · {mine.length}
            </h2>
            {jars}
            <h2 className="section-title" id="streaks-pane-h">
              Streaks
            </h2>
            <StreaksTab />
          </section>
          <section className="pane" aria-labelledby="challenges-pane-h">
            <h2 className="section-title" id="challenges-pane-h">
              Challenges
            </h2>
            <ChallengesTab />
          </section>
        </div>
      ) : null}
      {!desktop ? (
        tab === "jars" ? (
          jars
        ) : tab === "challenges" ? (
          <ChallengesTab />
        ) : (
          <StreaksTab />
        )
      ) : null}
      {desktop || tab === "jars" ? (
        <p className="auth__fineprint">Jars are virtual. Logging money here never moves it.</p>
      ) : null}
    </>
  );
}
