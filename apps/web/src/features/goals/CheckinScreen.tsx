import "./goals.css";
import "../auth/auth.css";

import { Button, buttonClass, Card, Sheet, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Goal, type GoalStatus, ignoreClosed } from "../../data/db.ts";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { AccountsCheckCard } from "../accountscheck/AccountsCheckScreen.tsx";
import { showUndo } from "../entries/undoToast.ts";
import { ChipsOrOwn } from "./CustomValueSheet.tsx";
import {
  backToSuggested,
  type CheckinPeriod,
  type CheckinSchedule,
  type CheckinState,
  checkinGoals,
  everyText,
  isSuggested,
  MAX_MONTHS,
  MAX_WEEKS,
  MAX_WINDOW,
  markCheckinDone,
  markLooked,
  type PeriodChange,
  periodChange,
  periodText,
  SUGGESTED_WINDOW,
  saveCheckin,
  setCheckinHome,
  useCheckin,
  WINDOW_CHOICES,
  windowText,
} from "./checkin.ts";
import {
  ChangeAmountSheet,
  ChangeDateSheet,
  canChangeAmount,
  canChangeDate,
} from "./GoalEditSheets.tsx";
import { scoreLine, scoreWord } from "./GoalScoreboard.tsx";
import { StartOverSheet } from "./StartOverSheet.tsx";
import { canStartOver, type GoalScore, useGoalScores } from "./useGoalScores.ts";
import { periodSpend, setPaused, useGoals } from "./useGoals.ts";

/**
 * Goal check-in (owner request, December 9, 2026; spec "Goal check-in"): `/goals/check-in`.
 * Every goal in progress or paused, in the person's order, with its word, what changed this
 * period and what to do about it: Keep, Change amount, Change date, Pause / Resume, Start over,
 * Done with it. "Done for now" marks the period done. Nothing is sent anywhere.
 */
export function CheckinScreen() {
  const today = todayIso();
  const { db } = useDb();
  const state = useCheckin(today);
  const all = useGoals();
  const goals = all ? checkinGoals(all) : undefined;
  const scores = useGoalScores(goals, today);
  const changes = usePeriodChanges(goals, state?.period?.start ?? null, today);
  const [params, setParams] = useSearchParams();
  const adjust = params.get("adjust") === "1";
  const setAdjust = (on: boolean) => setParams(on ? { adjust: "1" } : {}, { replace: true });
  const [amountOf, setAmountOf] = useState<Goal | null>(null);
  const [dateOf, setDateOf] = useState<Goal | null>(null);
  const [restart, setRestart] = useState<Goal | null>(null);
  const [finish, setFinish] = useState<Goal | null>(null);

  const period = state?.period ?? null;
  const looked = (g: Goal) => {
    if (period) void markLooked(db, period.key, g.id).catch(ignoreClosed);
  };
  async function finishGoal(g: Goal) {
    const before: GoalStatus = g.status;
    await db.goals.update(g.id, { status: "archived", updated_at: new Date().toISOString() });
    setFinish(null);
    showUndo(`${g.title} is done`, () => {
      void db.goals
        .update(g.id, { status: before, updated_at: new Date().toISOString() })
        .catch(ignoreClosed);
    });
  }
  async function doneForNow() {
    if (!period) return;
    const key = period.key;
    await markCheckinDone(db, key, true);
    showUndo("Check-in done", () => {
      void markCheckinDone(db, key, false).catch(ignoreClosed);
    });
  }

  return (
    <>
      <ScreenHeader
        title="Goal check-in"
        back="/goals"
        actions={
          <Button size="sm" variant="secondary" onClick={() => setAdjust(true)}>
            Adjust
          </Button>
        }
      />
      <CheckinSummary state={state} />
      {goals && goals.length === 0 ? (
        <Card as="section" aria-label="No goals">
          <Word>Start</Word>
          <p>No goals to check yet. Start one below.</p>
          <Link to="/goals/new" className={buttonClass({ variant: "secondary" })}>
            + New
          </Link>
        </Card>
      ) : null}
      {goals && goals.length > 0 && !scores ? (
        <p className="sr-only" role="status">
          Working it out
        </p>
      ) : null}
      {(scores ?? []).map((s) => (
        <CheckinGoal
          key={s.goal.id}
          score={s}
          today={today}
          change={changes?.get(s.goal.id)}
          looked={state?.looked.includes(s.goal.id) ?? false}
          onKeep={() => looked(s.goal)}
          onAmount={() => setAmountOf(s.goal)}
          onDate={() => setDateOf(s.goal)}
          onPause={(paused) => {
            looked(s.goal);
            void setPaused(db, s.goal, paused, today).catch(ignoreClosed);
          }}
          onStartOver={() => setRestart(s.goal)}
          onFinish={() => setFinish(s.goal)}
        />
      ))}
      {goals && goals.length > 1 ? (
        <p className="gcheck__order">
          <Link to="/goals" className="auth__link">
            Change your order
          </Link>
        </p>
      ) : null}
      {state ? <RestOf schedule={state.schedule} /> : null}
      <CheckinExtras period={period} />
      {period && goals && goals.length > 0 ? (
        state?.done ? (
          <Button
            variant="secondary"
            block
            onClick={() => void markCheckinDone(db, period.key, false).catch(ignoreClosed)}
          >
            Open it again
          </Button>
        ) : (
          <Button block onClick={() => void doneForNow().catch(ignoreClosed)}>
            Done for now
          </Button>
        )
      ) : null}
      <CheckinScheduleSheet open={adjust} onClose={() => setAdjust(false)} state={state} />
      <ChangeAmountSheet
        goal={amountOf}
        today={today}
        onClose={() => setAmountOf(null)}
        onChanged={looked}
      />
      <ChangeDateSheet
        goal={dateOf}
        today={today}
        onClose={() => setDateOf(null)}
        onChanged={looked}
      />
      <StartOverSheet
        goal={restart}
        today={today}
        onClose={() => setRestart(null)}
        onDone={looked}
      />
      <Sheet open={finish !== null} onClose={() => setFinish(null)} title="Done with this goal?">
        <p>It leaves your list. Its history stays.</p>
        <Button block onClick={() => finish && void finishGoal(finish).catch(ignoreClosed)}>
          Done with it
        </Button>
        <Button variant="secondary" block onClick={() => setFinish(null)}>
          Keep it
        </Button>
      </Sheet>
    </>
  );
}

