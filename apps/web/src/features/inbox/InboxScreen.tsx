import "./inbox.css";

import { Button, Card } from "@stackd/ui";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { setCounted } from "../entries/entryActions.ts";
import { useLookups } from "../entries/useEntries.ts";
import { RefundsCard } from "../refunds/RefundsCard.tsx";
import { FLAG_TEXT, type InboxItem, markReviewed } from "./inbox.ts";
import { useInbox } from "./useInbox.ts";

export const INBOX_PATH = "/inbox";

/** The inbox's one word and line, shared by the screen and Home. */
export function inboxSummary(items: InboxItem[]): { word: string; line: string } {
  const toCheck = items.filter((i) => i.flags.length > 0).length;
  if (!items.length) return { word: "Clear", line: "Nothing new to look at." };
  return {
    word: toCheck ? "Review" : "New",
    line: toCheck
      ? `${items.length} new · ${toCheck} to check`
      : `${items.length} new · all look normal`,
  };
}

function InboxRow({ item }: { item: InboxItem }) {
  const { db } = useDb();
  const navigate = useNavigate();
  const lookups = useLookups();
  const e = item.entry;
  const category = e.category_id ? lookups?.categories.get(e.category_id)?.name : null;
  const done = () => markReviewed(db, [e.id]);
  return (
    <section className="inbox-row" aria-label={e.merchant}>
      <div className="inbox-row__top">
        <span className="inbox-row__name">{e.merchant}</span>
        <span
          className={`inbox-row__amount${e.direction === "in" ? " inbox-row__amount--in" : ""}`}
        >
          {formatCents(e.amount_cents, e.direction)}
        </span>
      </div>
      <p className="inbox-row__meta">
        {formatDay(e.date)}
        {category ? ` · ${category}` : ""}
      </p>
      {item.flags.length ? (
        <p className="inbox-row__flags">
          {item.flags.map((f) => (
            <span key={f} className="inbox-flag">
              {FLAG_TEXT[f]}
            </span>
          ))}
        </p>
      ) : null}
      <div className="inbox-row__acts">
        <Button size="sm" onClick={() => void done()}>
          Looks right
        </Button>
        {item.flags.includes("duplicate") ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              await setCounted(db, e.id, false);
              await done();
            }}
          >
            Don't count it
          </Button>
        ) : null}
        {item.flags.includes("no_category") ? (
          <Button size="sm" variant="secondary" onClick={() => navigate("/review")}>
            Sort it
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" onClick={() => navigate(`/entries/${e.id}`)}>
          Open
        </Button>
      </div>
    </section>
  );
}

/**
 * New entries (`/inbox`): what a statement or the bank brought in since the last look. Rows worth
 * a look come first with why; the rest can all be ticked at once.
 */
export function InboxScreen() {
  const { db } = useDb();
  const items = useInbox();
  const flagged = (items ?? []).filter((i) => i.flags.length > 0);
  const plain = (items ?? []).filter((i) => i.flags.length === 0);
  const summary = items ? inboxSummary(items) : null;
  return (
    <>
      <ScreenHeader title="New entries" back="/" actions={null} />
      <RefundsCard today={todayIso()} />
      {summary ? (
        <Card as="section" aria-label="New entries summary">
          <Word>{summary.word}</Word>
          <p className="inbox-line">{summary.line}</p>
          {items && items.length > 0 ? (
            <Button
              block
              variant="secondary"
              onClick={() =>
                void markReviewed(
                  db,
                  items.map((i) => i.entry.id),
                )
              }
            >
              All look right
            </Button>
          ) : null}
        </Card>
      ) : (
        <p className="sr-only" role="status">
          Loading
        </p>
      )}
      {flagged.length ? (
        <Card as="section" aria-label="Worth a look">
          <h2 className="sk-card__title">Worth a look</h2>
          {flagged.map((i) => (
            <InboxRow key={i.entry.id} item={i} />
          ))}
        </Card>
      ) : null}
      {plain.length ? (
        <Card as="section" aria-label="The rest">
          <h2 className="sk-card__title">The rest</h2>
          {plain.map((i) => (
            <InboxRow key={i.entry.id} item={i} />
          ))}
        </Card>
      ) : null}
      <p className="auth__fineprint">
        Only rows from statements and your bank. Checked on this device.
      </p>
    </>
  );
}
