import { releasePartners } from "../entries/transfers.ts";
import "../auth/auth.css";
import "../groups/groups.css";
import "../entries/entries.css";

import { Button, buttonClass, Card, Chip, List, ListRow, Sheet, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { recordDeletion } from "../../data/backup/snapshot.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { type Account, type AccountType, newId } from "../../data/db.ts";
import { deleteReceiptsOf } from "../../data/receipts.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { dayOf, formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { ChipsOrOwn } from "../goals/CustomValueSheet.tsx";
import { balanceSourceText, bankName, linkedStatusText } from "../linking/anchorText.ts";

const TYPE_LABELS: Record<AccountType, string> = {
  checking: "Checking",
  savings: "Savings",
  credit_card: "Card",
  cash: "Cash",
};

/**
 * Accounts & imports (mockup F6Accounts): every account with its balance as the big number and
 * one line on where its data comes from (November 30, 2026); set a balance; add or remove an account (category rules and saved names are on Categories since October 23, 2026). Everything here lives
 * on this device; removing an account deletes its imported transactions after you confirm.
 */
/** Suggested due days; any day 1 to 31 works (31 is the last day of a shorter month). */
export const DUE_DAY_OPTIONS: Array<[string, string]> = [
  ["", "None"],
  ["1", "1st"],
  ["15", "15th"],
  ["31", "Last day"],
];

export function AccountsManager() {
  const { db } = useDb();
  const ids = useId();
  const today = todayIso();
  const accounts = useLiveQuery(() => db.accounts.orderBy("created_at").toArray(), [db]);
  const anchors = useLiveQuery(() => db.balance_anchors.toArray(), [db]);
  const imports = useLiveQuery(() => db.statement_imports.toArray(), [db]);
  const categories = useLiveQuery(() => db.categories.toArray(), [db]);
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const [balanceFor, setBalanceFor] = useState<Account | null>(null);
  const [label, setLabel] = useState("");
  const [type, setType] = useState<AccountType>("checking");
  const [last4, setLast4] = useState("");
  const [dueDay, setDueDay] = useState(""); // "" = none; "1".."31" (31 = the month's last day)
  // A card not linked: "I pay this in full each month" (owner decision, November 30, 2026)
  const [paysInFull, setPaysInFull] = useState(false);
  const [balanceText, setBalanceText] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const categoryName = new Map((categories ?? []).map((c) => [c.id, c.name]));
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  // "Anything missing?" (December 9, 2026) opens the add form with the type picked:
  // `?add=checking`, and `state.back` returns there once the account is added.
  const addType = params.get("add");
  const backTo = (location.state as { back?: unknown } | null)?.back;
  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once per `?add=`
  useEffect(() => {
    if (addType !== "checking" && addType !== "savings" && addType !== "credit_card") return;
    openEditor("new");
    setType(addType);
    setParams({}, { replace: true, state: location.state });
  }, [addType]);

  function openEditor(target: Account | "new") {
    setEditing(target);
    setLabel(target === "new" ? "" : target.label);
    setType(target === "new" ? "checking" : target.type);
    setLast4(target === "new" ? "" : (target.last4 ?? ""));
    setDueDay(target === "new" || !target.due_day ? "" : String(target.due_day));
    setPaysInFull(target !== "new" && target.pays_in_full === true);
    setError(null);
  }

  async function saveAccount() {
    if (!label.trim()) {
      setError("Give the account a name.");
      return;
    }
    const digits = last4.replace(/[^0-9]/g, "").slice(-4) || null;
    // Credit habits (October 28, 2026): only a card that isn't linked keeps its own due day.
    const linked = editing !== "new" && Boolean(editing?.linked);
    const due_day = type === "credit_card" && !linked && dueDay ? Number(dueDay) : null;
    const pays_in_full = type === "credit_card" && !linked ? paysInFull : null;
    if (editing === "new") {
      await db.accounts.add({
        id: newId(),
        label: label.trim(),
        type,
        last4: digits,
        institution: null,
        currency: "USD",
        created_at: new Date().toISOString(),
        due_day,
        pays_in_full,
      });
      if (typeof backTo === "string" && backTo.startsWith("/") && !backTo.startsWith("//")) {
        setEditing(null);
        navigate(backTo);
        return;
      }
    } else if (editing) {
      await db.accounts.update(editing.id, {
        label: label.trim(),
        type,
        last4: digits,
        due_day,
        pays_in_full,
      });
    }
    setEditing(null);
  }

  async function saveBalance() {
    if (!balanceFor) return;
    try {
      const cents = await parseAmount(balanceText);
      await db.balance_anchors.add({
        id: newId(),
        account_id: balanceFor.id,
        as_of: today,
        balance_cents: cents,
        source: "user",
        created_at: new Date().toISOString(),
      });
      setBalanceFor(null);
      setBalanceText("");
      setError(null);
    } catch {
      setError("Enter a balance like 2,100.00.");
    }
  }

  /**
   * Removing an account removes what came with it: entries, imports, anchors, mapping, kept
   * files, the entries' receipts and photos, a card's details and due dates and its net worth choice.
   */
  async function removeAccount(account: Account) {
    await db.transaction(
      "rw",
      [
        db.accounts,
        db.entries,
        db.statement_imports,
        db.balance_anchors,
        db.csv_mappings,
        db.files,
        db.receipts,
        db.card_details,
        db.card_due_dates,
        db.net_worth_items,
        db.tombstones,
      ],
      async () => {
        const imports = await db.statement_imports.where("account_id").equals(account.id).toArray();
        const fileIds = imports.map((i) => i.file_key).filter((k): k is string => k !== null);
        const entryIds = (await db.entries
          .where("account_id")
          .equals(account.id)
          .primaryKeys()) as string[];
        const anchorIds = (await db.balance_anchors
          .where("account_id")
          .equals(account.id)
          .primaryKeys()) as string[];
        const worthIds = (await db.net_worth_items.where("ref_id").equals(account.id).toArray())
          .filter((i) => i.source === "account")
          .map((i) => i.id);
        await db.files.bulkDelete(fileIds);
        await deleteReceiptsOf(db, entryIds);
        await db.card_details.delete(account.id);
        const dueIds = (await db.card_due_dates
          .where("account_id")
          .equals(account.id)
          .primaryKeys()) as string[];
        await db.card_due_dates.bulkDelete(dueIds);
        await recordDeletion(db, "card_due_dates", dueIds);
        await db.net_worth_items.bulkDelete(worthIds);
        await recordDeletion(db, "net_worth_items", worthIds);
        await db.entries.where("account_id").equals(account.id).delete();
        await db.statement_imports.where("account_id").equals(account.id).delete();
        await db.balance_anchors.where("account_id").equals(account.id).delete();
        await db.csv_mappings.delete(account.id);
        await db.accounts.delete(account.id);
        await recordDeletion(db, "entries", entryIds);
        await releasePartners(db, entryIds); // a transfer's other side, in another account
        await recordDeletion(
          db,
          "statement_imports",
          imports.map((i) => i.id),
        );
        await recordDeletion(db, "balance_anchors", anchorIds);
        await recordDeletion(db, "csv_mappings", [account.id]);
        await recordDeletion(db, "accounts", [account.id]);
      },
    );
    setConfirmRemove(null);
    setEditing(null);
  }

  return (
    <>
      <ScreenHeader
        title="Accounts & imports"
        back="/me/data"
        actions={
          <Link to="/import" className={buttonClass({ size: "sm", variant: "secondary" })}>
            Import
          </Link>
        }
      />
      {accounts?.map((a) => {
        const latest = [...(anchors ?? [])]
          .filter((x) => x.account_id === a.id)
          .sort(
            (x, y) => compareText(y.as_of, x.as_of) || compareText(y.created_at, x.created_at),
          )[0];
        const lastImport = [...(imports ?? [])]
          .filter((i) => i.account_id === a.id)
          .sort((x, y) => compareText(y.created_at, x.created_at))[0];
        const linked = linkedStatusText(
          a,
          (anchors ?? []).filter((x) => x.account_id === a.id),
        );
        // One line under the balance (November 30, 2026): where the account's data comes from.
        const status = linked
          ? linked.replace(/^Linked/, `Linked to ${bankName(a)}`)
          : lastImport
            ? `Imported ${formatDay(dayOf(lastImport.created_at))} · ${lastImport.rows_added} added${lastImport.rows_skipped ? `, ${lastImport.rows_skipped} skipped` : ""}`
            : latest
              ? balanceSourceText(latest, a).replace(/^you/, "You")
              : null;
        return (
          <Card as="section" key={a.id} aria-label={a.label}>
            <div className="goal-card__top">
              <span className="goal-card__title">{a.label}</span>
              <Chip tone="accent">
                {TYPE_LABELS[a.type]}
                {a.last4 ? ` ••${a.last4}` : ""}
              </Chip>
            </div>
            {latest ? (
              <p className="sk-card__hero">{formatCents(latest.balance_cents)}</p>
            ) : (
              <p className="sk-card__hero sk-card__hero--empty">Not set</p>
            )}
            {status ? <p className="group-row__meta">{status}</p> : null}
            <div className="suggestion__actions">
              {a.type === "cash" ? null : (
                <Link to="/import" className={buttonClass({ variant: "secondary", block: true })}>
                  Import
                </Link>
              )}
              <Button
                variant="secondary"
                block
                onClick={() => {
                  setBalanceFor(a);
                  setBalanceText("");
                  setError(null);
                }}
              >
                Set balance
              </Button>
            </div>
            <Button variant="ghost" size="sm" onClick={() => openEditor(a)}>
              Edit or remove
            </Button>
          </Card>
        );
      })}
      <Button block variant="secondary" onClick={() => openEditor("new")}>
        + Add an account
      </Button>
      <p className="auth__fineprint">Lives on this device. Removing an account asks first.</p>
      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "Add an account" : "Edit account"}
      >
        <label className="auth__field">
          <span className="auth__label">Name</span>
          <input
            className="auth__input"
            placeholder="e.g. Everyday checking"
            value={label}
            maxLength={40}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <label className="auth__field">
          <span className="auth__label">Type</span>
          <select
            className="auth__input"
            value={type}
            onChange={(e) => setType(e.target.value as AccountType)}
          >
            {(Object.keys(TYPE_LABELS) as AccountType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="auth__field">
          <span className="auth__label">Last 4 digits (optional)</span>
          <input
            id={`${ids}-last4`}
            className="auth__input"
            inputMode="numeric"
            maxLength={4}
            value={last4}
            onChange={(e) => setLast4(e.target.value)}
          />
        </label>
        {type === "credit_card" && !(editing && editing !== "new" && editing.linked) ? (
          <ChipsOrOwn
            name={`${ids}-due`}
            legend="Payment due day (optional, for Credit habits)"
            options={DUE_DAY_OPTIONS}
            value={dueDay}
            onPick={setDueDay}
            display={(v) => v}
            own={{
              label: "Own due day, 1 to 31",
              placeholder: "Day 1 to 31",
              parse: (text) => {
                const n = parseWholeNumber(text, 1, 31);
                return n === null ? { error: "Pick a day from 1 to 31." } : { value: String(n) };
              },
            }}
          />
        ) : null}
        {type === "credit_card" && !(editing && editing !== "new" && editing.linked) ? (
          <Toggle
            checked={paysInFull}
            onChange={setPaysInFull}
            label="I pay this in full each month"
            description="No card balance alert for it."
          />
        ) : null}
        {error ? (
          <p className="auth__error" role="alert">
            {error}
          </p>
        ) : null}
        <Button block onClick={saveAccount}>
          {editing === "new" ? "Add" : "Save"}
        </Button>
        {editing && editing !== "new" ? (
          <Button
            block
            variant="ghost"
            onClick={() =>
              confirmRemove === editing.id
                ? void removeAccount(editing)
                : setConfirmRemove(editing.id)
            }
          >
            <span style={{ color: "var(--c-danger)" }}>
              {confirmRemove === editing.id
                ? "Really remove, with its transactions"
                : "Remove account"}
            </span>
          </Button>
        ) : null}
      </Sheet>
      <Sheet
        open={balanceFor !== null}
        onClose={() => setBalanceFor(null)}
        title={`Balance in ${balanceFor?.label ?? ""}`}
      >
        <p className="auth__hint">Today's balance. Later entries change the forecast from here.</p>
        <label className="auth__field">
          <span className="auth__label">Balance</span>
          <input
            className="auth__input"
            inputMode="decimal"
            placeholder="2,100.00"
            value={balanceText}
            onChange={(e) => setBalanceText(e.target.value)}
          />
        </label>
        {error ? (
          <p className="auth__error" role="alert">
            {error}
          </p>
        ) : null}
        <Button block onClick={saveBalance}>
          Save balance
        </Button>
      </Sheet>
    </>
  );
}
