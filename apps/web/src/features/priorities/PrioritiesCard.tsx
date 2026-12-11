import "./priorities.css";
import "../auth/auth.css";
import "../goals/goals.css";

import { Button, Card, Sheet } from "@stackd/ui";
import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import { DragHandle, MoveButtons, useDragOrder } from "../../app/layout/useDragOrder.tsx";
import { Word, wordTone } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { Goal } from "../../data/db.ts";
import { customJar } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { PlanLimit } from "../billing/PlanLimit.tsx";
import { showUndo } from "../entries/undoToast.ts";
import { progressText } from "../goals/GoalCard.tsx";
import { scoreWord } from "../goals/GoalScoreboard.tsx";
import { customMessage } from "../goals/goalMessages.ts";
import { isRainyJar, type Rainy, StartSheet, useRainyOffer } from "../goals/RainyDay.tsx";
import { useGoalCaps } from "../goals/useGoalCaps.ts";
import { firstBehind, type GoalScore, useGoalScores } from "../goals/useGoalScores.ts";
import { useGoals } from "../goals/useGoals.ts";
import { PriorityPicker } from "./PriorityPicker.tsx";
import {
  changePriorities,
  healStructure,
  leaveAsIs,
  linkJar,
  ownJars,
  PRIORITIES_SETTING,
  type Priority,
  pickFor,
  restorePriorities,
  savePriorities,
  unlinkJars,
  usePriorities,
} from "./priorities.ts";
import { ShapeJar } from "./ShapeJar.tsx";

/** The id Home's card answers to (`/?focus=priorities`, search, Make Qash yours). */
export const PRIORITIES_TARGET = "priorities";

/**
 * What matters to you (owner, December 9, 2026; spec of the same name): Home's card for the
 * person's priorities, in their own order. With none yet it is the menu; after that, the list:
 * drag or Move up / down, and for each one its jars with their word, or three choices (Make a
 * jar, suggested; Use a jar I have; No jar for now). Jars not in any priority wait under "Not
 * linked yet" until linked or left as is. Nothing here suggests an order: it is the person's.
 */
