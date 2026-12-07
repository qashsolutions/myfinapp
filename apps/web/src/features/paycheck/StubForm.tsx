import "./paycheck.css";
import { Button, Card } from "@stackd/ui";
import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed, newId, type PayStubGroup, type PayStubLine } from "../../data/db.ts";
import { parseAmount, paycheckStub } from "../../engine/bridge.ts";
import type { ParsedStub } from "../../importers/paystub.ts";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { PdfPick } from "./PdfPick.tsx";
import { usePaycheck } from "./usePaycheck.ts";
import { newestFirst } from "./useStubView.ts";

/** The usual lines, offered as chips (owner, December 7, 2026: suggest, then their own). */
export const PRESETS: Array<[string, PayStubGroup]> = [
  ["Federal tax", "taxes"],
  ["State tax", "taxes"],
  ["Social Security", "taxes"],
  ["Medicare", "taxes"],
  ["401(k)", "retirement"],
  ["Health", "health"],
  ["Dental", "health"],
  ["Vision", "health"],
  ["HSA", "health"],
  ["Life insurance", "other"],
];
const START = 6; // the first six are on the form from the start
export const GROUP_NAMES: Record<PayStubGroup, string> = {
  taxes: "Taxes",
  retirement: "Retirement",
  health: "Health",
  other: "Other",
};

interface Row {
  key: string;
  label: string;
  group: PayStubGroup;
  text: string;
  ytd_cents?: number | null;
}

const toText = (cents: number) => (cents / 100).toFixed(2);

/**
 * Type the pay stub once (Paycheck P.2, December 7, 2026): what you earned, then what came out,
 * from the usual lines or your own. Take-home is worked out as you type and checked against the
 * bank's deposit. A newer stub starts from the last one, so only what changed needs typing.
 * Kept on this device only.
 */
