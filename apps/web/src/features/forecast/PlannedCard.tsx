import { Button, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useId, useRef, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { parseAmount } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { PLANNED_SETTING, readPlanned, savePlanned } from "./planned.ts";

/**
 * Planned (Next 30 days card, December 5, 2026): purchases the person knows are coming, set
 * aside ahead so Safe to spend and the balance line count them now. Add one in a line; Remove
 * takes it out. Never a dead button: Add says what's missing and focuses it.
 */
export function PlannedCard({ today }: { today: string }) {
  const { db } = useDb();
  const ids = useId();
  const list = useLiveQuery(
    async () => readPlanned((await db.settings.get(PLANNED_SETTING))?.value),
    [db],
  );
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  if (!list) return null;
  const ahead = list.filter((p) => compareText(p.date, today) >= 0);
  const total = ahead.reduce((s, p) => s + p.cents, 0);

  async function add() {
    if (!list) return;
    if (!label.trim()) {
      setError("Say what it's for.");
      labelRef.current?.focus();
      return;
    }
    let cents = 0;
    try {
      cents = await parseAmount(amount);
    } catch {
      cents = 0;
    }
    if (!(cents > 0)) {
      setError("Type an amount, like $120.");
      amountRef.current?.focus();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || compareText(date, today) < 0) {
      setError("Pick today or a day ahead.");
      dateRef.current?.focus();
      return;
    }
    await savePlanned(db, [
      ...list,
      { id: crypto.randomUUID(), label: label.trim().slice(0, 40), cents, date },
    ]);
    setLabel("");
    setAmount("");
    setDate(today);
    setError(null);
    setOpen(false);
  }

  return (
    <Card as="section" aria-label="Planned">
      <h2 className="sk-card__title">Planned</h2>
      <Word>{ahead.length ? "Planned" : "Plan"}</Word>
      <p className="sk-card__eyebrow">
        {ahead.length
          ? `${formatCents(total)} set aside · Safe to spend counts it`
          : "Know a big buy is coming? Set it aside."}
      </p>
      {ahead.map((p) => (
        <div className="planned-row" key={p.id}>
          <span>
            <strong>{p.label}</strong> · {formatDay(p.date)}
          </span>
          <span className="planned-row__right">
            {formatCents(p.cents)}
            <button
              type="button"
              className="auth__link"
              aria-label={`Remove ${p.label}`}
              onClick={() =>
                void savePlanned(
                  db,
                  list.filter((x) => x.id !== p.id),
                )
              }
            >
              Remove
            </button>
          </span>
        </div>
      ))}
      {open ? (
        <div className="planned-form">
          <label className="auth__field" htmlFor={`${ids}-label`}>
            <span className="auth__label">What for</span>
            <input
              id={`${ids}-label`}
              ref={labelRef}
              className="auth__input"
              placeholder="Like car service"
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                setError(null);
              }}
            />
          </label>
          <label className="auth__field" htmlFor={`${ids}-amount`}>
            <span className="auth__label">Amount</span>
            <input
              id={`${ids}-amount`}
              ref={amountRef}
              className="auth__input"
              inputMode="decimal"
              placeholder="$120"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError(null);
              }}
            />
          </label>
          <label className="auth__field" htmlFor={`${ids}-date`}>
            <span className="auth__label">When</span>
            <input
              id={`${ids}-date`}
              ref={dateRef}
              className="auth__input"
              type="date"
              min={today}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setError(null);
              }}
            />
          </label>
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          <Button block onClick={() => void add()}>
            Set it aside
          </Button>
        </div>
      ) : (
        <Button variant="secondary" block onClick={() => setOpen(true)}>
          Plan a purchase
        </Button>
      )}
    </Card>
  );
}
