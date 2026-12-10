import "../auth/auth.css";
import "./connections.css";

import { Button, Card, Chip, type ChipTone, List, ListRow } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { type MouseEvent, useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word, wordTone } from "../../app/layout/Word.tsx";
import { failureText } from "../../data/api.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { shortDate } from "../../lib/dates.ts";
import { todayIso } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { toLookAt } from "../accountscheck/AccountsCheckScreen.tsx";
import { ACCOUNTS_CHECK_PATH, useAccountsCheck } from "../accountscheck/accountsCheck.ts";
import { useEntitlements } from "../billing/entitlements.ts";
import { ChoiceChips } from "../goals/CustomValueSheet.tsx";
import {
  type LinkingOut,
  linkErrorText,
  startAddAccounts,
  startRelink,
  useLinking,
} from "../linking/linking.ts";
import { useStepUp } from "../security/StepUpPrompt.tsx";
import {
  BANK_READS,
  BANK_SENDS,
  EXTENSION_READS,
  EXTENSION_SENDS,
  IMPORT_SOURCES,
  type ImportFacts,
} from "./sources.ts";

type Filter = "all" | "banks" | "extensions" | "imports";
const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["banks", "Banks"],
  ["extensions", "Extensions"],
  ["imports", "Imports"],
];

/** "today", "yesterday", "Oct 9"; null for a moment that isn't a real date. */
function day(iso: string): string | null {
  return Number.isNaN(Date.parse(iso)) ? null : shortDate(iso);
}

const CHIP_TONE: Record<ReturnType<typeof wordTone>, ChipTone> = {
  good: "success",
  bad: "danger",
  warn: "warning",
  plain: "neutral",
};

function StatusChip({ word }: { word: string }) {
  return <Chip tone={CHIP_TONE[wordTone(word)]}>{word}</Chip>;
}

/** One short line each: what a source reads and what it sends. */
function Lines({ lines }: { lines: string[] }) {
  return (
    <span className="conn-lines">
      {lines.map((l) => (
        <span className="conn-line" key={l}>
          {l}
        </span>
      ))}
    </span>
  );
}

type Connection = LinkingOut["connections"][number];

/** What a connection asks of the person, if anything (the same states Linked banks shows). */
function attentionOf(c: Connection): { word: string; line: string } | null {
  if (c.status === "login_required")
    return { word: "Sign in", line: "Your bank asks you to sign in again." };
  if (c.new_accounts) return { word: "Found", line: "New accounts. Pick which ones Qash reads." };
  if (c.status === "revoked")
    return { word: "Review", line: "The bank ended access. Link it again." };
  if (c.expired) return { word: "Renew", line: "Your year ended. Reading stopped." };
  return null;
}

/** The one word beside a connection in the list. */
function statusOf(c: Connection, paused: boolean, here: boolean): string {
  if (paused) return "Paused";
  const ask = attentionOf(c);
  if (ask && ask.word !== "Found") return ask.word;
  if (c.renew_due) return "Renew";
  if (!here && c.status === "ok") return "Bring";
  return "Active";
}

/**
 * Me → Money & data → Connections (owner decision, December 8, 2026): every way data gets into
 * Qash in one place, first-party only. What needs attention first, then banks and cards, the
 * Qash Orders extension and imports, each with what it reads and what it sends. It links to
 * the screens that manage each one; it replaces none of them.
 */
