import "../auth/auth.css";
import "../entries/entries.css";

import { Button, Sheet } from "@stackd/ui";
import { useEffect, useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import type { RecurringInterval, RecurringKind, RecurringSeries } from "../../data/db.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { todayIso } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { OWN_LIMITS, type OwnUnit, ownCadence, ownInterval } from "../forecast/intervals.ts";
import {
  addSeries,
  billToRegular,
  canBeRegular,
  INTERVAL_LABELS,
  removeSeries,
  updateSeries,
} from "../forecast/useRecurring.ts";
import { ChoiceChips } from "../goals/CustomValueSheet.tsx";

/** Add or edit a bill or expected income by hand (spec: "Users can also add bills and expected income by hand"). */
export function BillSheet({
  open,
  series,
  onClose,
}: {
  open: boolean;
  series: RecurringSeries | null;
  onClose: () => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const today = todayIso();
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<RecurringKind>("bill");
  const [interval, setInterval] = useState<RecurringInterval>("monthly");
  // Your own cadence (December 7, 2026): every N weeks or months.
  const [own, setOwn] = useState(false);
  const [ownN, setOwnN] = useState("");
  const [ownUnit, setOwnUnit] = useState<OwnUnit>("weeks");
  const ownBox = useRef<HTMLInputElement>(null);
  const [nextDate, setNextDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLabel(series?.label ?? "");
    setAmount(series ? (series.expected_cents / 100).toFixed(2) : "");
    setKind(series?.kind ?? "bill");
    setInterval(series?.interval ?? "monthly");
    const mine = series ? ownCadence(series.interval) : null;
    setOwn(!!mine);
    setOwnUnit(mine?.[0] ?? "weeks");
    setOwnN(mine ? String(mine[1]) : "");
    setNextDate(series?.next_date ?? "");
    setError(null);
    setConfirmRemove(false);
  }, [open, series]);

  async function save() {
    setError(null);
    if (!label.trim()) {
      setError("Give it a name.");
      return;
    }
    let cents: number;
    try {
      cents = await parseAmount(amount);
    } catch {
      setError("Enter an amount like 45.00.");
      return;
    }
    if (cents <= 0) {
      setError("Enter an amount above zero.");
      return;
    }
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(nextDate) || nextDate < today) {
      setError("Pick the next date, today or later.");
      return;
    }
    let every: RecurringInterval = interval;
    if (own) {
      const n = parseWholeNumber(ownN, 1, OWN_LIMITS[ownUnit]);
      if (n === null) {
        setError(`Every: 1 to ${OWN_LIMITS[ownUnit]} ${ownUnit}.`);
        ownBox.current?.focus();
        return;
      }
      every = ownInterval(ownUnit, n);
    }
    const draft = { label, kind, expected_cents: cents, interval: every, next_date: nextDate };
    if (series) await updateSeries(db, series.id, draft);
    else await addSeries(db, draft);
    onClose();
  }

  return (
    <Sheet open={open} onClose={onClose} title={series ? "Edit" : "Add a bill or income"}>
      <label className="auth__field">
        <span className="auth__label">Name</span>
        <input
          className="auth__input"
          placeholder="e.g. Car insurance"
          value={label}
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label className="auth__field">
        <span className="auth__label">Amount</span>
        <input
          className="auth__input"
          inputMode="decimal"
          placeholder="180.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <fieldset className="chips" style={{ border: 0, margin: 0, padding: "4px 0" }}>
        <legend className="auth__label">What is it?</legend>
        <ChoiceChips
          name={`${ids}-kind`}
          options={[
            ["bill", "A bill"],
            ["income", "Income"],
          ]}
          value={kind}
          onPick={(v) => setKind(v as RecurringKind)}
        />
      </fieldset>
      <fieldset className="chips" style={{ border: 0, margin: 0, padding: "4px 0" }}>
        <legend className="auth__label">How often</legend>
        <ChoiceChips
          name={`${ids}-interval`}
          options={[
            ...(Object.keys(INTERVAL_LABELS) as Array<keyof typeof INTERVAL_LABELS>).map(
              (k): [string, string] => [k, INTERVAL_LABELS[k]],
            ),
            ["own", "Your own"],
          ]}
          value={own ? "own" : interval}
          onPick={(v) => {
            if (v === "own") setOwn(true);
            else {
              setOwn(false);
              setInterval(v as RecurringInterval);
            }
          }}
        />
      </fieldset>
      {own ? (
        <div className="bill-own">
          <label className="auth__field">
            <span className="auth__label">Every</span>
            <input
              ref={ownBox}
              className="auth__input"
              inputMode="numeric"
              placeholder="7"
              value={ownN}
              onChange={(e) => {
                setOwnN(e.target.value);
                setError(null);
              }}
            />
          </label>
          <ChoiceChips
            name={`${ids}-own-unit`}
            options={[
              ["weeks", "weeks"],
              ["months", "months"],
            ]}
            value={ownUnit}
            onPick={(v) => setOwnUnit(v === "months" ? "months" : "weeks")}
          />
        </div>
      ) : null}
      <label className="auth__field">
        <span className="auth__label">Next date</span>
        <input
          className="auth__input"
          type="date"
          min={today}
          value={nextDate}
          onChange={(e) => setNextDate(e.target.value)}
        />
      </label>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
      <Button block onClick={save}>
        {series ? "Save" : "Add"}
      </Button>
      {series && series.kind === "bill" && canBeRegular(series) ? (
        <Button
          block
          variant="secondary"
          onClick={async () => {
            await billToRegular(db, series);
            onClose();
          }}
        >
          This is regular spending
        </Button>
      ) : null}
      {series ? (
        <Button
          block
          variant="ghost"
          onClick={async () => {
            if (!confirmRemove) {
              setConfirmRemove(true);
              return;
            }
            await removeSeries(db, series.id);
            onClose();
          }}
        >
          <span style={{ color: "var(--c-danger)" }}>
            {confirmRemove ? "Really remove" : "Remove"}
          </span>
        </Button>
      ) : null}
    </Sheet>
  );
}
