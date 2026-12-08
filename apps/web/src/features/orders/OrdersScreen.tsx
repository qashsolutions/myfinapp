import "../auth/auth.css";
import "../settings/settings.css";

import { Button, Card, List, ListRow } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { recordDeletion } from "../../data/backup/snapshot.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents, formatDay } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { OrderCards } from "./OrderCards.tsx";
import { OrdersSummary } from "./OrdersSummary.tsx";
import { useOrderInsights } from "./useOrderInsights.ts";

/**
 * Store orders (`/me/orders`, December 7, 2026): what the Qash Orders browser extension read from
 * Amazon on this computer, newest first, each with the charge it paid for once one is found.
 * Kept on this device; the extension sends nothing anywhere.
 */
export function OrdersScreen() {
  const { db } = useDb();
  const navigate = useNavigate();
  const orders = useLiveQuery(
    async () =>
      (await db.retail_orders.toArray()).sort(
        (a, b) => compareText(b.ordered_on, a.ordered_on) || compareText(a.id, b.id),
      ),
    [db],
  );
  const insights = useOrderInsights();
  const [confirming, setConfirming] = useState(false);
  if (!orders) return null;
  const matched = orders.filter((o) => o.entry_id).length;
  return (
    <>
      <ScreenHeader title="Store orders" actions={null} back="/me/data" />
      {orders.length === 0 ? (
        <Card as="div" role="group" aria-label="How it works">
          <Word>None</Word>
          <p>Add Qash Orders to this browser. Then open Your Orders on Amazon.</p>
          <p>Each order lands here. Its items split its charge.</p>
          <p className="auth__hint">The extension reads orders on this computer only.</p>
        </Card>
      ) : (
        <>
          {insights?.months ? <OrdersSummary m={insights.months} /> : null}
          <Card as="div" role="group" aria-label="Your store orders">
            <Word>{matched === orders.length ? "Found" : "Orders"}</Word>
            <p>
              {orders.length} {orders.length === 1 ? "order" : "orders"}, {matched} matched to a
              charge.
            </p>
          </Card>
          {insights ? <OrderCards insights={insights} /> : null}
          <List card aria-label="Orders">
            {orders.map((o) => (
              <ListRow
                key={o.id}
                label={`Amazon · ${formatDay(o.ordered_on)}`}
                sublabel={`${o.items.length} ${o.items.length === 1 ? "item" : "items"} · ${
                  o.entry_id ? "matched" : "no charge yet"
                }`}
                value={formatCents(o.total_cents)}
                onClick={o.entry_id ? () => navigate(`/entries/${o.entry_id}`) : undefined}
              />
            ))}
          </List>
          {confirming ? (
            <Card as="div" role="group" aria-label="Remove all orders?">
              <p>
                Remove {orders.length} {orders.length === 1 ? "order" : "orders"} from this device?
                Charges stay.
              </p>
              <Button block onClick={() => setConfirming(false)}>
                Keep them
              </Button>
              <Button
                block
                variant="ghost"
                onClick={async () => {
                  const ids = orders.map((o) => o.id);
                  await db.retail_orders.bulkDelete(ids);
                  await recordDeletion(db, "retail_orders", ids);
                  setConfirming(false);
                }}
              >
                Remove
              </Button>
            </Card>
          ) : (
            <Button block variant="ghost" onClick={() => setConfirming(true)}>
              Remove all orders
            </Button>
          )}
        </>
      )}
    </>
  );
}