/** The word first: Due in the window, Done once marked, else Next with the next start. */
export function checkinWord(state: CheckinState): "Due" | "Done" | "Next" {
  if (state.done) return "Done";
  return state.period?.in_window ? "Due" : "Next";
}

function CheckinSummary({ state }: { state: CheckinState | undefined }) {
  if (!state) return null;
  const p = state.period;
  const word = checkinWord(state);
  return (
    <Card as="section" aria-labelledby="gcheck-h">
      <h2 className="sk-card__title" id="gcheck-h">
        Your check-in
      </h2>
      <Word>{word}</Word>
      <p className="sk-card__eyebrow" role="status">
        {!p
          ? "Nothing due"
          : word === "Done"
            ? `Done for ${periodText(state.schedule, p)}`
            : word === "Due"
              ? `Due by ${formatDay(p.due_until)}`
              : `Next one ${formatDay(p.next_start)}`}
      </p>
      <p className="auth__fineprint">
        {everyText(state.schedule)}, {windowText(state.schedule.window_days).toLowerCase()}
      </p>
    </Card>
  );
}

/** "This period: +$40.00 saved", from `goals.progress` (checkin.periodChange). */
export function changeLine(goal: Goal, c: PeriodChange | null | undefined): string {
  if (c === undefined) return "";
  if (c === null) return "This period: too large to show";
  const v = c.value;
  switch (c.kind) {
    case "saved":
      return v > 0
        ? `This period: +${formatCents(v)} saved`
        : v < 0
          ? `This period: ${formatCents(-v)} taken out`
          : "This period: nothing new yet";
    case "paid":
      return v > 0
        ? `This period: ${formatCents(v)} paid off`
        : v < 0
          ? `This period: balance up ${formatCents(-v)}`
          : "This period: no change yet";
    case "checkins":
      return `This period: ${v} ${v === 1 ? "check-in" : "check-ins"}`;
    default:
      return goal.kind === "spend_less" ? `This month: ${formatCents(v)} spent` : "";
  }
}