export function StubForm() {
  const { db } = useDb();
  const navigate = useNavigate();
  const ids = useId();
  const location = useLocation();
  const asked = location.state as { prefill?: ParsedStub; employer?: string } | null;
  const p = usePaycheck(todayIso(), asked?.employer);
  const [gross, setGross] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ownName, setOwnName] = useState("");
  const [ownGroup, setOwnGroup] = useState<PayStubGroup>("other");
  const [adding, setAdding] = useState(false);
  const [net, setNet] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const grossBox = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<ParsedStub | null>(asked?.prefill ?? null);

  /** What a PDF gave: on the form to check, nothing saved yet. */
  function fill(stub: ParsedStub) {
    setRead(stub);
    setGross(grossText(stub));
    setRows(rowsOf(stub));
  }

  // Start from a PDF just read, else the newest stub of this employer, else the usual six.
  useEffect(() => {
    if (!p || rows) return;
    if (read) {
      setGross(grossText(read));
      setRows(rowsOf(read));
      return;
    }
    let alive = true;
    void (async () => {
      const [last] = (await db.pay_stubs.where("employer").equals(p.employer_key).toArray()).sort(
        newestFirst,
      );
      if (!alive) return;
      if (last && Array.isArray(last.lines) && Number.isSafeInteger(last.gross_cents)) {
        setGross(toText(last.gross_cents));
        setRows(last.lines.map((l) => ({ ...l, key: newId(), text: toText(l.cents) })));
      } else {
        setRows(
          PRESETS.slice(0, START).map(([label, group]) => ({
            key: newId(),
            label,
            group,
            text: "",
          })),
        );
      }
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, p, rows, read]);

  // Take-home as you type, through the engine.
  useEffect(() => {
    if (!rows) return;
    let alive = true;
    void (async () => {
      const lines = await readLines(rows);
      const g = gross.trim() ? await parseAmount(gross).catch(() => null) : null;
      if (!alive) return;
      if (g === null || lines === null) {
        setNet(null);
        setProblem(null);
        return;
      }
      try {
        const r = await paycheckStub(g, lines);
        if (alive) {
          setNet(r.net_cents);
          setProblem(null);
        }
      } catch (e) {
        if (!alive) return;
        setNet(null);
        setProblem(
          (e as { code?: string }).code === "deductions_exceed_gross"
            ? "More comes out than you earned."
            : null,
        );
      }
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [gross, rows]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each field is the trigger
  useEffect(() => setError(null), [gross, rows]);

  if (p === undefined || rows === null)
    return <ScreenHeader title="Your pay stub" actions={null} />;

  const deposit = p?.summary?.latest ?? null;
  const shown = new Set(rows.map((r) => r.label));
  const offered = PRESETS.filter(([label]) => !shown.has(label));

  function setRow(key: string, text: string) {
    setRows((rs) => (rs ?? []).map((r) => (r.key === key ? { ...r, text } : r)));
  }
  function addRow(label: string, group: PayStubGroup) {
    setRows((rs) => [...(rs ?? []), { key: newId(), label, group, text: "" }]);
  }
  function removeRow(key: string) {
    setRows((rs) => (rs ?? []).filter((r) => r.key !== key));
  }

  async function save() {
    if (busy || !rows) return;
    const g = gross.trim() ? await parseAmount(gross).catch(() => null) : null;
    if (g === null || g <= 0) {
      setError(gross.trim() ? "Check what you earned." : "Add what you earned.");
      grossBox.current?.focus();
      return;
    }
    const lines = await readLines(rows);
    if (lines === null) {
      const bad = await firstBad(rows);
      setError(`Check the amount for ${bad?.label ?? "a line"}.`);
      if (bad) document.getElementById(`${ids}-${bad.key}`)?.focus();
      return;
    }
    let result: { net_cents: number };
    try {
      result = await paycheckStub(g, lines);
    } catch {
      setError("More comes out than you earned.");
      grossBox.current?.focus();
      return;
    }
    if (!p) return;
    setBusy(true);
    const stamp = new Date().toISOString();
    await db.pay_stubs.add({
      id: newId(),
      employer: p.employer_key,
      pay_date: read?.pay_date ?? deposit?.date ?? todayIso(),
      gross_cents: g,
      lines,
      net_cents: result.net_cents,
      entry_id: p.latest_entry_id,
      source: read ? "pdf" : "typed",
      ...(read ? { ytd_gross_cents: read.ytd_gross_cents, ytd_net_cents: read.ytd_net_cents } : {}),
      created_at: stamp,
      updated_at: stamp,
    });
    navigate("/paycheck");
  }

  const title = deposit ? `Your ${formatDay(deposit.date)} paycheck` : "Your pay stub";
  return (
    <>
      <ScreenHeader title={title} actions={null} />
      <div className="pc">
        {read ? (
          <p className="pc-line" role="status">
            Read from your stub. Check, then save.
          </p>
        ) : (
          <PdfPick title="Read it from a PDF" sub="Your stub fills this in." onRead={fill} />
        )}
        <Card as="div" role="group" aria-label="What you earned">
          <label className="auth__field">
            <span className="auth__label">Earned, before anything comes out</span>
            <input
              ref={grossBox}
              className="auth__input"
              inputMode="decimal"
              value={gross}
              onChange={(e) => setGross(e.target.value)}
              placeholder="$0.00"
            />
          </label>
          <p className="auth__hint">Most stubs call it gross pay.</p>
        </Card>

        <Card as="div" role="group" aria-label="What comes out">
          <p className="sk-card__eyebrow">What comes out</p>
          <ul className="pc-lines">
            {rows.map((r) => (
              <li key={r.key}>
                <label className="pc-line-field" htmlFor={`${ids}-${r.key}`}>
                  {r.label}
                  <span className="pc-line-group">{GROUP_NAMES[r.group]}</span>
                </label>
                <input
                  id={`${ids}-${r.key}`}
                  className="auth__input pc-amount"
                  inputMode="decimal"
                  value={r.text}
                  placeholder="$0.00"
                  onChange={(e) => setRow(r.key, e.target.value)}
                />
                <button
                  type="button"
                  className="auth__link"
                  aria-label={`Remove ${r.label}`}
                  onClick={() => removeRow(r.key)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <div className="chips">
            {offered.map(([label, group]) => (
              <button
                key={label}
                type="button"
                className="sk-chip sk-chip--neutral"
                onClick={() => addRow(label, group)}
              >
                + {label}
              </button>
            ))}
            <button
              type="button"
              className="sk-chip sk-chip--accent"
              aria-expanded={adding}
              onClick={() => setAdding((a) => !a)}
            >
              + Your own
            </button>
          </div>
          {adding ? (
            <div className="pc-own">
              <label className="auth__field">
                <span className="auth__label">Name on your stub</span>
                <input
                  className="auth__input"
                  value={ownName}
                  maxLength={40}
                  onChange={(e) => setOwnName(e.target.value)}
                />
              </label>
              <fieldset className="chips" style={{ border: 0, margin: 0, padding: 0 }}>
                <legend className="auth__label">It's part of</legend>
                {(Object.keys(GROUP_NAMES) as PayStubGroup[]).map((g) => (
                  <label className="chip-option" key={g}>
                    <input
                      className="segmented__input"
                      type="radio"
                      name={`${ids}-group`}
                      checked={ownGroup === g}
                      onChange={() => setOwnGroup(g)}
                    />
                    {GROUP_NAMES[g]}
                  </label>
                ))}
              </fieldset>
              <Button
                variant="secondary"
                onClick={() => {
                  if (!ownName.trim()) return setError("Name the line first.");
                  addRow(ownName.trim(), ownGroup);
                  setOwnName("");
                  setAdding(false);
                }}
              >
                Add line
              </Button>
            </div>
          ) : null}
        </Card>

        <Card as="div" role="group" aria-label="Take-home">
          <p className="sk-card__eyebrow">Take-home</p>
          <p className="sk-card__hero">{net === null ? "—" : formatCents(net)}</p>
          {problem ? (
            <p className="pc-warn">{problem}</p>
          ) : net !== null && deposit ? (
            net === deposit.amount_cents ? (
              <p className="pc-match">✓ Matches your {formatDay(deposit.date)} deposit</p>
            ) : (
              <p className="pc-line">
                Your {formatDay(deposit.date)} deposit was {formatCents(deposit.amount_cents)}.
              </p>
            )
          ) : null}
        </Card>

        {error ? (
          <p className="auth__error" role="alert">
            {error}
          </p>
        ) : null}
        <Button onClick={() => void save()} disabled={busy}>
          Save my paycheck
        </Button>
        <p className="auth__fineprint">Kept on this device. Numbers and names only.</p>
      </div>
    </>
  );
}

const grossText = (stub: ParsedStub) => (stub.gross_cents === null ? "" : toText(stub.gross_cents));

const rowsOf = (stub: ParsedStub): Row[] =>
  stub.lines.map((l) => ({
    key: newId(),
    label: l.label,
    group: l.group,
    text: toText(l.cents),
    ytd_cents: l.ytd_cents,
  }));

/** Every line with an amount, through the engine; blank lines are left out; null if one is bad. */
async function readLines(rows: Row[]): Promise<PayStubLine[] | null> {
  const out: PayStubLine[] = [];
  for (const r of rows) {
    if (!r.text.trim()) continue;
    const cents = await parseAmount(r.text).catch(() => null);
    if (cents === null || cents < 0) return null;
    if (cents > 0)
      out.push({
        label: r.label,
        group: r.group,
        cents,
        ...(r.ytd_cents !== undefined ? { ytd_cents: r.ytd_cents } : {}),
      });
  }
  return out;
}

async function firstBad(rows: Row[]): Promise<Row | null> {
  for (const r of rows) {
    if (!r.text.trim()) continue;
    const cents = await parseAmount(r.text).catch(() => null);
    if (cents === null || cents < 0) return r;
  }
  return null;
}
