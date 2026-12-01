import { Button, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Debt, ignoreClosed } from "../../data/db.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { dayOf, formatCents, todayIso } from "../../lib/format.ts";
import { withBalance } from "./DebtSheet.tsx";

/** The month a debt's balance was last given (its history, else when it was saved). */
export function lastGivenMonth(d: Debt): string {
  const last = d.balances?.[d.balances.length - 1];
  return (last?.date ?? dayOf(d.updated_at)).slice(0, 7);
}

/**
 * Once a month (owner, November 30, 2026), each card or loan added by hand and not linked asks
 * for its balance now, so the plan and "down $X since …" stay true. Same keeps the figure and
 * still counts as given this month; nothing is ever guessed.
 */
export function BalanceCheckIn() {
  const { db } = useDb();
  const month = todayIso().slice(0, 7);
  const due = useLiveQuery(
    async () =>
      (await db.debts.toArray()).filter(
        (d) => !d.account_id && d.balance_cents > 0 && lastGivenMonth(d) < month,
      ),
    [db, month],
  );
  const [text, setText] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  if (!due || due.length === 0) return null;

  async function save(d: Debt, same: boolean) {
    setError(null);
    let cents = d.balance_cents;
    if (!same) {
      try {
        cents = await parseAmount(text[d.id] ?? "");
      } catch {
        cents = -1;
      }
      if (cents < 0) {
        setError(`Enter ${d.label}'s balance, like 2,400.`);
        return;
      }
    }
    const stamp = new Date().toISOString();
    const history = withBalance(d.balances, stamp, cents, {
      date: dayOf(d.updated_at),
      cents: d.balance_cents,
    });
    // "Same" still marks this month as given.
    const last = history[history.length - 1];
    if (last && last.date.slice(0, 7) < month) history.push({ date: dayOf(stamp), cents });
    await db.debts
      .update(d.id, { balance_cents: cents, balances: history, updated_at: stamp })
      .catch(ignoreClosed);
  }

  return (
    <Card as="section" aria-labelledby="balance-checkin-h">
      <Word>Update</Word>
      <h2 className="sk-card__title" id="balance-checkin-h">
        Balances now?
      </h2>
      <p>Once a month keeps your plan true.</p>
      <ul className="found-rows" aria-label="Balances to update">
        {due.map((d) => (
          <li key={d.id} className="checkin-row">
            <label className="checkin-row__field">
              <span className="found-row__name">{d.label}</span>
              <span className="found-row__meta">Was {formatCents(d.balance_cents)}</span>
              <input
                className="sk-input"
                inputMode="decimal"
                aria-label={`${d.label} balance now`}
                placeholder={(d.balance_cents / 100).toFixed(2)}
                value={text[d.id] ?? ""}
                onChange={(e) => {
                  setError(null);
                  setText((prev) => ({ ...prev, [d.id]: e.target.value }));
                }}
              />
            </label>
            <span className="check-row__actions">
              <Button size="sm" onClick={() => void save(d, false)}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void save(d, true)}>
                Same
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
