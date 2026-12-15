import { Button, Sheet } from "@stackd/ui";
import { useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { formatCents } from "../../lib/format.ts";
import { saveSetting } from "../bills/debtPlan.ts";
import {
  DEFAULT_TARGETS,
  PARTS,
  type PartId,
  type Range,
  rangeFromText,
  rangeText,
  shareText,
  TARGETS_KEY,
  type Targets,
} from "./four.ts";
import type { FourView } from "./useFourParts.ts";
import "./four.css";

/**
 * Your four on This month (owner, December 14–15, 2026): one bar per part, its share of the pay
 * assigned to these dates against the person's own range (the shaded band). Display arithmetic
 * only: the shares are the engine's `money.ratio_bps`, written by `shareText`.
 */
export function FourBars({ view }: { view: FourView }) {
  const scale = Math.max(
    7000,
    ...view.parts.map((p) => p.shareBps ?? 0),
    ...PARTS.map(({ id }) => view.targets[id].high),
  );
  const at = (bps: number) => `${Math.min(100, (bps / scale) * 100)}%`;
  const fixed = view.parts.find((p) => p.id === "fixed");
  return (
    <div className="four">
      {/* One line from the bars' own numbers (owner, December 15, 2026). */}
      {view.hasPay && fixed?.shareBps != null ? (
        <p className={`four__headline four--${fixed.tone}`}>
          Fixed used {shareText("fixed", fixed.shareBps, view.targets.fixed)} of your pay.
        </p>
      ) : null}
      <ul className="four__rows">
        {view.parts.map((p) => {
          const range = view.targets[p.id];
          return (
            <li className={`four__row${view.hasPay ? "" : " four__row--dollars"}`} key={p.id}>
              <span className="four__label">{p.label}</span>
              {view.hasPay ? (
                <span className="four__track" aria-hidden="true">
                  <span
                    className="four__band"
                    style={{
                      left: at(range.low),
                      width: `max(3px, calc(${at(range.high)} - ${at(range.low)}))`,
                    }}
                  />
                  <span
                    className={`four__fill four__fill--${p.tone}`}
                    style={{ width: at(p.shareBps ?? 0) }}
                  />
                </span>
              ) : null}
              <span className={`four__share four--${p.tone}`}>
                {!view.hasPay
                  ? formatCents(p.cents)
                  : p.shareBps === null
                    ? "–"
                    : shareText(p.id, p.shareBps, range)}
              </span>
              {view.hasPay ? <span className="four__range">{rangeText(range)}</span> : null}
              <span className="sr-only">
                {view.hasPay
                  ? `${p.label}: ${formatCents(p.cents)}, ${p.shareBps === null ? "no share yet" : shareText(p.id, p.shareBps, range)} of pay. Your range ${rangeText(range)}.`
                  : `${p.label}: ${formatCents(p.cents)}.`}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="four__note">
        {view.hasPay ? "Share of pay in these dates" : "No pay in these dates yet"}
        {view.unsortedCents > 0 ? ` · ${formatCents(view.unsortedCents)} not sorted` : ""}
        {view.unsortedInCents > 0 ? ` · ${formatCents(view.unsortedInCents)} in to sort` : ""}
        {view.leftCents === null
          ? ""
          : view.leftCents < 0
            ? ` · ${formatCents(-view.leftCents)} past your pay`
            : ` · ${formatCents(view.leftCents)} left for fun`}
        {view.movedToSavingsCents > 0
          ? ` · ${formatCents(view.movedToSavingsCents)} moved to savings`
          : ""}
        {view.jarCents > 0 ? ` · ${formatCents(view.jarCents)} in jars` : ""}
      </p>
    </div>
  );
}

/** Adjust your four: each part's range as whole percents, starting from ours. */
export function FourAdjust({ targets }: { targets: Targets }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="four__adjust">
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Adjust your four
      </Button>
      {open ? <FourSheet targets={targets} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

const asText = (r: Range): [string, string] => [
  String(Math.round(r.low / 100)),
  String(Math.round(r.high / 100)),
];

function FourSheet({ targets, onClose }: { targets: Targets; onClose: () => void }) {
  const { db } = useDb();
  const ids = useId();
  const [boxes, setBoxes] = useState<Record<PartId, [string, string]>>(() => ({
    fixed: asText(targets.fixed),
    savings: asText(targets.savings),
    investing: asText(targets.investing),
    guilt: asText(targets.guilt),
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const firstBox = useRef<Partial<Record<PartId, HTMLInputElement | null>>>({});

  const set = (id: PartId, i: 0 | 1, text: string) => {
    setProblem(null);
    setBoxes((b) => {
      const next: [string, string] = [...b[id]];
      next[i] = text;
      return { ...b, [id]: next };
    });
  };

  const save = () => {
    const out = { ...targets };
    for (const { id, label } of PARTS) {
      const r = rangeFromText(boxes[id][0], boxes[id][1]);
      if ("error" in r) {
        setProblem(
          r.error === "order"
            ? `${label}: the first number can't be bigger.`
            : `${label}: use whole percents, 0 to 100.`,
        );
        firstBox.current[id]?.focus();
        return;
      }
      out[id] = r.range;
    }
    void saveSetting(db, TARGETS_KEY, out).then(onClose, ignoreClosed);
  };

  return (
    <Sheet open onClose={onClose} title="Adjust your four">
      <p className="auth__fineprint">Your own ranges, as a share of pay.</p>
      {PARTS.map(({ id, label }) => (
        <fieldset className="four-sheet__row" key={id}>
          <legend className="four-sheet__name">{label}</legend>
          <label className="four-sheet__box">
            <span>From %</span>
            <input
              ref={(el) => {
                firstBox.current[id] = el;
              }}
              id={`${ids}-${id}-low`}
              className="field__input"
              inputMode="numeric"
              value={boxes[id][0]}
              onChange={(e) => set(id, 0, e.target.value)}
            />
          </label>
          <label className="four-sheet__box">
            <span>To %</span>
            <input
              id={`${ids}-${id}-high`}
              className="field__input"
              inputMode="numeric"
              value={boxes[id][1]}
              onChange={(e) => set(id, 1, e.target.value)}
            />
          </label>
        </fieldset>
      ))}
      {problem ? (
        <p className="auth__error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="install-actions">
        <Button onClick={save}>Save</Button>
        <Button
          variant="secondary"
          onClick={() => {
            setProblem(null);
            setBoxes({
              fixed: asText(DEFAULT_TARGETS.fixed),
              savings: asText(DEFAULT_TARGETS.savings),
              investing: asText(DEFAULT_TARGETS.investing),
              guilt: asText(DEFAULT_TARGETS.guilt),
            });
          }}
        >
          Use ours
        </Button>
      </div>
    </Sheet>
  );
}