export function PrioritiesCard({ today }: { today: string }) {
  const { db } = useDb();
  const ids = useId();
  const list = usePriorities();
  const goals = useGoals();
  const caps = useGoalCaps();
  const [editing, setEditing] = useState(false);
  const [makeFor, setMakeFor] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [useFor, setUseFor] = useState<string | null>(null);
  const [anotherFor, setAnotherFor] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renameFor, setRenameFor] = useState<string | null>(null);
  const [removeFor, setRemoveFor] = useState<string | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ goalId: string; to: string } | null>(null);

  const rows = list ?? [];
  const known = new Set(rows.map((p) => p.id));
  const jars = ownJars(goals ?? []);
  const linkedTo = (g: Goal): string | null =>
    g.priority_id != null && known.has(g.priority_id) ? g.priority_id : null;
  const linked = jars.filter((g) => linkedTo(g) !== null);
  // Every jar on Home lives here (December 10, 2026: the old Jars and Rainy day funds cards folded
  // in): linked ones under their priority, rainy-day ones grouped at the end, the rest below.
  const rainyJars = jars.filter((g) => linkedTo(g) === null && isRainyJar(g));
  const otherJars = jars.filter((g) => linkedTo(g) === null && !isRainyJar(g));
  const scores = useGoalScores([...linked, ...rainyJars, ...otherJars], today);
  const rainy = useRainyOffer();
  const [startRainy, setStartRainy] = useState<Rainy | null>(null);
  const byId = (id: string | null) => rows.find((p) => p.id === id);
  const drag = useDragOrder(
    rows.map((p) => p.id),
    (next) =>
      changePriorities(db, (now) => [
        ...next.map((id) => now.find((p) => p.id === id)).filter((p): p is Priority => !!p),
        ...now.filter((p) => !next.includes(p.id)),
      ]).then(() => undefined),
    (id) => byId(id)?.label ?? "",
  );

  if (list === undefined || goals === undefined) return null;

  async function saveMenu(next: Priority[]) {
    const before = healStructure((await db.settings.get(PRIORITIES_SETTING))?.value);
    const removed = before.filter((p) => !next.some((n) => n.id === p.id));
    const links = await unlinkJars(
      db,
      removed.map((p) => p.id),
    );
    // A priority kept keeps what it had (No jar for now); new ones come in as picked.
    await savePriorities(
      db,
      next.map((n) => before.find((b) => b.id === n.id) ?? n),
    );
    setEditing(false);
    if (removed.length > 0)
      showUndo(
        removed.length === 1
          ? `${removed[0]?.label} removed. Its jars stay.`
          : `${removed.length} removed. Their jars stay.`,
        () => void restorePriorities(db, before, links),
      );
  }

  async function remove(p: Priority) {
    const before = healStructure((await db.settings.get(PRIORITIES_SETTING))?.value);
    const links = await unlinkJars(db, [p.id]);
    await changePriorities(db, (now) => now.filter((x) => x.id !== p.id));
    setRemoveFor(null);
    showUndo(`${p.label} removed. Its jars stay.`, () => void restorePriorities(db, before, links));
  }

  function openMake(id: string) {
    setFull(false);
    setAnotherFor(null);
    setUseFor(null);
    setMakeFor(id);
  }

  async function takeJar(goal: Goal, to: string) {
    const from = linkedTo(goal);
    if (from !== null && from !== to) {
      setMoving({ goalId: goal.id, to });
      return;
    }
    await linkJar(db, goal.id, to);
    setUseFor(null);
  }

  const makeTarget = byId(makeFor);
  const useTarget = byId(useFor);
  const anotherTarget = byId(anotherFor);
  const menuTarget = byId(menuFor);
  const removeTarget = byId(removeFor);
  const renameTarget = byId(renameFor);
  const linkGoal = jars.find((g) => g.id === linkFor);
  const movingGoal = jars.find((g) => g.id === moving?.goalId);
  const loose = otherJars.filter((g) => !g.priority_left_as_is);
  const leftAlone = otherJars.filter((g) => g.priority_left_as_is);
  const scoreOf = (g: Goal) => scores?.find((x) => x.goal.id === g.id);
  // The first jar behind in the person's order, as the old Jars card said it.
  const late = firstBehind(scores);
  const withJar = rows.filter((p) => linked.some((g) => g.priority_id === p.id)).length;
  const head = `${ids}-h`;

  if (rows.length === 0 || editing)
    return (
      <Card as="section" id={PRIORITIES_TARGET} aria-labelledby={head} className="prio">
        <h2 className="sk-card__title" id={head}>
          What matters to you
        </h2>
        <Word>{editing ? "Yours" : "Start"}</Word>
        <p className="sk-card__eyebrow">Pick what matters. Drag to order.</p>
        <PriorityPicker
          key={editing ? "edit" : "new"}
          initial={editing ? rows : []}
          onSave={saveMenu}
          onCancel={editing ? () => setEditing(false) : undefined}
        />
      </Card>
    );

  return (
    <Card as="section" id={PRIORITIES_TARGET} aria-labelledby={head} className="prio">
      <div className="prio__head">
        <h2 className="sk-card__title" id={head}>
          What matters to you
        </h2>
        <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
          Edit
        </Button>
      </div>
      <Word>Yours</Word>
      <p className="sk-card__eyebrow">
        {rows.length} {rows.length === 1 ? "priority" : "priorities"} · {withJar} with a jar
      </p>
      {late ? <p className="prio__behind">{behindText(late)}</p> : null}
      <ol ref={drag.listRef} className="prio__list" aria-label="Your priorities">
        {drag.order.map((id, i) => {
          const p = byId(id);
          if (!p) return null;
          const mine = linked.filter((g) => g.priority_id === p.id);
          const many = drag.order.length > 1;
          return (
            <li
              key={p.id}
              data-drag-row
              className={`prio__row${drag.dragging === p.id ? " prio__row--dragging" : ""}`}
              aria-labelledby={`${ids}-${p.id}`}
            >
              <div className="prio__row-head">
                {many ? <DragHandle drag={drag} id={p.id} name={p.label} /> : null}
                <span className="prio__num" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="prio__label" id={`${ids}-${p.id}`}>
                  {p.label}
                </span>
                {many ? (
                  <MoveButtons
                    drag={drag}
                    id={p.id}
                    name={p.label}
                    index={i}
                    count={drag.order.length}
                  />
                ) : null}
                <button
                  type="button"
                  className="prio__more"
                  aria-label={`More for ${p.label}`}
                  onClick={() => setMenuFor(p.id)}
                >
                  …
                </button>
              </div>
              {mine.length > 0 ? (
                <>
                  <ul className="prio__jars" aria-label={`Jars for ${p.label}`}>
                    {mine.map((g) => (
                      <li key={g.id}>
                        <JarLine goal={g} score={scoreOf(g)} />
                      </li>
                    ))}
                  </ul>
                  <Button size="sm" variant="ghost" onClick={() => setAnotherFor(p.id)}>
                    + Another jar
                  </Button>
                </>
              ) : p.no_jar ? (
                <div className="prio__choices">
                  <span className="prio__none">No jar</span>
                  <Button size="sm" variant="secondary" onClick={() => openMake(p.id)}>
                    Make a jar
                  </Button>
                </div>
              ) : (
                <div className="prio__choices">
                  <Button size="sm" onClick={() => openMake(p.id)}>
                    Make a jar (suggested)
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setUseFor(p.id)}>
                    Use a jar I have
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void changePriorities(db, (now) =>
                        now.map((x) => (x.id === p.id ? { ...x, no_jar: true } : x)),
                      )
                    }
                  >
                    No jar for now
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p className="sr-only" role="status">
        {drag.said}
      </p>

      {loose.length > 0 ? (
        <div className="prio__loose">
          <h3 className="prio__sub" id={`${ids}-loose`}>
            Not linked yet
          </h3>
          <ul className="prio__jars" aria-labelledby={`${ids}-loose`}>
            {loose.map((g) => (
              <li key={g.id} className="prio__loose-row">
                <span className="prio__jar-name">{g.title}</span>
                <div className="prio__choices">
                  <Button
                    size="sm"
                    aria-label={`Link ${g.title} to a priority (suggested)`}
                    onClick={() => setLinkFor(g.id)}
                  >
                    Link to a priority (suggested)
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Leave ${g.title} as is`}
                    onClick={() => void leaveAsIs(db, g.id)}
                  >
                    Leave as is
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {leftAlone.length > 0 ? (
        <div className="prio__loose">
          <h3 className="prio__sub" id={`${ids}-other`}>
            Other jars
          </h3>
          <ul className="prio__jars" aria-labelledby={`${ids}-other`}>
            {leftAlone.map((g) => (
              <li key={g.id}>
                <JarLine goal={g} score={scoreOf(g)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rainyJars.length > 0 || (rainy?.missing.length ?? 0) > 0 ? (
        <div className="prio__loose">
          <h3 className="prio__sub" id={`${ids}-rainy`}>
            Rainy day funds
          </h3>
          <ul className="prio__jars" aria-labelledby={`${ids}-rainy`}>
            {rainyJars.map((g) => (
              <li key={g.id}>
                <JarLine goal={g} score={scoreOf(g)} />
              </li>
            ))}
            {rainy?.missing.map((r) => (
              <li key={r.title} className="prio__loose-row">
                <span className="prio__jar-name">
                  {r.title} <span className="prio__none">{r.line}</span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Start ${r.title}`}
                  onClick={() => setStartRainy(r)}
                >
                  Start
                </Button>
              </li>
            ))}
          </ul>
          {rainy && rainy.missing.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={rainy.notNow}>
              Not now
            </Button>
          ) : null}
          <StartSheet
            rainy={startRainy}
            capped={rainy?.capped ?? false}
            onClose={() => setStartRainy(null)}
          />
        </div>
      ) : null}
      <Link to="/goals" className="prio__other">
        Open Goals
      </Link>

      <Sheet
        open={makeTarget !== undefined}
        onClose={() => setMakeFor(null)}
        title={makeTarget ? `A jar for ${makeTarget.label}` : ""}
      >
        {makeTarget ? (
          caps.full || full ? (
            <PlanLimit>Your plan holds {caps.max ?? 0} jars.</PlanLimit>
          ) : (
            <ShapeJar
              key={makeTarget.id}
              pick={pickFor(makeTarget.kind, makeTarget.label)}
              today={today}
              capsMax={caps.max}
              onPlanFull={() => setFull(true)}
              onNotNow={() => setMakeFor(null)}
              onMade={async (goal) => {
                // Linked only while the priority is still there (it may be removed meanwhile).
                const now = healStructure((await db.settings.get(PRIORITIES_SETTING))?.value);
                if (now.some((x) => x.id === makeTarget.id))
                  await linkJar(db, goal.id, makeTarget.id);
                setMakeFor(null);
              }}
            />
          )
        ) : null}
      </Sheet>

      <Sheet
        open={useTarget !== undefined}
        onClose={() => setUseFor(null)}
        title={useTarget ? `Use a jar for ${useTarget.label}` : ""}
      >
        {useTarget
          ? (() => {
              const choices = jars.filter((g) => linkedTo(g) !== useTarget.id);
              return choices.length === 0 ? (
                <>
                  <p>No other jars yet.</p>
                  <Button block onClick={() => openMake(useTarget.id)}>
                    Make a jar (suggested)
                  </Button>
                </>
              ) : (
                <ul className="prio__pick-list" aria-label="Your jars">
                  {choices.map((g) => {
                    const from = byId(linkedTo(g));
                    return (
                      <li key={g.id}>
                        <button
                          type="button"
                          className="prio__pick-row"
                          onClick={() => void takeJar(g, useTarget.id)}
                        >
                          <span className="prio__jar-name">{g.title}</span>
                          {from ? <span className="prio__in">In {from.label}</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              );
            })()
          : null}
      </Sheet>

      <Sheet
        open={movingGoal !== undefined && byId(moving?.to ?? null) !== undefined}
        onClose={() => setMoving(null)}
        title={movingGoal ? `Move ${movingGoal.title}?` : ""}
      >
        {movingGoal ? (
          <>
            <p>It leaves {byId(linkedTo(movingGoal))?.label ?? "its priority"}.</p>
            <Button
              block
              onClick={async () => {
                if (moving) await linkJar(db, moving.goalId, moving.to);
                setMoving(null);
                setUseFor(null);
              }}
            >
              Move it
            </Button>
            <Button block variant="secondary" onClick={() => setMoving(null)}>
              Keep it there
            </Button>
          </>
        ) : null}
      </Sheet>

      <Sheet
        open={anotherTarget !== undefined}
        onClose={() => setAnotherFor(null)}
        title={anotherTarget ? `Another jar for ${anotherTarget.label}` : ""}
      >
        {anotherTarget ? (
          <>
            <Button block onClick={() => openMake(anotherTarget.id)}>
              Make a jar (suggested)
            </Button>
            <Button
              block
              variant="secondary"
              onClick={() => {
                setAnotherFor(null);
                setUseFor(anotherTarget.id);
              }}
            >
              Use a jar I have
            </Button>
          </>
        ) : null}
      </Sheet>

      <Sheet
        open={menuTarget !== undefined}
        onClose={() => setMenuFor(null)}
        title={menuTarget?.label ?? ""}
      >
        {menuTarget ? (
          <>
            {menuTarget.kind === "own" ? (
              <Button
                block
                variant="secondary"
                onClick={() => {
                  setMenuFor(null);
                  setRenameFor(menuTarget.id);
                }}
              >
                Rename
              </Button>
            ) : null}
            <Button
              block
              variant="secondary"
              onClick={() => {
                setMenuFor(null);
                setRemoveFor(menuTarget.id);
              }}
            >
              Remove
            </Button>
          </>
        ) : null}
      </Sheet>

      <Sheet
        open={removeTarget !== undefined}
        onClose={() => setRemoveFor(null)}
        title={removeTarget ? `Remove ${removeTarget.label}?` : ""}
      >
        {removeTarget ? (
          <>
            <p>Its jars stay.</p>
            <Button block onClick={() => void remove(removeTarget)}>
              Remove
            </Button>
            <Button block variant="secondary" onClick={() => setRemoveFor(null)}>
              Keep it
            </Button>
          </>
        ) : null}
      </Sheet>

      <Sheet
        open={renameTarget !== undefined}
        onClose={() => setRenameFor(null)}
        title={renameTarget ? `Rename ${renameTarget.label}` : ""}
      >
        {renameTarget ? (
          <RenameForm
            key={renameTarget.id}
            priority={renameTarget}
            others={rows.filter((p) => p.kind === "own" && p.id !== renameTarget.id)}
            today={today}
            onDone={() => setRenameFor(null)}
          />
        ) : null}
      </Sheet>

      <Sheet
        open={linkGoal !== undefined}
        onClose={() => setLinkFor(null)}
        title={linkGoal ? `Link ${linkGoal.title}` : ""}
      >
        {linkGoal ? (
          <ul className="prio__pick-list" aria-label="Your priorities">
            {rows.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="prio__pick-row"
                  onClick={async () => {
                    await linkJar(db, linkGoal.id, p.id);
                    setLinkFor(null);
                  }}
                >
                  <span className="prio__jar-name">{p.label}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Sheet>
    </Card>
  );
}

/** The first jar behind, as the old Jars card said it. */
function behindText(s: GoalScore): string {
  return s.goal.kind === "habit"
    ? `${s.goal.title} is ${-(s.pace?.gap ?? 0)} days behind`
    : `${s.goal.title} is ${formatCents(-(s.pace?.gap ?? 0))} behind its pace`;
}

/** One jar: its name and word, then saved of target with a bar. Opens the jar. */
function JarLine({ goal, score }: { goal: Goal; score: GoalScore | undefined }) {
  const w = score ? scoreWord(score) : null;
  const p = score?.progress ?? null;
  const { amount } = progressText(goal, p, null);
  const pct = goal.is_ongoing || !p ? null : Math.round(p.display_bps / 100);
  return (
    <Link to={`/goals/${goal.id}`} className="prio__jar prio__jar--bar">
      <span className="prio__jar-top">
        <span className="prio__jar-name">{goal.title}</span>
        {w ? <span className={`prio__word word--${wordTone(w)}`}>{w}</span> : null}
      </span>
      {amount ? <span className="prio__amount">{amount}</span> : null}
      {pct !== null ? (
        <span className="goal-row__bar" aria-hidden="true">
          <span
            className={`goal-row__fill goal-row__fill--${p?.status === "reached" ? "done" : p?.status === "overdue" ? "late" : "on"}`}
            style={{ width: `${Math.max(2, pct)}%` }}
          />
        </span>
      ) : null}
    </Link>
  );
}

/** An own priority's new name, checked like a custom jar's (1 to 10 whole characters). */
function RenameForm({
  priority,
  others,
  today,
  onDone,
}: {
  priority: Priority;
  others: Priority[];
  today: string;
  onDone: () => void;
}) {
  const { db } = useDb();
  const [text, setText] = useState(priority.label);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  async function save() {
    setError(null);
    if (text.trim() === "") {
      setError("Type a name.");
      box.current?.focus();
      return;
    }
    try {
      const name = (await customJar(text, 1, null, today)).goal.title;
      if (others.some((p) => p.label === name)) {
        setError("You have that one already.");
        box.current?.focus();
        return;
      }
      await changePriorities(db, (now) =>
        now.map((p) => (p.id === priority.id ? { ...p, label: name } : p)),
      );
      onDone();
    } catch (err) {
      setError(customMessage(err));
      box.current?.focus();
    }
  }
  return (
    <>
      <label className="auth__field">
        <span className="auth__label">Name, up to 10 characters</span>
        <input
          ref={box}
          className="auth__input"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
          }}
        />
      </label>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
      <Button block onClick={() => void save()}>
        Save
      </Button>
    </>
  );
}
