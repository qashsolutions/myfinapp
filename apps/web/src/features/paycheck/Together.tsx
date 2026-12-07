import { Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents, formatDate, formatDay } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import {
  PARTNER_NAME,
  PARTNER_PAYCHECK,
  type PaycheckBlob,
  SHARE_PAYCHECK,
  type SharedPaycheck,
  toSharedPaychecks,
} from "../household/householdSync.ts";
import { type Named, partnerName } from "../household/names.ts";
import { keyed } from "./paycheckLines.ts";
import type { Paycheck } from "./usePaycheck.ts";

export interface PartnerPaycheck {
  paycheck: PaycheckBlob;
  name: Named | null;
}

/**
 * The partner's paychecks (Paycheck Together, owner December 7, 2026): shown only while both
 * share, like month totals. Read from this device; the household sync brought it here encrypted.
 */
export function usePartnerPaycheck(): PartnerPaycheck | null | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => {
    const [mine, theirs, name] = await Promise.all([
      db.settings.get(SHARE_PAYCHECK),
      db.settings.get(PARTNER_PAYCHECK),
      db.settings.get(PARTNER_NAME),
    ]);
    const paycheck = theirs?.value as PaycheckBlob | undefined;
    if (!mine?.value || !paycheck?.shared || paycheck.paychecks.length === 0) return null;
    return { paycheck, name: (name?.value as Named | undefined) ?? null };
  }, [db]);
}

interface Row {
  key: string;
  who: string;
  job: SharedPaycheck;
}

/** Both people's paychecks side by side, and every recent one in date order. No totals. */
export function TogetherCards({ mine, partner }: { mine: Paycheck[]; partner: PartnerPaycheck }) {
  const them = partnerName(partner.name, true);
  const rows: Row[] = [
    ...toSharedPaychecks(mine).map((job, n) => ({ key: `me-${n}`, who: "You", job })),
    ...partner.paycheck.paychecks.map((job, n) => ({ key: `them-${n}`, who: them, job })),
  ];
  const recent = keyed(
    rows
      .flatMap((r) => r.job.recent.map((p) => ({ who: r.who, ...p })))
      .sort((a, b) => compareText(b.date, a.date))
      .slice(0, 12),
  );
  return (
    <>
      <Card as="div" role="group" aria-label="Paychecks together">
        <Word>Together</Word>
        <p className="sk-card__hero sk-card__hero--empty">You and {partnerName(partner.name)}</p>
        <ul className="pc-list">
          {rows.map((r) => (
            <li key={r.key}>
              <span>
                <strong>{r.who}</strong>
                <br />
                <span className="pc-line">
                  {r.job.employer ? `${r.job.employer} · ` : ""}
                  {r.job.next_payday ? `Next ${formatDay(r.job.next_payday)}` : r.job.how}
                </span>
              </span>
              <strong>{r.job.last_cents !== null ? formatCents(r.job.last_cents) : "—"}</strong>
            </li>
          ))}
        </ul>
      </Card>
      {recent.length > 0 ? (
        <Card as="div" role="group" aria-label="Every paycheck, both of you">
          <p className="sk-card__eyebrow">Every paycheck, both of you</p>
          <ul className="pc-list">
            {recent.map(({ row: p, key }) => (
              <li key={key}>
                <span>
                  {formatDate(p.date)} · {p.who}
                </span>
                <strong>{formatCents(p.amount_cents)}</strong>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
