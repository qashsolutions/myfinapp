import "../auth/auth.css";
import "../entries/entries.css";
import "../imports/imports.css";
import "./switch.css";

import { Button, buttonClass, Card, List, ListRow, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { AccountType, DateFormat } from "../../data/db.ts";
import { readFileText } from "../../data/files.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { type CsvTable, parseCsv } from "../../importers/csv.ts";
import { maskFileName } from "../../importers/masking.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { byLabel } from "../../lib/order.ts";
import { useEntitlements } from "../billing/entitlements.ts";
import { PlanLimit } from "../billing/PlanLimit.tsx";
import { MAX_OWN } from "../categories/categories.ts";
import { ENTRIES_PATH } from "../entries/paths.ts";
import { MB, sizeOf } from "../imports/batch.ts";
import { fileSha256 } from "../imports/duplicates.ts";
import { SWITCH_SOURCES, type SwitchSourceId, sourceOf } from "./sources.ts";
import {
  ACCOUNT_NAME_MAX,
  type AccountTarget,
  type CategoryChoice,
  guessAccountType,
  newCategoryRoom,
  runSwitch,
  type SourceAccount,
  type SourceCategory,
  type SwitchReport,
  sameAccount,
  sourceAccounts,
  sourceCategories,
} from "./switchImport.ts";
import {
  commaDecimals,
  cutChars,
  detectSource,
  FIELD_LABEL,
  type FieldKey,
  guessSwitchMapping,
  looksBinary,
  missingFields,
  type ReadResult,
  readRows,
  type SwitchMapping,
  type SwitchRow,
} from "./switchRead.ts";

type Step = "app" | "columns" | "accounts" | "categories" | "done";
const STEP_NUMBER: Record<Step, number> = {
  app: 1,
  columns: 2,
  accounts: 3,
  categories: 4,
  done: 5,
};

const TYPES: Array<[AccountType, string]> = [
  ["checking", "Checking"],
  ["savings", "Savings"],
  ["credit_card", "Credit card"],
  ["cash", "Cash"],
];

const MISSING_TEXT: Record<string, string> = {
  date: "Pick the Date column.",
  name: "Pick the Name or Bank text column.",
  amount: "Pick Amount, or Money out and in.",
};

interface Picked {
  file: File;
  table: CsvTable;
  sha: string | null;
}

/** "This file" for a file with no account column; else the name it gives. */
const accountTitle = (name: string) => name || "This file";

/**
 * Switch to Qash (owner decision, December 8, 2026; docs/spec.md "Switch to Qash"): history from
 * YNAB, Monarch or Mint, read on this device. Five steps: the app and its file, the columns we
 * found, the accounts, the categories, then what came over. Nothing is sent anywhere.
 */
export function SwitchFlow() {
  const { db } = useDb();
  const navigate = useNavigate();
  const { entitlements } = useEntitlements();
  const ids = useId();
  const [step, setStep] = useState<Step>("app");
  const [app, setApp] = useState<SwitchSourceId | "other" | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fits, setFits] = useState<SwitchSourceId | "none" | null>(null);
  const [mapping, setMapping] = useState<SwitchMapping | null>(null);
  const [read, setRead] = useState<ReadResult | null>(null);
  const [targets, setTargets] = useState<Map<string, AccountTarget>>(new Map());
  const [cats, setCats] = useState<SourceCategory[]>([]);
  const [choices, setChoices] = useState<Map<string, CategoryChoice>>(new Map());
  const [keepFile, setKeepFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  const [report, setReport] = useState<SwitchReport | null>(null);
  const appBox = useRef<HTMLFieldSetElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const source = app && app !== "other" ? app : null;

  function say(text: string, focus?: HTMLElement | null) {
    setMissing(text);
    focus?.focus();
  }

  async function pick(file: File | undefined) {
    setProblem(null);
    setFits(null);
    setMissing(null);
    setPicked(null);
    if (!file) return;
    if (file.size > entitlements.import_file_mb * MB) {
      setProblem(
        `This file is ${sizeOf(file.size)}. The limit is ${entitlements.import_file_mb} MB.`,
      );
      return;
    }
    let text: string;
    try {
      text = await readFileText(file);
    } catch {
      setProblem("We couldn't open that file. Try again.");
      return;
    }
    if (text.trim() === "") {
      setProblem("This file is empty. Export it again.");
      return;
    }
    // A zip or a picture reads as control characters: never a CSV.
    const sample = text.slice(0, 4096);
    if (looksBinary(sample)) {
      setProblem("This isn't a CSV file. Unzip it first, then pick the CSV.");
      return;
    }
    const table = parseCsv(text);
    if (table.rows.length === 0) {
      setProblem("This file has no rows. Export it again.");
      return;
    }
    setPicked({ file, table, sha: await fileSha256(file) });
  }

  function next() {
    if (!app) return say("Pick the app first.", appBox.current?.querySelector("input"));
    if (app === "other") return navigate("/import");
    if (!picked) return say("Choose the export file first.", fileInput.current);
    const m = guessSwitchMapping(picked.table);
    const found = detectSource(picked.table.headers);
    if (commaDecimals(picked.table, m)) {
      setProblem("This file isn't in US dollars. Qash reads US dollars only.");
      return;
    }
    if (found !== app && (found !== null || missingFields(m).length > 0)) {
      setFits(found ?? "none");
      return;
    }
    openColumns(m);
  }

  function openColumns(m: SwitchMapping) {
    setMapping(m);
    setFits(null);
    setMissing(null);
    setStep("columns");
  }

  async function columnsRight() {
    if (!picked || !mapping || !source) return;
    const first = missingFields(mapping)[0];
    if (first)
      return say(
        MISSING_TEXT[first] as string,
        document.getElementById(`${ids}-field-${first === "name" ? "name" : first}`),
      );
    const result = await readRows(picked.table, mapping, source, parseAmount);
    if (result.rows.length === 0 && result.starts.length === 0)
      return say("No rows could be read. Check Date and Amount.");
    const accounts = await db.accounts.toArray();
    const map = new Map<string, AccountTarget>();
    for (const a of sourceAccounts(result)) {
      const same = sameAccount(a.name, accounts);
      map.set(
        a.name,
        same
          ? { kind: "existing", id: same.id }
          : {
              kind: "new",
              label: cutChars(a.name || sourceOf(source).name, ACCOUNT_NAME_MAX),
              type: guessAccountType(a.name),
            },
      );
    }
    setRead(result);
    setTargets(map);
    setMissing(null);
    setStep("accounts");
  }

  async function accountsRight(over: boolean) {
    if (!read) return;
    if (over) return say("Your plan reads fewer accounts. Leave some out.");
    // Only the categories of rows that will come in.
    const found = await sourceCategories(
      db,
      read.rows.filter((r) => targets.get(r.account)?.kind !== "skip"),
    );
    setCats(found);
    setChoices(new Map(found.map((c) => [c.name, c.exact ?? "none"])));
    setMissing(null);
    setStep("categories");
  }

  async function bringIn() {
    if (!read || !source || busy) return;
    setBusy(true);
    setMissing(null);
    try {
      const result = await runSwitch(db, {
        source,
        read,
        accounts: targets,
        categories: choices,
        file: picked?.file ?? null,
        fileSha: picked?.sha ?? null,
        keepFile,
      });
      setReport(result);
      setStep("done");
    } catch {
      setMissing("It didn't finish. Try again. Nothing counts twice.");
    } finally {
      setBusy(false);
    }
  }

  function back() {
    setMissing(null);
    setStep((s) =>
      s === "categories" ? "accounts" : s === "accounts" ? "columns" : s === "columns" ? "app" : s,
    );
  }

  return (
    <>
      <ScreenHeader
        title="Switch to Qash"
        back={step === "app" ? "/import" : undefined}
        actions={
          step === "done" ? null : <span className="import-step">{STEP_NUMBER[step]} of 5</span>
        }
      />
      {step !== "app" && step !== "done" ? (
        <button type="button" className="auth__link" onClick={back}>
          ‹ Back
        </button>
      ) : null}
      {step === "app" ? (
        <>
          <p className="auth__lead">Bring your history over in minutes.</p>
          <fieldset ref={appBox} className="switch-apps">
            <legend className="section-title">Which app?</legend>
            {[
              ...SWITCH_SOURCES.map((s) => [s.id, s.name] as const),
              ["other", "Other app"] as const,
            ].map(([id, name]) => (
              <label className="chip-option" key={id}>
                <input
                  className="segmented__input"
                  type="radio"
                  name={`${ids}-app`}
                  value={id}
                  checked={app === id}
                  onChange={() => {
                    setApp(id);
                    setMissing(null);
                    setFits(null);
                  }}
                />
                {name}
              </label>
            ))}
          </fieldset>
          {source ? (
            <ol className="switch-steps" aria-label={`Get your ${sourceOf(source).name} file`}>
              {sourceOf(source).steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          ) : null}
          {app === "other" ? (
            <p className="auth__hint">Use the general import. It reads any bank CSV.</p>
          ) : null}
          {app !== "other" ? (
            <label className="dropzone" htmlFor={`${ids}-file`}>
              <span className="dropzone__title">
                {picked ? maskFileName(picked.file.name) : "Choose the export file"}
              </span>
              <span className="dropzone__sub">
                {picked
                  ? `${picked.table.rows.length} ${picked.table.rows.length === 1 ? "row" : "rows"}`
                  : "A CSV file"}
              </span>
              <input
                ref={fileInput}
                id={`${ids}-file`}
                type="file"
                accept=".csv,.tsv,.txt,text/csv"
                onChange={(e) => void pick(e.target.files?.[0])}
              />
            </label>
          ) : null}
          <p className="import-note">Read on this device. Nothing is sent.</p>
          {problem ? (
            <p className="auth__error" role="alert">
              {problem}
            </p>
          ) : null}
          {fits && source && mapping === null ? (
            <Card as="div" role="status" className="switch-mismatch">
              <Word>Review</Word>
              <p>
                {fits === "none"
                  ? `These aren't ${sourceOf(source).name}'s columns.`
                  : `This looks like a ${sourceOf(fits).name} file.`}
              </p>
              <div className="switch-actions">
                {fits !== "none" ? (
                  <Button
                    onClick={() => {
                      setApp(fits);
                      if (picked) openColumns(guessSwitchMapping(picked.table));
                    }}
                  >
                    Read it as {sourceOf(fits).name}
                  </Button>
                ) : null}
                <Link to="/import" className={buttonClass({ variant: "secondary" })}>
                  Use the general import
                </Link>
                <Button
                  variant="ghost"
                  onClick={() => picked && openColumns(guessSwitchMapping(picked.table))}
                >
                  Match the columns myself
                </Button>
              </div>
            </Card>
          ) : null}
          {missing ? (
            <p className="auth__error" role="alert">
              {missing}
            </p>
          ) : null}
          {app === "other" ? (
            <Link to="/import" className={buttonClass({ block: true })}>
              Open the general import
            </Link>
          ) : (
            <Button block onClick={next}>
              Read file
            </Button>
          )}
        </>
      ) : null}
      {step === "columns" && picked && mapping && source ? (
        <ColumnsStep
          idPrefix={ids}
          table={picked.table}
          mapping={mapping}
          source={source}
          onChange={(m) => {
            setMapping(m);
            setMissing(null);
          }}
        />
      ) : null}
      {step === "accounts" && read ? (
        <AccountsStep
          read={read}
          targets={targets}
          onChange={(t) => {
            setTargets(t);
            setMissing(null);
          }}
          onNext={accountsRight}
          missing={missing}
        />
      ) : null}
      {step === "categories" && read ? (
        <CategoriesStep
          total={read.rows.filter((r) => targets.get(r.account)?.kind !== "skip").length}
          cats={cats}
          choices={choices}
          onChange={(c) => {
            setChoices(c);
            setMissing(null);
          }}
          keepFile={keepFile}
          onKeepFile={setKeepFile}
          busy={busy}
          missing={missing}
          onMissing={setMissing}
          onImport={bringIn}
        />
      ) : null}
      {step === "done" && report ? <ReportStep report={report} /> : null}
      {step === "columns" ? (
        <>
          {missing ? (
            <p className="auth__error" role="alert">
              {missing}
            </p>
          ) : null}
          <Button block onClick={() => void columnsRight()}>
            Looks right
          </Button>
        </>
      ) : null}
    </>
  );
}

const PREVIEW_ROWS = 3;

function ColumnsStep({
  idPrefix,
  table,
  mapping,
  source,
  onChange,
}: {
  idPrefix: string;
  table: CsvTable;
  mapping: SwitchMapping;
  source: SwitchSourceId;
  onChange: (m: SwitchMapping) => void;
}) {
  const [preview, setPreview] = useState<SwitchRow[]>([]);
  // One amount column, or money out and in apart (YNAB); the person can switch.
  const [twoColumns, setTwoColumns] = useState(mapping.amount === null);
  useEffect(() => {
    let alive = true;
    const sample: CsvTable = { ...table, rows: table.rows.slice(0, 30) };
    void readRows(sample, mapping, source, parseAmount).then((r) => {
      if (alive) setPreview(r.rows.slice(0, PREVIEW_ROWS));
    });
    return () => {
      alive = false;
    };
  }, [table, mapping, source]);
  const fields: FieldKey[] = [
    "date",
    "name",
    "bank",
    ...(twoColumns ? (["out", "in"] as const) : (["amount", "type"] as const)),
    "category",
    "account",
    "notes",
    "tags",
  ];
  const set = (patch: Partial<SwitchMapping>) => onChange({ ...mapping, ...patch });
  return (
    <>
      <h2 className="section-title">We found these columns</h2>
      <p className="auth__lead">Check each one. Change any that's wrong.</p>
      <div className="fields switch-fields">
        {fields.map((field) => (
          <div className="map-row" key={field}>
            <label htmlFor={`${idPrefix}-field-${field}`}>{FIELD_LABEL[field]}</label>
            <span className="map-row__arrow" aria-hidden="true">
              →
            </span>
            <select
              id={`${idPrefix}-field-${field}`}
              value={mapping[field] ?? ""}
              onChange={(e) =>
                set({ [field]: e.target.value === "" ? null : Number(e.target.value) })
              }
            >
              <option value="">Not in this file</option>
              {table.headers.map((h, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a header's place is its identity
                <option key={i} value={i}>
                  {h || `Column ${i + 1}`}
                </option>
              ))}
            </select>
          </div>
        ))}
        <div className="map-meta">
          <button
            type="button"
            className="auth__link"
            onClick={() => {
              if (twoColumns) set({ amount: mapping.out ?? mapping.in, out: null, in: null });
              else set({ out: mapping.amount, in: null, amount: null, type: null });
              setTwoColumns(!twoColumns);
            }}
          >
            {twoColumns ? "One amount column" : "Two columns: out and in"}
          </button>
          <label>
            Dates:
            <select
              value={mapping.date_format}
              onChange={(e) => set({ date_format: e.target.value as DateFormat })}
              aria-label="Date format"
            >
              <option value="MDY">MM/DD/YYYY</option>
              <option value="DMY">DD/MM/YYYY</option>
              <option value="YMD">YYYY-MM-DD</option>
            </select>
          </label>
        </div>
      </div>
      <h2 className="section-title">How they'll be saved</h2>
      <List card aria-label="The first rows as they'll be saved">
        {preview.map((r) => (
          <ListRow
            key={r.row}
            leading={<span className="sk-row__sublabel">{formatDay(r.date)}</span>}
            label={<span className="switch-name">{r.name || r.bank || "No name"}</span>}
            sublabel={
              <span className="switch-name">
                {[r.transfer ? "Transfer" : r.category || "No category", accountTitle(r.account)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            }
            value={formatCents(r.amount_cents, r.amount_cents < 0 ? "out" : "in")}
            valueTone={r.amount_cents < 0 ? "default" : "success"}
          />
        ))}
        {preview.length === 0 ? (
          <ListRow label="Nothing readable yet. Check Date and Amount." />
        ) : null}
      </List>
    </>
  );
}

function AccountsStep({
  read,
  targets,
  onChange,
  onNext,
  missing,
}: {
  read: ReadResult;
  targets: Map<string, AccountTarget>;
  onChange: (t: Map<string, AccountTarget>) => void;
  onNext: (over: boolean) => void;
  missing: string | null;
}) {
  const { db } = useDb();
  const ids = useId();
  const { entitlements } = useEntitlements();
  const accounts = useLiveQuery(() => db.accounts.orderBy("created_at").toArray(), [db]);
  const importedInto = useLiveQuery(
    async () => new Set((await db.statement_imports.toArray()).map((s) => s.account_id)),
    [db],
  );
  const found: SourceAccount[] = useMemo(() => sourceAccounts(read), [read]);
  const max = entitlements.statement_accounts_max;
  // Accounts this would read for the first time: every new one, and each of ours never imported into.
  const all = [...targets.values()];
  const firstTime =
    all.filter((t) => t.kind === "new").length +
    new Set(all.flatMap((t) => (t.kind === "existing" && !importedInto?.has(t.id) ? [t.id] : [])))
      .size;
  const over = max !== null && (importedInto?.size ?? 0) + firstTime > max;
  const set = (name: string, t: AccountTarget) => onChange(new Map(targets).set(name, t));
  if (!accounts || !importedInto) return null;
  return (
    <>
      <h2 className="section-title">Which accounts?</h2>
      <p className="auth__lead">Match each one to yours, or add it.</p>
      {found.map((a, i) => {
        const t = targets.get(a.name) ?? { kind: "skip" };
        const value = t.kind === "existing" ? t.id : t.kind;
        return (
          <Card as="div" key={a.name} className="switch-card">
            <p className="switch-card__title switch-name">{accountTitle(a.name)}</p>
            <p className="switch-card__sub">
              {a.count} {a.count === 1 ? "row" : "rows"}
            </p>
            <label className="auth__label" htmlFor={`${ids}-acct-${i}`}>
              Goes into
            </label>
            <select
              id={`${ids}-acct-${i}`}
              className="auth__input"
              value={value}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "skip") set(a.name, { kind: "skip" });
                else if (v === "new")
                  set(a.name, {
                    kind: "new",
                    label: cutChars(a.name || "Imported", ACCOUNT_NAME_MAX),
                    type: guessAccountType(a.name),
                  });
                else set(a.name, { kind: "existing", id: v });
              }}
            >
              {(accounts ?? []).map((acct) => (
                <option key={acct.id} value={acct.id}>
                  {acct.label}
                </option>
              ))}
              <option value="new">
                + New account {cutChars(a.name || "Imported", ACCOUNT_NAME_MAX)}
              </option>
              <option value="skip">Leave it out</option>
            </select>
            {t.kind === "new" ? (
              <>
                <label className="auth__label" htmlFor={`${ids}-type-${i}`}>
                  Type
                </label>
                <select
                  id={`${ids}-type-${i}`}
                  className="auth__input"
                  value={t.type}
                  onChange={(e) => set(a.name, { ...t, type: e.target.value as AccountType })}
                >
                  {TYPES.map(([type, name]) => (
                    <option key={type} value={type}>
                      {name}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
          </Card>
        );
      })}
      {over ? (
        <PlanLimit>
          Your plan reads {max} {max === 1 ? "account" : "accounts"}. Leave some out, or see plans.
        </PlanLimit>
      ) : null}
      {missing ? (
        <p className="auth__error" role="alert">
          {missing}
        </p>
      ) : null}
      <Button block onClick={() => onNext(over)}>
        Next: categories
      </Button>
    </>
  );
}

function CategoriesStep({
  total,
  cats,
  choices,
  onChange,
  keepFile,
  onKeepFile,
  busy,
  missing,
  onMissing,
  onImport,
}: {
  total: number;
  cats: SourceCategory[];
  choices: Map<string, CategoryChoice>;
  onChange: (c: Map<string, CategoryChoice>) => void;
  keepFile: boolean;
  onKeepFile: (on: boolean) => void;
  busy: boolean;
  missing: string | null;
  onMissing: (text: string | null) => void;
  onImport: () => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const ours = useLiveQuery(() => db.categories.toArray(), [db]);
  const visible = (ours ?? []).filter((c) => !c.hidden);
  const spending = visible
    .filter((c) => c.kind === "expense")
    .sort((a, b) => byLabel(a.name, b.name));
  const income = visible.filter((c) => c.kind === "income").sort((a, b) => byLabel(a.name, b.name));
  const nameOf = (id: string | null) => visible.find((c) => c.id === id)?.name ?? null;
  const room = newCategoryRoom(choices, ours ?? []);
  const tooMany = room.adding > room.room;
  const withSuggestion = cats.filter((c) => c.suggestion && choices.get(c.name) === "none");

  function takeSuggestions() {
    const next = new Map(choices);
    for (const c of withSuggestion) next.set(c.name, c.suggestion as string);
    onChange(next);
  }

  function go() {
    if (tooMany) {
      onMissing(`You can have ${MAX_OWN} of your own. Pick ours for ${room.adding - room.room}.`);
      document.getElementById(`${ids}-cat-0`)?.focus();
      return;
    }
    onImport();
  }

  // Our categories first, so a match shows at once and never as "Not sorted".
  if (!ours) return null;
  return (
    <>
      <h2 className="section-title">Sort the categories</h2>
      <p className="auth__lead">
        {cats.length === 0 ? "This file has no categories." : "Pick one of ours for each."}
      </p>
      {withSuggestion.length > 0 ? (
        <Button variant="secondary" block onClick={takeSuggestions}>
          Use suggestions for all
        </Button>
      ) : null}
      {cats.map((c, i) => {
        const choice = choices.get(c.name) ?? "none";
        const suggested = nameOf(c.suggestion);
        return (
          <Card as="div" key={c.name} className="switch-card">
            <p className="switch-card__title switch-name">{c.name}</p>
            <p className="switch-card__sub">
              {c.count} {c.count === 1 ? "row" : "rows"}
              {suggested && choice === "none" ? ` · Suggested: ${suggested}` : ""}
            </p>
            <label className="auth__label" htmlFor={`${ids}-cat-${i}`}>
              In Qash
            </label>
            <select
              id={`${ids}-cat-${i}`}
              className="auth__input"
              value={choice}
              onChange={(e) => {
                onMissing(null);
                onChange(new Map(choices).set(c.name, e.target.value));
              }}
            >
              <option value="none">Not sorted</option>
              <option value="new">+ New: {cutChars(c.name, 24)}</option>
              <optgroup label="Spending">
                {spending.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Income">
                {income.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </Card>
        );
      })}
      {tooMany ? (
        <p className="auth__hint" role="status">
          You can have {MAX_OWN} of your own. This adds {room.adding}.
        </p>
      ) : null}
      <Toggle
        label="Keep a copy of the file"
        description="On this device only. Off by default."
        checked={keepFile}
        onChange={onKeepFile}
      />
      {missing ? (
        <p className="auth__error" role="alert">
          {missing}
        </p>
      ) : null}
      <Button block onClick={go} disabled={busy}>
        {busy ? "Bringing them in…" : `Bring in ${total} ${total === 1 ? "entry" : "entries"}`}
      </Button>
    </>
  );
}

const SKIP_TEXT: Record<keyof SwitchReport["skipped"], string> = {
  date: "a date we can't read",
  amount: "an amount we can't read",
  zero: "no amount",
  left_out: "an account you left out",
};

function ReportStep({ report }: { report: SwitchReport }) {
  const skips = (Object.keys(SKIP_TEXT) as Array<keyof SwitchReport["skipped"]>).filter(
    (k) => report.skipped[k] > 0,
  );
  const to = report.newestMonth ? `${ENTRIES_PATH}&month=${report.newestMonth}` : ENTRIES_PATH;
  return (
    <>
      <Card as="div" className="switch-card">
        <Word>Done</Word>
        <h2 className="switch-card__title">Here's what came over</h2>
        <p className="switch-card__sub">
          {report.added} {report.added === 1 ? "entry" : "entries"} added.{" "}
          {report.keptFile ? "A copy is kept on this device." : "The file wasn't kept."}
        </p>
      </Card>
      {report.accounts.map((a) => (
        <Card as="div" key={a.label} className="switch-card">
          <p className="switch-card__title switch-name">{a.label}</p>
          <ul className="switch-report">
            <li>{a.added} added</li>
            {a.already > 0 ? <li>{a.already} already in Qash, skipped</li> : null}
            {a.linked > 0 ? <li>{a.linked} come from your bank link, skipped</li> : null}
            {a.transfers > 0 ? (
              <li>
                {a.transfers === 1
                  ? "1 marked as a transfer"
                  : `${a.transfers} marked as transfers`}
              </li>
            ) : null}
            {a.splits > 0 ? <li>{a.splits} split parts, each its own entry</li> : null}
            {a.balance ? <li>Starting balance saved</li> : null}
          </ul>
        </Card>
      ))}
      <Card as="div" className="switch-card">
        <p className="switch-card__title">Categories</p>
        <ul className="switch-report">
          {report.categoriesMapped > 0 ? <li>{report.categoriesMapped} matched to ours</li> : null}
          {report.categoriesCreated > 0 ? (
            <li>
              {report.categoriesCreated === 1
                ? "1 new one made"
                : `${report.categoriesCreated} new ones made`}
            </li>
          ) : null}
        </ul>
      </Card>
      {skips.length > 0 ? (
        <Card as="div" className="switch-card">
          <p className="switch-card__title">Rows left out</p>
          <ul className="switch-report">
            {skips.map((k) => (
              <li key={k}>
                {report.skipped[k]} with {SKIP_TEXT[k]}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Link to={to} className={buttonClass({ block: true })}>
        Open Money in &amp; out
      </Link>
    </>
  );
}