export function ConnectionsScreen() {
  const { db } = useDb();
  const navigate = useNavigate();
  const stepUp = useStepUp();
  const { status, error, refresh } = useLinking();
  const { entitlements, known } = useEntitlements();
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // "Anything missing?" (December 9, 2026): one row while a kind waits for an answer.
  const missing = useAccountsCheck(todayIso())?.toAsk ?? 0;

  const local = useLiveQuery(async () => {
    const [orders, statements, accounts] = await Promise.all([
      db.retail_orders.toArray(),
      db.statement_imports.toArray(),
      db.accounts.toArray(),
    ]);
    const valid = (s: string) => typeof s === "string" && !Number.isNaN(Date.parse(s));
    const newest = (xs: string[]) => xs.filter(valid).sort(compareText).at(-1) ?? null;
    return {
      orders: orders.length,
      lastOrderAt: newest(orders.map((o) => o.updated_at)),
      facts: {
        statements: statements.length,
        lastStatementAt: newest(statements.map((s) => s.created_at)),
      } satisfies ImportFacts,
      linkedHere: new Set(accounts.flatMap((a) => (a.linked ? [a.linked.connection_id] : []))),
    };
  }, [db]);

  const connections = status?.connections ?? [];
  const cap = status?.max_connections;
  const paused = cap === 0;
  const noPlan = (known && entitlements.bank_links_max === 0) || paused;
  const canLink = !noPlan && status?.available === true;
  const attention = paused
    ? []
    : connections.flatMap((c) => {
        const ask = attentionOf(c);
        return ask ? [{ c, ...ask }] : [];
      });

  const go = (path: string) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    navigate(path);
  };

  async function signInAgain(id: string) {
    setNote(null);
    setBusy(id);
    const failure = await startRelink(id);
    setBusy(null);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function addAccounts(id: string) {
    setNote(null);
    if (!(await stepUp.confirm("Sharing more accounts"))) return;
    setBusy(id);
    const failure = await startAddAccounts(id);
    setBusy(null);
    if (failure) setNote(linkErrorText(failure.code));
  }

  if (!local) return <ScreenHeader title="Connections" actions={null} back="/me/data" />;

  const show = (f: Filter) => filter === "all" || filter === f;
  // Nothing at all, known for sure: no bank (or none readable), no orders, no file.
  const empty =
    status !== null &&
    connections.length === 0 &&
    local.orders === 0 &&
    !IMPORT_SOURCES.some((s) => s.used(local.facts));

  return (
    <>
      <ScreenHeader title="Connections" actions={null} back="/me/data" />
      <p className="conn-intro">Every way your data gets in.</p>

      {empty ? (
        <Card as="div" role="group" aria-label="Nothing connected">
          <Word>None</Word>
          <p>Nothing connected yet.</p>
          <span className="link-actions">
            <Button size="sm" onClick={() => navigate("/import")}>
              Add a file
            </Button>
            {canLink ? (
              <Button size="sm" variant="secondary" onClick={() => navigate("/me/linking")}>
                Link a bank
              </Button>
            ) : null}
          </span>
        </Card>
      ) : (
        <ChoiceChips
          name="conn-filter"
          options={FILTERS}
          value={filter}
          onPick={(v) => setFilter(v as Filter)}
        />
      )}

      {show("banks") && ((!empty && attention.length > 0) || missing > 0) ? (
        <section aria-labelledby="conn-attention-h" className="conn-section">
          <h2 className="section-title" id="conn-attention-h">
            Needs attention
          </h2>
          {(empty ? [] : attention).map(({ c, word, line }) => (
            <Card as="div" key={c.id} role="group" aria-label={`${c.institution_name}: ${word}`}>
              <Word>{word}</Word>
              <p className="conn-name">{c.institution_name}</p>
              <p>{line}</p>
              <span className="link-actions">
                {word === "Sign in" ? (
                  <Button size="sm" onClick={() => signInAgain(c.id)} disabled={busy !== null}>
                    {busy === c.id ? "Opening…" : "Sign in again"}
                  </Button>
                ) : word === "Found" ? (
                  <Button size="sm" onClick={() => addAccounts(c.id)} disabled={busy !== null}>
                    {busy === c.id ? "Opening…" : "Add them"}
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => navigate("/me/linking")}>
                    Open
                  </Button>
                )}
              </span>
            </Card>
          ))}
          {missing > 0 ? (
            <Card as="div" role="group" aria-label="Anything missing?">
              <Word>Missing</Word>
              <p className="conn-name">Anything missing?</p>
              <p>{toLookAt(missing)}</p>
              <span className="link-actions">
                <Button size="sm" onClick={() => navigate(ACCOUNTS_CHECK_PATH)}>
                  Open
                </Button>
              </span>
            </Card>
          ) : null}
        </section>
      ) : null}
      {note ? (
        <p className="auth__hint" role="status">
          {note}
        </p>
      ) : null}

      {!empty && show("banks") ? (
        <section aria-labelledby="conn-banks-h" className="conn-section">
          <h2 className="section-title" id="conn-banks-h">
            Banks & cards
          </h2>
          {error ? (
            <div className="conn-error">
              <p className="auth__error" role="alert">
                {failureText(error, "Your banks can't be read right now.")}
              </p>
              <Button size="sm" variant="secondary" onClick={() => void refresh()}>
                Try again
              </Button>
            </div>
          ) : null}
          {status || error ? (
            <List card aria-label="Banks & cards">
              {connections.map((c) => {
                const synced = c.last_synced_at ? day(c.last_synced_at) : null;
                return (
                  <ListRow
                    key={c.id}
                    label={c.institution_name}
                    sublabel={
                      <Lines
                        lines={[
                          synced ? `Synced ${synced}` : "Not synced yet",
                          BANK_READS,
                          BANK_SENDS,
                        ]}
                      />
                    }
                    value={<StatusChip word={statusOf(c, paused, local.linkedHere.has(c.id))} />}
                    href="/me/linking"
                    onClick={go("/me/linking")}
                  />
                );
              })}
              {error && connections.length === 0 ? (
                <ListRow
                  label="Linked banks & cards"
                  sublabel="Open to see your banks"
                  href="/me/linking"
                  onClick={go("/me/linking")}
                />
              ) : noPlan && connections.length === 0 ? (
                <ListRow
                  label="Link a bank"
                  sublabel="Not on your plan"
                  href="/me/plan"
                  onClick={go("/me/plan")}
                />
              ) : status && !status.available && connections.length === 0 ? (
                <ListRow label="Link a bank" sublabel="Not switched on yet. Files still work." />
              ) : canLink && connections.length === 0 ? (
                <ListRow
                  label="Link a bank"
                  sublabel={
                    <Lines lines={["Read-only. Disconnect any time.", BANK_READS, BANK_SENDS]} />
                  }
                  href="/me/linking"
                  onClick={go("/me/linking")}
                />
              ) : null}
            </List>
          ) : null}
        </section>
      ) : null}

      {show("extensions") ? (
        <section aria-labelledby="conn-ext-h" className="conn-section">
          <h2 className="section-title" id="conn-ext-h">
            Extensions
          </h2>
          <List card aria-label="Extensions">
            <ListRow
              label="Qash Orders"
              sublabel={
                <Lines
                  lines={[
                    local.orders > 0
                      ? [
                          local.lastOrderAt ? `Last orders ${day(local.lastOrderAt)}` : null,
                          `${local.orders} ${local.orders === 1 ? "order" : "orders"}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "Not set up. Add it to this browser.",
                    EXTENSION_READS,
                    EXTENSION_SENDS,
                  ]}
                />
              }
              value={<StatusChip word={local.orders > 0 ? "Active" : "Off"} />}
              href="/me/orders"
              onClick={go("/me/orders")}
            />
          </List>
        </section>
      ) : null}

      {!empty && show("imports") ? (
        <section aria-labelledby="conn-imports-h" className="conn-section">
          <h2 className="section-title" id="conn-imports-h">
            Imports
          </h2>
          <List card aria-label="Imports">
            {IMPORT_SOURCES.map((s) => (
              <ListRow
                key={s.id}
                label={s.label}
                sublabel={<Lines lines={[s.line(local.facts, day), s.reads, s.sends]} />}
                value={s.used(local.facts) ? <StatusChip word="Active" /> : null}
                href={s.path}
                onClick={go(s.path)}
              />
            ))}
            <ListRow
              label="Add a file"
              sublabel="CSV, OFX, QFX or PDF"
              href="/import"
              onClick={go("/import")}
            />
          </List>
        </section>
      ) : null}
    </>
  );
}
