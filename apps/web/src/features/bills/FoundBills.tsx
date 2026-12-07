import { Button } from "@stackd/ui";
import { useEffect, useRef, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { yearlyCost } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import {
  canBeRegular,
  confirmSuggestion,
  dismissSuggestion,
  inConfirmAll,
  markAsRegular,
  type Suggestion,
  suggestionInterval,
  suggestionKey,
} from "../forecast/useRecurring.ts";

/**
 * What the statements and the bank turned up, on Bills (owner, November 30, 2026: "we don't
 * want a user to say 'yes, it's a bill' one after another 10+ times ... a checkbox at the top
 * that selects all"). One card: the word, how many and what they cost a month, Select all, one
 * row each with its own tick and ✕, and one Confirm for everything ticked. Bills that repeat
 * monthly or less often start ticked (as Home's Confirm all); weekly runs and income start
 * unticked (pay is set with "Use it as my pay", so it never counts twice). Confirming is what
 * puts a bill into Next 30 days and its alert; what's left unticked waits here.
 */
export function FoundBills({ suggestions }: { suggestions: Suggestion[] }) {
  const { db } = useDb();
  const bills = suggestions.filter((s) => s.kind === "bill");
  const keyOf = (s: Suggestion) => suggestionKey(s);
  const [monthly, setMonthly] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  // What the defaults and the total depend on, as one string: the list is rebuilt each render.
  const listKey = suggestions.map((s) => `${keyOf(s)}:${s.interval}:${s.expected_cents}`).join("|");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Rows seen before keep the person's tick; only a newly found row takes the default.
  const seen = useRef<Set<string>>(new Set());
  // biome-ignore lint/correctness/useExhaustiveDependencies: `listKey` is the list's content
  useEffect(() => {
    setPicked((prev) => {
      const next = new Set<string>();
      for (const s of suggestions) {
        const k = keyOf(s);
        if (seen.current.has(k) ? prev.has(k) : inConfirmAll(s)) next.add(k);
        seen.current.add(k);
      }
      return next;
    });
  }, [listKey]);
  const key = bills.map((s) => `${s.payee}:${s.interval}:${s.expected_cents}`).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the bills' content
  useEffect(() => {
    let alive = true;
    // Twice a month counts as two monthly charges (yearly_cost has no twice-a-month interval).
    const series = bills.flatMap((s) =>
      s.interval === "semimonthly"
        ? [0, 1].map((i) => ({
            id: `${s.payee}:${i}`,
            label: s.label,
            interval: "monthly",
            expected_cents: s.expected_cents,
          }))
        : [
            {
              id: suggestionKey(s),
              label: s.label,
              interval: s.interval,
              expected_cents: s.expected_cents,
            },
          ],
    );
    if (series.length === 0) {
      setMonthly(null);
      return;
    }
    yearlyCost(series)
      .then((c) => {
        if (alive) setMonthly(c.monthly_cents);
      })
      .catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [key]);

  if (suggestions.length === 0) return null;
  const chosen = suggestions.filter((s) => picked.has(keyOf(s)));
  const all = chosen.length === suggestions.length;
  const none = chosen.length === 0;

  function toggle(s: Suggestion, on: boolean) {
    setMissing(null);
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(keyOf(s));
      else next.delete(keyOf(s));
      return next;
    });
  }

  async function confirmPicked() {
    // Never a dead button: with nothing ticked, say so.
    if (none) {
      setMissing("Tick at least one to confirm.");
      return;
    }
    setBusy(true);
    try {
      for (const s of chosen) await confirmSuggestion(db, s);
    } catch (err) {
      ignoreClosed(err); // signed out part way: the rest just stops
    } finally {
      setBusy(false);
    }
  }

  const count = `${bills.length} ${bills.length === 1 ? "bill" : "bills"}`;
  return (
    <section className="sk-card found-bills" aria-labelledby="found-bills-h">
      <p className="sk-card__eyebrow" id="found-bills-h">
        Found in your history
      </p>
      <Word>Found</Word>
      <p>
        {bills.length > 0 && monthly !== null
          ? `${count} · ${formatCents(monthly)} a month`
          : count}
        {suggestions.some((s) => s.kind === "income") ? " · pay found" : ""}
      </p>
      <label className="found-all">
        <input
          type="checkbox"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = !all && !none;
          }}
          onChange={(e) => {
            setMissing(null);
            setPicked(e.target.checked ? new Set(suggestions.map(keyOf)) : new Set());
          }}
        />
        <span>Select all</span>
      </label>
      <ul className="found-rows" aria-label="Found to confirm">
        {suggestions.map((s) => {
          const income = s.kind === "income";
          return (
            <li key={keyOf(s)}>
              <section className="found-row" aria-label={`Suggestion: ${s.label}`}>
                <input
                  type="checkbox"
                  className="found-row__tick"
                  aria-label={income ? `${s.label} is income` : `${s.label} is a bill`}
                  checked={picked.has(keyOf(s))}
                  onChange={(e) => toggle(s, e.target.checked)}
                />
                <span className="found-row__text">
                  <span className="found-row__name">{s.label}</span>
                  <span className="found-row__meta">
                    {income ? "Income · " : ""}
                    {formatCents(s.expected_cents)} · {suggestionInterval(s.interval).toLowerCase()}{" "}
                    · next {formatDay(s.next_date)}
                  </span>
                </span>
                <span className="found-row__actions">
                  {canBeRegular(s) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="This is regular spending"
                      onClick={() => markAsRegular(db, s).catch(ignoreClosed)}
                    >
                      Everyday
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={income ? "Not income" : "Not a bill"}
                    onClick={() => dismissSuggestion(db, s).catch(ignoreClosed)}
                  >
                    ✕
                  </Button>
                </span>
              </section>
            </li>
          );
        })}
      </ul>
      {missing ? (
        <p className="auth__error" role="alert">
          {missing}
        </p>
      ) : null}
      <Button block onClick={confirmPicked} disabled={busy}>
        {busy ? "Confirming…" : none ? "Confirm" : `Confirm ${chosen.length}`}
      </Button>
    </section>
  );
}
