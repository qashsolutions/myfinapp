import "../auth/auth.css";

import { Button, Sheet } from "@stackd/ui";
import { useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { parseAmount } from "../../engine/bridge.ts";
import { ChoiceChips } from "../goals/CustomValueSheet.tsx";
import {
  ASSET_GROUPS,
  DEBT_GROUPS,
  isOtherGroup,
  OWN_KIND_MAX,
  removeManual,
  saveManual,
} from "./useNetWorth.ts";

/** A hand-added Net worth item being typed: new (no id) or an update. */
export interface WorthDraft {
  id?: string;
  kind: "asset" | "debt";
  group: string;
  label: string;
  amount: string;
  /** The person's own word when the kind is Other. */
  ownKind: string;
}

/** An empty draft of one kind, the group picked (Net worth's + buttons, Anything missing?). */
export function newDraft(kind: "asset" | "debt", group: string): WorthDraft {
  return { kind, group, label: "", amount: "", ownKind: "" };
}

/**
 * Net worth's sheet for something owned or owed by hand (October 19, 2026), shared since
 * December 9, 2026 with "Anything missing?" so there is one form: name, kind, own word for an
 * Other, amount through `parseAmount`, Save (and Remove on an update). `onSaved` hears the kind
 * and group once it is kept.
 */
export function WorthItemSheet({
  editing,
  onChange,
  onSaved,
}: {
  editing: WorthDraft | null;
  onChange: (next: WorthDraft | null) => void;
  onSaved?: (saved: { kind: "asset" | "debt"; group: string }) => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const [error, setError] = useState<string | null>(null);
  const ownBox = useRef<HTMLInputElement>(null);

  async function save() {
    if (!editing) return;
    const label = editing.label.trim();
    if (!label) return setError("Give it a name, like “401(k)” or “Car”.");
    let cents: number;
    try {
      cents = await parseAmount(editing.amount);
    } catch {
      return setError("Enter an amount like 12,500.");
    }
    if (cents < 0) return setError("Enter the amount without a minus sign.");
    if (isOtherGroup(editing.group) && !editing.ownKind.trim()) {
      setError("Name it in a word or two. Like “Pension” or “Crypto”.");
      ownBox.current?.focus();
      return;
    }
    await saveManual(db, {
      id: editing.id,
      kind: editing.kind,
      group: editing.group,
      label: label.slice(0, 30),
      value_cents: cents,
      own_kind: editing.ownKind.trim().slice(0, OWN_KIND_MAX),
    });
    setError(null);
    onChange(null);
    onSaved?.({ kind: editing.kind, group: editing.group });
  }

  return (
    <Sheet
      open={editing !== null}
      onClose={() => {
        onChange(null);
        setError(null);
      }}
      title={
        editing?.id
          ? "Update"
          : editing?.kind === "debt"
            ? "Something you owe"
            : "Something you own"
      }
    >
      {editing ? (
        <>
          <label className="auth__field">
            <span className="auth__label">Name</span>
            <input
              className="auth__input"
              maxLength={30}
              placeholder={editing.kind === "debt" ? "Mortgage" : "401(k)"}
              value={editing.label}
              onChange={(e) => onChange({ ...editing, label: e.target.value })}
            />
          </label>
          <fieldset className="chips" style={{ border: 0, margin: 0, padding: "4px 0" }}>
            <legend className="auth__label">What is it?</legend>
            <ChoiceChips
              name={`${ids}-group`}
              options={(editing.kind === "debt" ? DEBT_GROUPS : ASSET_GROUPS).map(([k, l]) => [
                k,
                l,
              ])}
              value={editing.group}
              onPick={(v) => {
                onChange({ ...editing, group: v });
                setError(null);
              }}
            />
          </fieldset>
          {isOtherGroup(editing.group) ? (
            <label className="auth__field">
              <span className="auth__label">Your word for it</span>
              <input
                ref={ownBox}
                className="auth__input"
                maxLength={OWN_KIND_MAX}
                placeholder={
                  editing.kind === "debt" ? "Like “Family loan”" : "Like “Pension” or “Crypto”"
                }
                value={editing.ownKind}
                onChange={(e) => {
                  onChange({ ...editing, ownKind: e.target.value });
                  setError(null);
                }}
              />
            </label>
          ) : null}
          <label className="auth__field">
            <span className="auth__label">
              {editing.kind === "debt" ? "Amount owed" : "What it's worth"}
            </span>
            <input
              className="auth__input"
              inputMode="decimal"
              placeholder="0.00"
              value={editing.amount}
              onChange={(e) => onChange({ ...editing, amount: e.target.value })}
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
          {editing.id ? (
            <Button
              variant="secondary"
              block
              onClick={() => {
                if (editing.id) void removeManual(db, editing.id);
                onChange(null);
              }}
            >
              Remove
            </Button>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}
