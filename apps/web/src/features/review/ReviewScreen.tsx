import "../entries/entries.css";
import "../auth/auth.css";
import "./review.css";

import { Button, Card, Illustration, ProgressBar, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { Entry } from "../../data/db.ts";
import { cleanDescription } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { CategoryIcon } from "../categories/CategoryIcon.tsx";
import { CategorySheet } from "../categories/CategorySheet.tsx";
import { sameName } from "../categories/categories.ts";
import { CATEGORY_HINT, findCategories } from "../categories/hints.ts";
import { markTransfers } from "../entries/transfers.ts";
import { showUndo } from "../entries/undoToast.ts";
import { accountLabel, useLookups } from "../entries/useEntries.ts";
import {
  alikeIds,
  byMerchantSize,
  lastPick,
  markAll,
  ruleText,
  sortEntry,
  toReview,
  unsort,
} from "./review.ts";

/**
 * Sort what isn't sorted (owner sign-off October 19, 2026, item 9; built October 20, 2026): one
 * entry at a time, newest first. Pick a category (nothing is pre-picked: no AI in the code,
 * owner decision October 28, 2026), and optionally sort every entry like it and remember it as
 * a rule for future imports. Also: it's a transfer, don't count it, or skip for now.
 */
export function ReviewScreen() {
  const { db } = useDb();
  const lookups = useLookups();
  const queue = useLiveQuery(() => toReview(db), [db]);
  const categories = useLiveQuery(() => db.categories.orderBy("[kind+sort]").toArray(), [db]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [sortedCount, setSortedCount] = useState(0);
  const [startCount, setStartCount] = useState<number | null>(null);
  const [alike, setAlike] = useState(0);
  const [remember, setRemember] = useState(true);
  const [adding, setAdding] = useState(false);
  // Find a category (December 1, 2026): the tiles narrow as the person types.
  const [query, setQuery] = useState("");

  // The merchant with the most rows first: one answer sorts the most (November 30, 2026).
  const waiting = byMerchantSize((queue ?? []).filter((e) => !skipped.includes(e.id)));
  const current: Entry | undefined = waiting[0];
  useEffect(() => {
    if (queue && startCount === null) setStartCount(queue.length);
  }, [queue, startCount]);

  // For the entry on screen: how many others look the same.
  // biome-ignore lint/correctness/useExhaustiveDependencies: recompute only when the entry changes
  useEffect(() => {
    setAlike(0);
    if (!current) return;
    let alive = true;
    void (async () => {
      const text = ruleText(current);
      const mine = await cleanDescription(text);
      let same = 0;
      for (const e of queue ?? []) {
        if (e.id === current.id || e.direction !== current.direction) continue;
        if ((await cleanDescription(ruleText(e))).includes(mine)) same += 1;
      }
      if (!alive) return;
      setAlike(same);
      setRemember(same > 0);
    })();
    return () => {
      alive = false;
    };
  }, [current?.id]);

  // What the person picked for this merchant before, highlighted (never chosen for them).
  const before = useLiveQuery(
    () => (current ? lastPick(db, current) : Promise.resolve(null)),
    [db, current?.id],
  );
  const kind = current?.direction === "in" ? "income" : "expense";
  const choices = useMemo(
    () => (categories ?? []).filter((c) => c.kind === kind && !c.hidden),
    [categories, kind],
  );
  // What was picked before for this merchant leads; then the search narrows the rest.
  const shown = findCategories(
    [...choices].sort((a, b) => (a.id === before ? -1 : b.id === before ? 1 : 0)),
    query,
  );
  // What was typed names a category already there (case or a plural aside): offer no look-alike.
  const typed = query.trim();
  const makeName =
    typed && !(categories ?? []).some((c) => c.kind === kind && sameName(c.name, typed))
      ? typed
      : "";
  // A new entry starts with an empty search.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear on each new entry only
  useEffect(() => {
    setQuery("");
  }, [current?.id]);

  async function choose(categoryId: string) {
    if (!current) return;
    const done = await sortEntry(db, current, categoryId, remember);
    setSortedCount((c) => c + done.ids.length);
    const name = categories?.find((c) => c.id === categoryId)?.name ?? "that category";
    showUndo(
      done.ids.length > 1 ? `${done.ids.length} sorted into ${name}` : `Sorted into ${name}`,
      () => void unsort(db, done),
    );
  }

  async function asTransfer() {
    if (!current) return;
    // Both sides: the other side of each is marked and paired too (October 27, 2026).
    const ids = [current.id, ...(remember && alike > 0 ? await alikeIds(db, current) : [])];
    const done = await markTransfers(db, ids);
    // Count what was marked: each entry's other side too, and none already a transfer.
    const marked = done.ids.length;
    setSortedCount((c) => c + marked);
    showUndo(
      marked > 1 ? `${marked} marked as transfers` : "Marked as a transfer",
      () => void done.undo(),
    );
  }

  async function dontCount() {
    if (!current) return;
    const ids = await markAll(db, current, { not_counted: true }, remember && alike > 0);
    setSortedCount((c) => c + ids.length);
    showUndo(
      ids.length > 1 ? `${ids.length} not counted in spending` : "Not counted in spending",
      () => void db.entries.where("id").anyOf(ids).modify({ not_counted: false }),
    );
  }

  const total = startCount ?? 0;
  const left = waiting.length;
  return (
    <>
      <ScreenHeader title="Sort your spending" back="/insights" actions={null} />
      {queue === undefined ? null : !current ? (
        <Card>
          <Illustration name="sprout" tone="a2" />
          <Word>{skipped.length > 0 ? "Done" : "Sorted"}</Word>
          <p className="review__done">
            {skipped.length > 0
              ? `${skipped.length} skipped. They'll wait here.`
              : "Every entry has a category."}
          </p>
          <p>
            <Link to="/money">See where it went</Link>
          </p>
        </Card>
      ) : (
        <>
          <ProgressBar
            fraction={total ? (total - left) / total : 0}
            label="Sorted"
            valueText={`${left} left`}
          />
          <p className="review__left" aria-live="polite">
            {left} left{sortedCount ? ` · ${sortedCount} sorted` : ""}
          </p>
          <p className="review__how">Words in a name sort most rows. Your picks here are kept.</p>
          <Card as="section" aria-label="To sort" className="review__card">
            <p className="review__merchant">{current.merchant}</p>
            <p
              className={`review__amount${current.direction === "in" ? " review__amount--in" : ""}`}
            >
              {formatCents(current.amount_cents, current.direction)}
            </p>
            <p className="review__meta">
              {formatDay(current.date)} · {accountLabel(lookups?.accounts.get(current.account_id))}
              {current.raw_description && current.raw_description !== current.merchant
                ? ` · “${current.raw_description}”`
                : ""}
            </p>
            <fieldset className="review__pick" style={{ border: 0, margin: 0, padding: 0 }}>
              <legend className="review__ask">Which category?</legend>
              <input
                type="search"
                className="sk-input review__search"
                placeholder="Find a category, like gas or lunch"
                aria-label="Find a category"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const top = shown[0];
                  if (top) void choose(top.id);
                  else if (makeName) setAdding(true);
                }}
              />
              <div className="review__grid">
                {shown.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className={`review__tile${before === c.id ? " review__tile--before" : ""}`}
                    aria-label={before === c.id ? `${c.name}, picked before` : c.name}
                    onClick={() => void choose(c.id)}
                  >
                    <span className="review__tile-icon">
                      <CategoryIcon id={c.id} />
                    </span>
                    <span className="review__tile-text">
                      <span className="review__tile-name">{c.name}</span>
                      <span className="review__hint">
                        {before === c.id ? "picked before" : (CATEGORY_HINT[c.id] ?? "")}
                      </span>
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  className="review__tile review__tile--new"
                  aria-label={makeName ? `Create “${makeName}”` : "New category"}
                  onClick={() => setAdding(true)}
                >
                  <span className="review__tile-icon" aria-hidden="true">
                    +
                  </span>
                  <span className="review__tile-name">
                    {makeName ? `Create “${makeName}”` : "New category"}
                  </span>
                </button>
              </div>
              {query.trim() && shown.length === 0 ? (
                <p className="review__hint">No match. Make it your own category.</p>
              ) : null}
            </fieldset>
            <Toggle
              label={
                alike > 0
                  ? `Do the same for all ${alike + 1} like this`
                  : "Always put this one there"
              }
              description={
                alike > 0
                  ? "This also becomes a rule. Future imports get sorted too."
                  : "Becomes one of your category rules. Future imports use it."
              }
              checked={remember}
              onChange={setRemember}
            />
          </Card>
          <div className="review__more">
            <Button variant="secondary" onClick={() => void asTransfer()}>
              It's a transfer
            </Button>
            <Button variant="secondary" onClick={() => void dontCount()}>
              Don't count
            </Button>
            <Button variant="ghost" onClick={() => setSkipped((s) => [...s, current.id])}>
              Skip for now
            </Button>
          </div>
          <CategorySheet
            startName={makeName || undefined}
            open={adding}
            onClose={() => setAdding(false)}
            kind={kind}
            all={categories ?? []}
            onCreated={(c) => void choose(c.id)}
          />
        </>
      )}
    </>
  );
}