function CheckinGoal({
  score,
  today,
  change,
  looked,
  onKeep,
  onAmount,
  onDate,
  onPause,
  onStartOver,
  onFinish,
}: {
  score: GoalScore;
  today: string;
  change: PeriodChange | null | undefined;
  looked: boolean;
  onKeep: () => void;
  onAmount: () => void;
  onDate: () => void;
  onPause: (paused: boolean) => void;
  onStartOver: () => void;
  onFinish: () => void;
}) {
  const g = score.goal;
  const id = `gcheck-goal-${g.id}`;
  const [changing, setChanging] = useState(false);
  const pick = (run: () => void) => {
    setChanging(false);
    run();
  };
  return (
    <Card as="section" aria-labelledby={id} className="gcheck__goal">
      <h2 className="sk-card__title" id={id}>
        <Link to={`/goals/${g.id}`} className="gcheck__name">
          {g.title}
        </Link>
      </h2>
      <Word>{scoreWord(score)}</Word>
      <p className="sk-card__eyebrow">{scoreLine(score, today)}</p>
      <p className="gcheck__change">{changeLine(g, change)}</p>
      {looked ? <p className="gcheck__looked">Looked at ✓</p> : null}
      <div className="gcheck__actions">
        <Button size="sm" onClick={onKeep}>
          Keep
        </Button>
        {/* The rest behind one button, so a long list of goals stays short (Dec 9 phone check). */}
        <Button size="sm" variant="secondary" onClick={() => setChanging(true)}>
          Change
        </Button>
      </div>
      <Sheet open={changing} onClose={() => setChanging(false)} title={`Change ${g.title}`}>
        <div className="gcheck__sheet">
          {canChangeAmount(g) ? (
            <Button variant="secondary" block onClick={() => pick(onAmount)}>
              Change amount
            </Button>
          ) : null}
          {canChangeDate(g) ? (
            <Button variant="secondary" block onClick={() => pick(onDate)}>
              Change date
            </Button>
          ) : null}
          <Button variant="secondary" block onClick={() => pick(() => onPause(!g.paused_at))}>
            {g.paused_at ? "Resume" : "Pause"}
          </Button>
          {canStartOver(g, score.pace, today) ? (
            <Button variant="secondary" block onClick={() => pick(onStartOver)}>
              Start over
            </Button>
          ) : null}
          <Button variant="secondary" block onClick={() => pick(onFinish)}>
            Done with it
          </Button>
        </div>
      </Sheet>
    </Card>
  );
}

