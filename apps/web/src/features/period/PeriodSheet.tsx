import { Button, Sheet } from "@stackd/ui";
import { useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { saveSetting } from "../bills/debtPlan.ts";
import { ownFromText, PERIOD_KEY, type PeriodChoice } from "./period.ts";
import type { PeriodView } from "./usePeriod.ts";

const KINDS: Array<{ kind: PeriodChoice["kind"]; label: string; line: string }> = [
  { kind: "pay", label: "Pay to pay", line: "From payday to the day before the next." },
  { kind: "month", label: "Calendar month", line: "From the 1st to the month's end." },
  { kind: "own", label: "Your own dates", line: "Any start and end you pick." },
];

/** Pick the stretch This month covers (owner, December 14, 2026). */
export function PeriodSheet({ period, onClose }: { period: PeriodView; onClose: () => void }) {
  const { db } = useDb();
  const ids = useId();
  const [kind, setKind] = useState<PeriodChoice["kind"]>(period.choice?.kind ?? period.span.kind);
  const [start, setStart] = useState(period.span.start);
  const [end, setEnd] = useState(period.span.end);
  const [problem, setProblem] = useState<string | null>(null);
  const startBox = useRef<HTMLInputElement>(null);
  const endBox = useRef<HTMLInputElement>(null);

  const save = () => {
    let choice: PeriodChoice = { kind } as PeriodChoice;
    if (kind === "own") {
      const r = ownFromText(start, end);
      if ("error" in r) {
        setProblem(r.error);
        (r.field === "start" ? startBox : endBox).current?.focus();
        return;
      }
      choice = { kind: "own", ...r };
    }
    void saveSetting(db, PERIOD_KEY, choice).then(onClose, ignoreClosed);
  };

  return (
    <Sheet open onClose={onClose} title="Your dates">
      <fieldset className="period-sheet__kinds">
        <legend className="sr-only">Count from</legend>
        {KINDS.map((k) => (
          <label className="period-sheet__kind" key={k.kind}>
            <input
              type="radio"
              name={`${ids}-kind`}
              checked={kind === k.kind}
              onChange={() => {
                setKind(k.kind);
                setProblem(null);
              }}
            />
            <span>
              <strong>{k.label}</strong>
              <span className="period-sheet__line">{k.line}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {kind === "pay" && !period.hasPayday ? (
        <p className="auth__fineprint">No payday found yet. The month counts until one is.</p>
      ) : null}
      {kind === "own" ? (
        <div className="period-sheet__dates">
          <label className="field">
            <span className="field__label">Start</span>
            <input
              ref={startBox}
              type="date"
              className="field__input"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                setProblem(null);
              }}
            />
          </label>
          <label className="field">
            <span className="field__label">End</span>
            <input
              ref={endBox}
              type="date"
              className="field__input"
              value={end}
              onChange={(e) => {
                setEnd(e.target.value);
                setProblem(null);
              }}
            />
          </label>
        </div>
      ) : null}
      {problem ? (
        <p className="auth__error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="install-actions">
        <Button onClick={save}>Save</Button>
      </div>
    </Sheet>
  );
}
