import { Button } from "@stackd/ui";
import { useId, useRef, useState } from "react";
import { customJar } from "../../engine/bridge.ts";
import { todayIso } from "../../lib/format.ts";
import { customMessage } from "../goals/goalMessages.ts";
import { newPriority, type Priority, type PriorityKind } from "./priorities.ts";
import { PICKS } from "./shape.ts";

/**
 * The menu (What matters to you, December 9, 2026): the six kinds in no order of importance and
 * "+ Your own" as many times as the person likes, each own name checked by the custom jar's rule.
 * The order tapped is the order kept, numbered 1, 2, 3; tapping again takes one out. Save keeps
 * that order. Opened from Edit, it starts from the person's list as it is.
 */
export function PriorityPicker({
  initial,
  onSave,
  onCancel,
}: {
  initial: Priority[];
  onSave: (list: Priority[]) => Promise<void>;
  /** Edit has Cancel; the first visit has none (nothing to go back to). */
  onCancel?: () => void;
}) {
  const ids = useId();
  const [picked, setPicked] = useState<Priority[]>(initial);
  const [own, setOwn] = useState<Priority[]>(initial.filter((p) => p.kind === "own"));
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownText, setOwnText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ownError, setOwnError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstChip = useRef<HTMLButtonElement>(null);
  const ownInput = useRef<HTMLInputElement>(null);

  const chips: Array<{ key: string; label: string; kind: PriorityKind; own?: Priority }> = [
    ...PICKS.map((p) => ({ key: p.id, label: p.label, kind: p.id as PriorityKind })),
    ...own.map((p) => ({ key: p.id, label: p.label, kind: "own" as const, own: p })),
  ];
  const indexOf = (c: (typeof chips)[number]) =>
    picked.findIndex((p) => (c.own ? p.id === c.own.id : p.kind === c.kind));

  function toggle(c: (typeof chips)[number]) {
    setError(null);
    const at = indexOf(c);
    if (at >= 0) {
      setPicked(picked.filter((_, i) => i !== at));
      // An own name taken out is gone from the menu; its jars stay.
      if (c.own) setOwn(own.filter((p) => p.id !== c.own?.id));
      return;
    }
    setPicked([...picked, c.own ?? newPriority(c.kind, c.label)]);
  }

  async function addOwn() {
    setOwnError(null);
    if (ownText.trim() === "") {
      setOwnError("Type a name for your own.");
      ownInput.current?.focus();
      return;
    }
    try {
      // The custom jar's name rule: 1 to 10 whole characters, trimmed.
      const name = (await customJar(ownText, 1, null, todayIso())).goal.title;
      if (own.some((p) => p.label === name)) {
        setOwnError("You have that one already.");
        ownInput.current?.focus();
        return;
      }
      const p = newPriority("own", name);
      setOwn([...own, p]);
      setPicked((now) => [...now, p]);
      setOwnText("");
      setError(null);
    } catch (err) {
      setOwnError(customMessage(err));
      ownInput.current?.focus();
    }
  }

  async function save() {
    if (busy) return;
    if (picked.length === 0 && !onCancel) {
      setError("Pick one or more.");
      firstChip.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await onSave(picked);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="prio-pick">
      <ul className="prio__picks" aria-label="What matters to you">
        {chips.map((c, i) => {
          const n = indexOf(c);
          return (
            <li key={c.key}>
              <button
                type="button"
                ref={i === 0 ? firstChip : undefined}
                className={`prio__pick${n >= 0 ? " prio__pick--on" : ""}`}
                aria-pressed={n >= 0}
                onClick={() => toggle(c)}
              >
                {n >= 0 ? (
                  <span className="prio__num" aria-hidden="true">
                    {n + 1}
                  </span>
                ) : null}
                {c.label}
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className={`prio__pick${ownOpen ? " prio__pick--open" : ""}`}
            aria-expanded={ownOpen}
            onClick={() => {
              setOwnOpen(!ownOpen);
              setOwnError(null);
            }}
          >
            + Your own
          </button>
        </li>
      </ul>
      {ownOpen ? (
        <div className="prio__own">
          <label className="auth__field">
            <span className="auth__label">Name your own, up to 10 characters</span>
            <span className="own-choice__row">
              <input
                ref={ownInput}
                className="auth__input"
                value={ownText}
                placeholder="e.g. New bike"
                onChange={(e) => {
                  setOwnText(e.target.value);
                  setOwnError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void addOwn();
                }}
              />
              <Button size="sm" variant="secondary" onClick={() => void addOwn()}>
                Add
              </Button>
            </span>
          </label>
          {ownError ? (
            <p className="auth__error" role="alert" id={`${ids}-own-error`}>
              {ownError}
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="sr-only" role="status">
        {picked.length === 0 ? "" : `Picked: ${picked.map((p) => p.label).join(", ")}`}
      </p>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="prio__actions">
        <Button onClick={() => void save()} disabled={busy}>
          Save
        </Button>
        {onCancel ? (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}
