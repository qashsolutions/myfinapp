import "../auth/auth.css";
import "./accountsCheck.css";

import { Button, buttonClass, Card, Sheet } from "@stackd/ui";
import { useId, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { todayIso } from "../../lib/format.ts";
import { useEntitlements } from "../billing/entitlements.ts";
import { newDraft, type WorthDraft, WorthItemSheet } from "../networth/WorthItemSheet.tsx";
import {
  ACCOUNTS_CHECK_PATH,
  type AccountsCheck,
  GROUP_KIND,
  type KindInfo,
  type KindRow,
  saveAnswer,
  useAccountsCheck,
} from "./accountsCheck.ts";

/** "Missing" (amber) while a kind waits for an answer, else "All set" (green). */
export function checkWord(check: AccountsCheck): "Missing" | "All set" {
  return check.toAsk > 0 ? "Missing" : "All set";
}

export function toLookAt(n: number): string {
  return n === 1 ? "1 to look at" : `${n} to look at`;
}

/**
 * `/accounts-check` (owner request, December 9, 2026): every kind of account or thing owned,
 * each Added ✓, answered, or asked once with Add it · I don't have one · Not now.
 */
export function AccountsCheckScreen() {
  const today = todayIso();
  const check = useAccountsCheck(today);
  return (
    <>
      <ScreenHeader title="Anything missing?" back="/me/connections" actions={null} />
      {check ? (
        <>
          <Card as="section" aria-labelledby="acheck-h">
            <h2 className="sk-card__title" id="acheck-h">
              Your accounts
            </h2>
            <Word>{checkWord(check)}</Word>
            <p className="sk-card__eyebrow" role="status">
              {check.toAsk > 0 ? toLookAt(check.toAsk) : "Nothing to look at."}
            </p>
            <p className="auth__fineprint">We ask once for each kind.</p>
          </Card>
          <CheckRows rows={check.rows} today={today} label="Every kind" />
        </>
      ) : (
        <p className="sr-only" role="status">
          Reading
        </p>
      )}
    </>
  );
}

/**
 * The compact card (the goal check-in): only the kinds to ask about now, hidden when none.
 */
export function AccountsCheckCard() {
  const today = todayIso();
  const check = useAccountsCheck(today);
  if (!check || check.toAsk === 0) return null;
  const rows = check.rows.filter((r) => r.status === "ask");
  return (
    <Card as="section" aria-labelledby="acheck-card-h" className="acheck__card">
      <h2 className="sk-card__title" id="acheck-card-h">
        Anything missing?
      </h2>
      <Word>Missing</Word>
      <p className="sk-card__eyebrow">{toLookAt(check.toAsk)}</p>
      <CheckRows rows={rows} today={today} label="Kinds to look at" />
      <Link to={ACCOUNTS_CHECK_PATH} className="auth__link">
        See every kind
      </Link>
    </Card>
  );
}

function CheckRows({ rows, today, label }: { rows: KindRow[]; today: string; label: string }) {
  const { db } = useDb();
  const [adding, setAdding] = useState<KindInfo | null>(null);
  const [draft, setDraft] = useState<WorthDraft | null>(null);
  const answer = (row: KindRow, value: "none" | "later" | "added" | null) =>
    void saveAnswer(db, row.info.id, value, today).catch(ignoreClosed);
  return (
    <>
      <ul className="acheck__list" aria-label={label}>
        {rows.map((row) => (
          <KindLine
            key={row.info.id}
            row={row}
            onAdd={() => setAdding(row.info)}
            onNone={() => answer(row, "none")}
            onLater={() => answer(row, "later")}
            onChange={() => answer(row, null)}
          />
        ))}
      </ul>
      <AddWaysSheet
        kind={adding}
        onClose={() => setAdding(null)}
        onTypeWorth={(d) => {
          setAdding(null);
          setDraft(d);
        }}
      />
      <WorthItemSheet
        editing={draft}
        onChange={setDraft}
        onSaved={(saved) => {
          // The person may pick another kind in the sheet: the group says which one it was.
          const kind = GROUP_KIND[saved.group];
          if (kind) void saveAnswer(db, kind, "added", today).catch(ignoreClosed);
        }}
      />
    </>
  );
}

const STATUS_LINE: Record<KindRow["status"], string> = {
  added: "Added ✓",
  none: "You said you don't have one.",
  later: "Not now. We'll ask next check-in.",
  ask: "Not added yet.",
};

function KindLine({
  row,
  onAdd,
  onNone,
  onLater,
  onChange,
}: {
  row: KindRow;
  onAdd: () => void;
  onNone: () => void;
  onLater: () => void;
  onChange: () => void;
}) {
  const id = useId();
  const nameId = `${id}-name`;
  const { status, info } = row;
  return (
    <li className="acheck__row">
      <span className="acheck__name" id={nameId}>
        {info.label}
      </span>
      <span className={`acheck__status acheck__status--${status}`}>{STATUS_LINE[status]}</span>
      {status === "added" ? null : status === "none" ? (
        <span className="acheck__quiet">
          <button type="button" className="auth__link" onClick={onChange} aria-describedby={nameId}>
            Change an answer
          </button>
        </span>
      ) : (
        <>
          {/* One small button and quiet links, so eight kinds stay short (Dec 9 phone check). */}
          <span className="acheck__add">
            <Button size="sm" onClick={onAdd} aria-describedby={nameId}>
              Add it
            </Button>
          </span>
          <span className="acheck__quiet">
            <button type="button" className="auth__link" onClick={onNone} aria-describedby={nameId}>
              I don't have one
            </button>
            {status === "ask" ? (
              <>
                {" · "}
                <button
                  type="button"
                  className="auth__link"
                  onClick={onLater}
                  aria-describedby={nameId}
                >
                  Not now
                </button>
              </>
            ) : null}
          </span>
        </>
      )}
    </li>
  );
}

/** Add it: the ways that apply to this kind. */
function AddWaysSheet({
  kind,
  onClose,
  onTypeWorth,
}: {
  kind: KindInfo | null;
  onClose: () => void;
  onTypeWorth: (draft: WorthDraft) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { entitlements, known } = useEntitlements();
  const noLinking = known && entitlements.bank_links_max === 0;
  const typeIn = kind?.typeIn;
  function typeBalance() {
    if (!typeIn) return;
    if (typeIn.to === "worth") return onTypeWorth(newDraft(typeIn.kind, typeIn.group));
    onClose();
    navigate(`/me/accounts?add=${typeIn.type}`, { state: { back: location.pathname } });
  }
  return (
    <Sheet open={kind !== null} onClose={onClose} title={kind?.label ?? "Add it"}>
      <div className="acheck__ways">
        <p className="auth__hint">Pick a way.</p>
        {kind?.linkable ? (
          noLinking ? (
            <Link
              to="/me/plan"
              className={buttonClass({ variant: "secondary", block: true })}
              onClick={onClose}
            >
              Link a bank · Not on your plan
            </Link>
          ) : (
            <Link
              to="/me/linking"
              className={buttonClass({ variant: "secondary", block: true })}
              onClick={onClose}
            >
              Link a bank
            </Link>
          )
        ) : null}
        {kind?.statement ? (
          <Link
            to="/import"
            className={buttonClass({ variant: "secondary", block: true })}
            onClick={onClose}
          >
            Add a statement
          </Link>
        ) : null}
        <Button variant="secondary" block onClick={typeBalance}>
          Type its balance
        </Button>
      </div>
    </Sheet>
  );
}