/** Each goal's change this period, by id; undefined while reading. */
function usePeriodChanges(
  given: Goal[] | undefined,
  start: string | null,
  today: string,
): Map<string, PeriodChange | null> | undefined {
  const { db } = useDb();
  // Callers pass a fresh array each render; the goals only change when a row does.
  const key = given ? JSON.stringify(given) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the rows
  const goals = useMemo(() => given, [key]);
  const inputs = useLiveQuery(async () => {
    if (!goals || !start) return undefined;
    const ids = goals.map((g) => g.id);
    const events = ids.length ? await db.goal_events.where("goal_id").anyOf(ids).toArray() : [];
    const spend = new Map<string, number>();
    for (const g of goals)
      if (g.kind === "spend_less") spend.set(g.id, await periodSpend(db, g, today));
    return { events, spend };
  }, [db, goals, start, today]);
  const [out, setOut] = useState<Map<string, PeriodChange | null> | undefined>(undefined);
  useEffect(() => {
    if (!goals || !inputs || !start) return;
    let alive = true;
    void (async () => {
      const m = new Map<string, PeriodChange | null>();
      for (const g of goals)
        m.set(
          g.id,
          await periodChange(
            g,
            inputs.events.filter((e) => e.goal_id === g.id),
            start,
            today,
            inputs.spend.get(g.id) ?? 0,
          ),
        );
      if (alive) setOut(m);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [goals, inputs, start, today]);
  return out;
}

/** "The rest of your month": Your month, Your year, the quarter in Money in & out. */
function RestOf({ schedule }: { schedule: CheckinSchedule }) {
  const [title, to, label] =
    schedule.every === "month"
      ? ["The rest of your month", "/month-review", "See Your month"]
      : schedule.every === "year"
        ? ["The rest of your year", "/year-review", "See Your year"]
        : schedule.every === "quarter"
          ? ["The rest of your quarter", "/money?range=Quarter", "See the last 3 months"]
          : ["The rest of your money", "/money", "See Money in & out"];
  // A plain link, not a card with a word: "More" read as a warning in amber (Dec 9 check).
  return (
    <Link
      to={to}
      className={buttonClass({ variant: "secondary", block: true })}
      aria-label={`${label}: ${title.toLowerCase()}`}
    >
      {label}
    </Link>
  );
}

/**
 * "Anything missing?" (owner, December 9, 2026): the kinds of account not yet answered, or a
 * "Not now" from an earlier check-in period. Hidden when there are none.
 */
export function CheckinExtras(_: { period: CheckinPeriod | null }) {
  return <AccountsCheckCard />;
}

function everyValue(s: CheckinSchedule): string {
  return s.every === "weeks" || s.every === "months" ? `${s.every}:${s.n}` : s.every;
}

function everyDisplay(v: string): string {
  const [kind, n] = v.split(":");
  if (kind === "weeks") return n === "1" ? "1 week" : `${n} weeks`;
  if (kind === "months") return n === "1" ? "1 month" : `${n} months`;
  return "";
}

/** "6 weeks", "2 months", "6w" or "2 mo": an own schedule, or a message. */
export function parseEvery(text: string): { value: string } | { error: string } {
  const m = /^\s*([0-9]{1,6})\s*(w|wk|wks|week|weeks|m|mo|mos|month|months)\s*$/i.exec(text);
  if (!m) return { error: "Enter like 6 weeks or 2 months." };
  const months = (m[2] ?? "").toLowerCase().startsWith("m");
  const n = parseWholeNumber(m[1] ?? "", 1, months ? MAX_MONTHS : MAX_WEEKS);
  if (n === null)
    return {
      error: months ? `Every: 1 to ${MAX_MONTHS} months.` : `Every: 1 to ${MAX_WEEKS} weeks.`,
    };
  return { value: `${months ? "months" : "weeks"}:${n}` };
}

/** Adjust the check-in: how often, when it's due, Home, and Back to suggested. */
export function CheckinScheduleSheet({
  open,
  onClose,
  state,
}: {
  open: boolean;
  onClose: () => void;
  state: CheckinState | undefined;
}) {
  const { db } = useDb();
  const today = todayIso();
  const s = state?.schedule;
  function pickEvery(v: string) {
    if (!s) return;
    const [kind, n] = v.split(":");
    const every =
      kind === "weeks" || kind === "months" || kind === "quarter" || kind === "year"
        ? kind
        : "month";
    void saveCheckin(db, { every, n: n ? Number(n) : 1, window_days: s.window_days }, today).catch(
      ignoreClosed,
    );
  }
  function pickWindow(v: string) {
    if (!s) return;
    void saveCheckin(db, { every: s.every, n: s.n, window_days: Number(v) }, today).catch(
      ignoreClosed,
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title="Your check-in">
      {s && state ? (
        <>
          <ChipsOrOwn
            key={`every-${everyValue(s)}`}
            name="gcheck-every"
            legend="How often"
            options={[
              ["month", "Monthly (suggested)"],
              ["quarter", "Quarterly"],
              ["year", "Yearly"],
            ]}
            value={everyValue(s)}
            display={everyDisplay}
            onPick={pickEvery}
            own={{
              label: "Or your own, like 6 weeks",
              placeholder: "6 weeks or 2 months",
              inputMode: "text",
              parse: parseEvery,
            }}
          />
          <ChipsOrOwn
            key={`window-${s.window_days}`}
            name="gcheck-window"
            legend="When it's due"
            options={[
              [String(SUGGESTED_WINDOW), "First week (suggested)"],
              ...WINDOW_CHOICES.map((n) => [String(n), `First ${n} days`] as [string, string]),
            ]}
            value={String(s.window_days)}
            onPick={pickWindow}
            own={{
              label: "Your own number of days",
              placeholder: `1 to ${MAX_WINDOW}`,
              parse: (text) => {
                const n = parseWholeNumber(text, 1, MAX_WINDOW);
                return n === null
                  ? { error: `Within: 1 to ${MAX_WINDOW} days.` }
                  : { value: String(n) };
              },
            }}
          />
          <Toggle
            checked={!state.home}
            onChange={(off) => void setCheckinHome(db, !off).catch(ignoreClosed)}
            label="Don't remind me on Home"
            description="This screen stays under Goals"
          />
          <Button
            variant="secondary"
            block
            onClick={() => void backToSuggested(db, today).catch(ignoreClosed)}
          >
            Back to suggested
          </Button>
          {isSuggested(s) ? <p className="auth__fineprint">Monthly, the first week.</p> : null}
        </>
      ) : null}
      <Button block onClick={onClose}>
        Done
      </Button>
    </Sheet>
  );
}
