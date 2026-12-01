import { Button, buttonClass } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Entry, ignoreClosed } from "../../data/db.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import {
  applyCheck,
  CHECKED,
  CHOICE_LABEL,
  type CheckChoice,
  type CheckRow,
  checkRows,
} from "./check.ts";

/**
 * Check, at the top of a month on Money in & out (owner decision, November 30, 2026): the rows
 * that change a month most, each asked once. One card like Found on Bills: Select all, a tick
 * and a choice per row, one Confirm. Hidden when there's nothing to ask.
 */
export function CheckCard({ entries }: { entries: Entry[] | undefined }) {
  const { db } = useDb();
  const data = useLiveQuery(async () => {
    const answered = ((await db.settings.get(CHECKED))?.value ?? {}) as Record<string, CheckChoice>;
    const cards = new Set(
      (await db.accounts.toArray()).filter((a) => a.type === "credit_card").map((a) => a.id),
    );
    const pairIds = (entries ?? []).flatMap((e) =>
      e.transfer_pair_id ? [e.transfer_pair_id] : [],
    );
    const pairs = await db.entries.bulkGet(pairIds);
    const byId = new Map<string, Entry>();
    for (const p of pairs) if (p) byId.set(p.id, p);
    return checkRows(entries ?? [], cards, byId, answered);
  }, [db, entries]);
  const [choice, setChoice] = useState<Record<string, CheckChoice>>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);

  const rows = data ?? [];
  if (rows.length === 0) return null;
  const chosen = rows.filter((r) => !skipped.has(r.key));
  const all = chosen.length === rows.length;
  const none = chosen.length === 0;
  const pick = (r: CheckRow) => choice[r.key] ?? (r.choices[0] as CheckChoice);

  async function confirm() {
    // Never a dead button: with nothing ticked, say so.
    if (none) {
      setMissing("Tick at least one to confirm.");
      return;
    }
    setBusy(true);
    try {
      for (const r of chosen) await applyCheck(db, r, pick(r));
    } catch (err) {
      ignoreClosed(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sk-card found-bills" aria-labelledby="check-h">
      <p className="sk-card__eyebrow" id="check-h">
        This month
      </p>
      <Word>Check</Word>
      <p>
        {rows.length} {rows.length === 1 ? "row" : "rows"} to check · fixes your month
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
            setSkipped(e.target.checked ? new Set() : new Set(rows.map((r) => r.key)));
          }}
        />
        <span>Select all</span>
      </label>
      <ul className="found-rows" aria-label="Rows to check">
        {rows.map((r) => (
          <li key={r.key}>
            <section className="found-row" aria-label={`Check: ${r.label}`}>
              <input
                type="checkbox"
                className="found-row__tick"
                aria-label={`Confirm ${r.label}`}
                checked={!skipped.has(r.key)}
                onChange={(e) => {
                  setMissing(null);
                  setSkipped((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.delete(r.key);
                    else next.add(r.key);
                    return next;
                  });
                }}
              />
              <span className="found-row__text">
                <span className="found-row__name">{r.label}</span>
                <span className="found-row__meta">
                  {formatCents(r.entry.amount_cents)} · {formatDay(r.entry.date)}
                </span>
              </span>
              <span className="found-row__actions">
                {r.choices.map((c) => (
                  <Button
                    key={c}
                    size="sm"
                    variant={pick(r) === c ? "primary" : "ghost"}
                    aria-pressed={pick(r) === c}
                    onClick={() => setChoice((prev) => ({ ...prev, [r.key]: c }))}
                  >
                    {CHOICE_LABEL[c]}
                  </Button>
                ))}
                {r.kind === "card" ? (
                  <Link to="/me/linking" className={buttonClass({ variant: "ghost", size: "sm" })}>
                    Link {r.label.split(" ")[0]}
                  </Link>
                ) : null}
              </span>
            </section>
          </li>
        ))}
      </ul>
      {missing ? (
        <p className="auth__error" role="alert">
          {missing}
        </p>
      ) : null}
      <Button block onClick={confirm} disabled={busy}>
        {busy ? "Confirming…" : none ? "Confirm" : `Confirm ${chosen.length}`}
      </Button>
    </section>
  );
}
