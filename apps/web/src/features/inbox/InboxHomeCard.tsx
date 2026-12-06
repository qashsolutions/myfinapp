import "./inbox.css";

import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { inboxSummary } from "./InboxScreen.tsx";
import { useInbox } from "./useInbox.ts";

/** Home's New entries card (HOME_CARDS "inbox"): hidden when there's nothing new. */
export function InboxHomeCard() {
  const items = useInbox();
  if (!items?.length) return null;
  const s = inboxSummary(items);
  return (
    <Link to="/inbox" className="card-link" aria-label="Open New entries">
      <Card as="section" aria-labelledby="home-inbox">
        <h2 className="sk-card__title" id="home-inbox">
          New entries
        </h2>
        <Word>{s.word}</Word>
        <p className="sk-card__eyebrow">{s.line}</p>
      </Card>
    </Link>
  );
}
