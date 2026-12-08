import "./entries.css";

import { Button, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useRef, useState } from "react";
import { useParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { bankText, type Entry } from "../../data/db.ts";
import { merchantKey, parseAmount } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { byLabel } from "../../lib/order.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import {
  applyRule,
  entriesFor,
  removeSplitRule,
  ruleProblem,
  type SplitRule,
  saveSplitRule,
  sharesFor,
  splitRules,
} from "./splitRules.ts";

interface Row {
  key: string;
  category: string;
  kind: "amount" | "percent";
  value: string;
}

let counter = 0;
const row = (category: string, kind: Row["kind"], value = ""): Row => ({
  key: `s${++counter}`,
  category,
  kind,
  value,
});

/**
 * Always split (`/entries/:id/split-rule`, December 7, 2026, after Monarch's split rules): every
 * charge from this merchant split the same way, fixed amounts first and the rest by percent.
 * Saved on this device (synced like settings); new charges are split as they arrive.
 */
export function SplitRuleScreen() {
  const { id } = useParams();
  const { db } = useDb();
  const ids = useId();
  const entry = useLiveQuery(
    async () => (id ? ((await db.entries.get(id)) ?? null) : null),
    [db, id],
  );
  const categories = useLiveQuery(
    async () =>
      (await db.categories.toArray())
        .filter((c) => c.kind === "expense" && !c.hidden)
        .sort((a, b) => byLabel(a.name, b.name)),
    [db],
  );
  const [existing, setExisting] = useState<SplitRule | null | undefined>(undefined);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Map<string, number> | null>(null);
  const [saved, setSaved] = useState<{ rule: SplitRule; earlier: Entry[]; here: boolean } | null>(
    null,
  );
  const [doneEarlier, setDoneEarlier] = useState<number | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!entry || existing !== undefined) return;
    void (async () => {
      const key = await merchantKey(bankText(entry));
      const rule = (await splitRules(db)).find((r) => r.match === key) ?? null;
      setExisting(rule);
      const own = entry.category_id ?? "";
      setRows(
        rule
          ? [
              ...rule.fixed.map((f) => row(f.category_id, "amount", (f.cents / 100).toFixed(2))),
              ...rule.percents.map((p) => row(p.category_id, "percent", String(p.bps / 100))),
            ]
          : [row(own, "amount"), row(own, "percent", "100")],
      );
    })();
  }, [db, entry, existing]);

  /** The rows as a rule's lines, or the first thing wrong in form order. */
  async function linesOf(list: Row[]): Promise<Pick<SplitRule, "fixed" | "percents"> | string> {
    const fixed: SplitRule["fixed"] = [];
    const percents: SplitRule["percents"] = [];
    for (const [i, r] of list.entries()) {
      if (!r.value.trim()) continue;
      if (!r.category) return `Pick a category for part ${i + 1}.`;
      if (r.kind === "amount") {
        try {
          fixed.push({ category_id: r.category, cents: await parseAmount(r.value) });
        } catch {
          return `Part ${i + 1}: an amount like 20.00.`;
        }
      } else {
        const pct = parseWholeNumber(r.value.replace(/%$/, ""), 1, 100);
        if (pct === null) return `Part ${i + 1}: a whole percent, 1 to 100.`;
        percents.push({ category_id: r.category, bps: pct * 100 });
      }
    }
    const lines = { fixed, percents };
    return ruleProblem(lines) ?? lines;
  }

  const rowsKey = JSON.stringify(rows);
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowsKey is the rows' content
  useEffect(() => {
    if (!entry || !rows) return;
    let alive = true;
    void (async () => {
      const lines = await linesOf(rows);
      const shares =
        typeof lines === "string"
          ? null
          : await sharesFor(lines, entry.amount_cents, entry.category_id ?? "");
      if (alive) setPreview(shares);
    })();
    return () => {
      alive = false;
    };
  }, [rowsKey, entry]);

  if (entry === undefined || !categories) return null;
  // A missing entry (a stale link) or money in says so, never a blank screen.
  if (!entry || entry.direction !== "out" || entry.is_transfer || entry.split_parent_id)
    return (
      <>
        <ScreenHeader title="Always split" actions={null} />
        <Card>
          <p>Only a whole charge out splits this way.</p>
        </Card>
      </>
    );

  if (!rows) return null;
  const name = (cat: string) => categories.find((c) => c.id === cat)?.name ?? "Uncategorized";
  const set = (key: string, patch: Partial<Row>) => {
    setRows((rs) => (rs ?? []).map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setError(null);
  };

  async function save() {
    if (!entry || !rows) return;
    const lines = await linesOf(rows);
    if (typeof lines === "string") {
      setError(lines);
      errorRef.current?.focus();
      return;
    }
    const rule = await saveSplitRule(db, entry, lines);
    const fresh = await db.entries.get(entry.id);
    const here = fresh ? await applyRule(db, rule, fresh) : false;
    const earlier = (await entriesFor(db, rule)).filter((e) => e.id !== entry.id);
    setSaved({ rule, earlier, here });
  }

  async function splitEarlier() {
    if (!saved) return;
    let n = 0;
    for (const e of saved.earlier) if (await applyRule(db, saved.rule, e)) n += 1;
    setDoneEarlier(n);
  }

  if (saved)
    return (
      <>
        <ScreenHeader title="Always split" back={`/entries/${entry.id}`} actions={null} />
        <Card as="section" aria-label="Split rule saved">
          <Word>Done</Word>
          <p>
            {entry.merchant} splits like this from now on.
            {saved.here ? " This one is split." : ""}
          </p>
          {doneEarlier !== null ? (
            <p role="status">
              {doneEarlier} earlier {doneEarlier === 1 ? "one" : "ones"} split.
            </p>
          ) : saved.earlier.length > 0 ? (
            <Button block variant="secondary" onClick={() => void splitEarlier()}>
              Also split {saved.earlier.length} earlier{" "}
              {saved.earlier.length === 1 ? "one" : "ones"}
            </Button>
          ) : null}
        </Card>
      </>
    );

  return (
    <>
      <ScreenHeader title="Always split" back={`/entries/${entry.id}`} actions={null} />
      <Card as="section" aria-label="Split rule">
        <Word>Split</Word>
        <p className="items-line">Every {entry.merchant} charge. Amounts first, then percents.</p>
        {rows.map((r, i) => (
          <fieldset className="items-row split-rule-row" key={r.key}>
            <legend className="sr-only">Part {i + 1}</legend>
            <select
              className="auth__input"
              aria-label={`Part ${i + 1} category`}
              value={r.category}
              onChange={(e) => set(r.key, { category: e.target.value })}
            >
              <option value="">Category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              className="auth__input"
              aria-label={`Part ${i + 1} kind`}
              value={r.kind}
              onChange={(e) =>
                set(r.key, { kind: e.target.value === "percent" ? "percent" : "amount" })
              }
            >
              <option value="amount">$</option>
              <option value="percent">%</option>
            </select>
            <input
              className="auth__input"
              aria-label={`Part ${i + 1} ${r.kind === "amount" ? "amount" : "percent"}`}
              inputMode="decimal"
              placeholder={r.kind === "amount" ? "20.00" : "60"}
              value={r.value}
              onChange={(e) => set(r.key, { value: e.target.value })}
            />
            <button
              type="button"
              className="auth__link"
              aria-label={`Remove part ${i + 1}`}
              onClick={() => setRows((rs) => (rs ?? []).filter((x) => x.key !== r.key))}
            >
              Remove
            </button>
          </fieldset>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setRows((rs) => [...(rs ?? []), row(entry.category_id ?? "", "percent")])}
        >
          Add a part
        </Button>
        <p className="items-rest" role="status" id={`${ids}-preview`}>
          {preview
            ? `This ${formatCents(entry.amount_cents)}: ${[...preview.entries()]
                .map(([cat, cents]) => `${name(cat)} ${formatCents(cents)}`)
                .join(" · ")}`
            : ""}
        </p>
        {error ? (
          <p className="auth__error" role="alert" tabIndex={-1} ref={errorRef}>
            {error}
          </p>
        ) : null}
        <Button block onClick={() => void save()}>
          Save rule
        </Button>
        {existing ? (
          <Button
            block
            variant="ghost"
            onClick={() => void removeSplitRule(db, existing.id).then(() => setExisting(null))}
          >
            Stop splitting {entry.merchant}
          </Button>
        ) : null}
      </Card>
      <p className="auth__fineprint">Kept on this device. New charges split as they come in.</p>
    </>
  );
}
