import "./entries.css";

import { Button, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { byLabel } from "../../lib/order.ts";
import { loadCategorizer } from "../imports/importFlow.ts";
import { parseItems } from "../receipts/ocr/items.ts";
import { itemShares, splitByCategory } from "./itemSplit.ts";
import { ENTRIES_PATH } from "./paths.ts";

interface Row {
  key: string;
  name: string;
  price: string;
  category: string;
}

let counter = 0;
const blank = (category: string): Row => ({ key: `r${++counter}`, name: "", price: "", category });

/**
 * Split a charge by its items (`/entries/:id/items`, December 5, 2026): the items read from the
 * receipt's photo (on the device, when the person read its text), each with a category the
 * person's rules and the keyword table suggest. Tax and the rest spread over the items exactly;
 * the charge keeps its own category's share and the others become parts.
 */
export function ItemsScreen() {
  const { id } = useParams();
  const { db } = useDb();
  const navigate = useNavigate();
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
  const [rows, setRows] = useState<Row[] | null>(null);
  const [found, setFound] = useState(0);
  const [fromOrder, setFromOrder] = useState(false);
  const [itemsCents, setItemsCents] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Paste an order (December 5, 2026; Monarch syncs Amazon orders, ours reads pasted text on the
  // device): an order email's items, read the same way as a receipt's.
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");

  // The receipt's text, read once: its items with suggested categories, else one empty row.
  useEffect(() => {
    if (!entry || rows) return;
    let alive = true;
    void (async () => {
      // A store order matched to this charge (December 7, 2026) gives the items and their
      // prices; else the receipt's text, read on the device.
      const order = (await db.retail_orders.where("entry_id").equals(entry.id).toArray())[0];
      const receipt = entry.receipt_id ? await db.receipts.get(entry.receipt_id) : undefined;
      const items = order
        ? order.items.map((i) => ({
            name: i.name,
            price: i.cents === null ? "" : (i.cents / 100).toFixed(2),
          }))
        : parseItems(receipt?.ocr_text);
      const fallback = entry.category_id ?? "";
      const categorize = await loadCategorizer(db);
      const out: Row[] = [];
      for (const item of items) {
        const guess = await categorize(item.name, "out");
        out.push({ ...blank(guess.category_id ?? fallback), name: item.name, price: item.price });
      }
      if (!alive) return;
      setFound(items.length);
      setFromOrder(!!order && items.length > 0);
      setRows(out.length ? out : [blank(fallback), blank(fallback)]);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, entry, rows]);

  // What the typed prices add up to, through the engine.
  const priceKey = (rows ?? []).map((r) => r.price).join("|");
  useEffect(() => {
    let alive = true;
    void (async () => {
      let sum = 0;
      for (const p of priceKey.split("|")) {
        if (!p.trim()) continue;
        try {
          sum += await parseAmount(p);
        } catch {
          /* counted once it parses */
        }
      }
      if (alive) setItemsCents(sum);
    })();
    return () => {
      alive = false;
    };
  }, [priceKey]);

  if (entry === undefined || !categories) return null;
  if (!entry || entry.direction !== "out" || entry.is_transfer || entry.split_parent_id)
    return (
      <>
        <ScreenHeader title="Split by items" actions={null} />
        <Card>
          <p>Only a whole charge splits by items.</p>
        </Card>
      </>
    );

  const set = (key: string, patch: Partial<Row>) => {
    setRows((rs) => (rs ?? []).map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setError(null);
  };
  const rest = itemsCents === null ? null : entry.amount_cents - itemsCents;
  const used = new Set((rows ?? []).filter((r) => r.price.trim()).map((r) => r.category));

  async function readPasted() {
    const items = parseItems(pasted);
    if (!items.length) {
      setError("No items found there. Type them below.");
      return;
    }
    const categorize = await loadCategorizer(db);
    const fallback = entry?.category_id ?? "";
    const out: Row[] = [];
    for (const item of items) {
      const guess = await categorize(item.name, "out");
      out.push({ ...blank(guess.category_id ?? fallback), name: item.name, price: item.price });
    }
    setRows(out);
    setFound(out.length);
    setPasting(false);
    setPasted("");
    setError(null);
  }

  async function save() {
    if (!entry || !rows) return;
    const priced: Array<{ cents: number; category: string }> = [];
    for (const r of rows) {
      if (!r.price.trim()) continue;
      let cents = 0;
      try {
        cents = await parseAmount(r.price);
      } catch {
        setError(`Check the price of ${r.name || "an item"}.`);
        return;
      }
      if (!r.category) {
        setError(`Pick a category for ${r.name || "each item"}.`);
        return;
      }
      priced.push({ cents, category: r.category });
    }
    const result = await itemShares(priced, entry.amount_cents, entry.category_id ?? "");
    if ("error" in result) {
      setError(
        result.error === "none"
          ? "Type at least one item's price."
          : "The items cost more than the charge.",
      );
      return;
    }
    await splitByCategory(db, entry, result.shares);
    navigate(ENTRIES_PATH, { replace: true });
  }

  return (
    <>
      <ScreenHeader title="Split by items" back={`/entries/${entry.id}`} actions={null} />
      <Card as="section" aria-label="What was bought">
        <Word>{found ? "Found" : "Items"}</Word>
        <p className="items-line">
          {found
            ? fromOrder
              ? `${found} items from your Amazon order. Check each one.`
              : `${found} items read from the receipt. Check each one.`
            : "Type what you bought and its price."}
        </p>
        <p className="items-total">
          {entry.merchant} · {formatCents(entry.amount_cents)}
        </p>
        {pasting ? (
          <div className="items-paste">
            <label className="auth__field" htmlFor={`${ids}-paste`}>
              <span className="auth__label">The order or receipt text</span>
              <textarea
                id={`${ids}-paste`}
                className="auth__input items-paste__box"
                rows={6}
                placeholder="Paste the order email here"
                value={pasted}
                onChange={(e) => {
                  setPasted(e.target.value);
                  setError(null);
                }}
              />
            </label>
            <Button size="sm" onClick={() => void readPasted()}>
              Read the items
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setPasting(true)}>
            Paste an order
          </Button>
        )}
        {(rows ?? []).map((r, i) => (
          <fieldset className="items-row" key={r.key}>
            <legend className="sr-only">Item {i + 1}</legend>
            <input
              className="auth__input"
              aria-label={`Item ${i + 1} name`}
              placeholder="What"
              value={r.name}
              onChange={(e) => set(r.key, { name: e.target.value })}
            />
            <input
              className="auth__input items-row__price"
              aria-label={`Item ${i + 1} price`}
              inputMode="decimal"
              placeholder="0.00"
              value={r.price}
              onChange={(e) => set(r.key, { price: e.target.value })}
            />
            <select
              className="auth__input"
              aria-label={`Item ${i + 1} category`}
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
            <button
              type="button"
              className="auth__link"
              aria-label={`Remove item ${i + 1}`}
              onClick={() => setRows((rs) => (rs ?? []).filter((x) => x.key !== r.key))}
            >
              Remove
            </button>
          </fieldset>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setRows((rs) => [...(rs ?? []), blank(entry.category_id ?? "")])}
        >
          Add an item
        </Button>
        <p
          className={`items-rest${rest !== null && rest < 0 ? " items-rest--over" : ""}`}
          role="status"
        >
          {itemsCents === null || rest === null
            ? ""
            : rest < 0
              ? `Items are ${formatCents(-rest)} more than the charge`
              : `Items ${formatCents(itemsCents)} · tax and the rest ${formatCents(rest)}, spread over them`}
        </p>
        {error ? (
          <p className="auth__error" role="alert" id={`${ids}-error`}>
            {error}
          </p>
        ) : null}
        <Button block onClick={() => void save()}>
          {used.size > 1 ? `Split into ${used.size} categories` : "Save"}
        </Button>
      </Card>
      <p className="auth__fineprint">Read from your photo on this device. Nothing is sent.</p>
    </>
  );
}
