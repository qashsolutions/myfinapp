import { Button, ProgressBar, Sheet, Toggle } from "@stackd/ui";
import { type PointerEvent, useRef, useState } from "react";
import { wordTone } from "../../app/layout/Word.tsx";
import { covers, useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import type { BudgetLine, Category } from "../../data/db.ts";
import { type MonthTotals, parseAmount } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { amountsHidden, HIDDEN } from "../../lib/hideAmounts.ts";
import { DESKTOP_QUERY, useMediaQuery } from "../../lib/useMediaQuery.ts";
import { ChoiceChips } from "../goals/CustomValueSheet.tsx";
import { PaceBar } from "./PaceBar.tsx";
import type { PaceWord } from "./pace.ts";
import { setRollover } from "./rollover.ts";
import {
  type BudgetTableSettings,
  COLUMNS,
  type ColumnId,
  GROUPS,
  type GroupId,
  moveWithin,
  PHONE_COLUMNS_MAX,
  safeSum,
} from "./tableSettings.ts";

type Filter = "all" | "over" | "left" | "unplanned";
const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["over", "Over"],
  ["left", "Money left"],
  ["unplanned", "Not planned"],
];
type Sort = { col: ColumnId; dir: "desc" | "asc" } | null;

interface Row {
  line: BudgetLine;
  name: string;
  group: GroupId;
  spent: number;
  carry: number;
  /** Plan + what it carried in; null past what can be counted exactly. */
  available: number | null;
  left: number | null;
  unplanned: boolean;
  last: number | null;
}

const COLUMN_NAME = new Map(COLUMNS);

/**
 * Zero-based lines as a table (owner, December 8, 2026): grouped by bucket and folded per
 * group, in the person's own order (drag, or Move up / Move down), sorted by a column for a look,
 * with the columns they pick and a filter. Everything each line did before stays: the planned
 * box, the Close / Over word, the bar with its alert mark, Cover it, carried money and its switch.
 */
export function BudgetTable({
  lines,
  categories,
  spentFor,
  table,
  lastMonth,
  pace,
  levelBps,
  alerting,
  carried,
  rollStarts,
  month,
  onMove,
  onCover,
}: {
  lines: BudgetLine[];
  categories: Map<string, Category>;
  spentFor: Map<string, number>;
  table: {
    settings: BudgetTableSettings;
    /** False while the saved table is read, so the default order never flashes. */
    ready: boolean;
    save: (next: BudgetTableSettings) => void;
    latest: () => BudgetTableSettings;
  };
  lastMonth: MonthTotals | null;
  pace: Map<string, PaceWord> | null;
  levelBps: number;
  alerting: (lineId: string) => boolean;
  carried?: ReadonlyMap<string, number>;
  rollStarts: Record<string, string>;
  month: string;
  onMove: (line: BudgetLine) => void;
  onCover: (line: BudgetLine, cents: number) => void;
}) {
  const { db } = useDb();
  const wide = useMediaQuery(DESKTOP_QUERY);
  const coverage = useCoverageStart();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<Sort>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [picking, setPicking] = useState(false);
  const [columnProblem, setColumnProblem] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const body = useRef<HTMLTableElement>(null);
  const { settings } = table;

  // Last month counts only when the data covers it whole (invariant 51).
  const lastCovered = lastMonth !== null && covers(coverage, lastMonth.start);
  const lastSpent = new Map(
    (lastCovered ? (lastMonth?.by_category ?? []) : []).map(
      (c) => [c.category_id, c.out_cents] as const,
    ),
  );
  const columns = wide ? settings.columns : settings.columns.slice(0, PHONE_COLUMNS_MAX);

  const byId = new Map(lines.map((l) => [l.category_id, l]));
  const rows: Row[] = settings.order.flatMap((id) => {
    const line = byId.get(id);
    if (!line) return [];
    const spent = spentFor.get(line.category_id) ?? 0;
    const carry = carried?.get(line.category_id) ?? 0;
    const available = safeSum([line.planned_cents, carry]);
    const left = available === null ? null : safeSum([available, -spent]);
    const bucket = categories.get(line.category_id)?.bucket;
    return [
      {
        line,
        name: categories.get(line.category_id)?.name ?? "Unknown",
        group: bucket === "need" || bucket === "want" || bucket === "save" ? bucket : "other",
        spent,
        carry,
        available,
        left,
        // Nothing planned isn't "over": it's a line still waiting for its job.
        unplanned: available === 0,
        last: lastCovered ? (lastSpent.get(line.category_id) ?? 0) : null,
      },
    ];
  });
  const active = rows.filter((r) => r.line.planned_cents > 0 || r.spent > 0 || r.carry > 0);
  const quiet = rows.filter((r) => !active.includes(r));

  const keep = (r: Row) =>
    filter === "all"
      ? true
      : filter === "over"
        ? !r.unplanned && r.left !== null && r.left < 0
        : filter === "left"
          ? r.left !== null && r.left > 0
          : r.line.planned_cents === 0 && r.carry === 0 && r.spent > 0;

  const cellValue = (r: Row, col: ColumnId): number | null =>
    col === "planned"
      ? r.line.planned_cents
      : col === "spent"
        ? r.spent
        : col === "left"
          ? r.unplanned
            ? null
            : r.left
          : r.last;
  function sorted(list: Row[]): Row[] {
    if (!sort) return list;
    const sign = sort.dir === "desc" ? -1 : 1;
    // A stable sort: equal values keep the person's order; a dash goes last.
    return list
      .map((r, i) => [r, i] as const)
      .sort(([a, i], [b, j]) => {
        const x = cellValue(a, sort.col);
        const y = cellValue(b, sort.col);
        if (x === null || y === null) return x === y ? i - j : x === null ? 1 : -1;
        return x === y ? i - j : (x - y) * sign;
      })
      .map(([r]) => r);
  }

  const groups = GROUPS.map(([id, label]) => {
    const all = rows.filter((r) => r.group === id);
    const shown = sorted(active.filter((r) => r.group === id && keep(r)));
    return { id, label, all, shown, hasActive: active.some((r) => r.group === id) };
  }).filter((g) => (filter === "all" ? g.hasActive : g.shown.length > 0));

  function total(group: Row[], col: ColumnId): number | null {
    if (col === "planned") return safeSum(group.map((r) => r.line.planned_cents));
    if (col === "spent") return safeSum(group.map((r) => r.spent));
    if (col === "last") return lastCovered ? safeSum(group.map((r) => r.last ?? 0)) : null;
    // What's left in the group: everything planned (and carried) less everything spent.
    const avail = group.map((r) => r.available);
    if (avail.some((a) => a === null)) return null;
    const a = safeSum(avail as number[]);
    const s = safeSum(group.map((r) => r.spent));
    return a === null || s === null ? null : safeSum([a, -s]);
  }

  async function commit(line: BudgetLine) {
    const text = drafts[line.id];
    if (text === undefined) return;
    try {
      const cents = text.trim() === "" ? 0 : await parseAmount(text);
      if (cents >= 0 && cents !== line.planned_cents)
        await db.budget_lines.update(line.id, { planned_cents: cents });
    } catch {
      /* keep the previous planned amount */
    }
    setDrafts((d) => {
      const next = { ...d };
      delete next[line.id];
      return next;
    });
  }

  function plannedBox(row: Row) {
    const { line } = row;
    const stored = line.planned_cents === 0 ? "" : (line.planned_cents / 100).toFixed(2);
    return (
      <input
        className="btable__input"
        aria-label={`${row.name} planned`}
        inputMode="decimal"
        value={drafts[line.id] ?? (amountsHidden() && stored !== "" ? HIDDEN : stored)}
        placeholder="0.00"
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDrafts((d) => ({ ...d, [line.id]: e.target.value }))}
        onBlur={() => commit(line)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }

  const money = (cents: number | null) => (cents === null ? "—" : formatCents(cents));
  const leftTone = (cents: number | null) =>
    cents === null || cents === 0 ? "" : cents < 0 ? " btable__num--bad" : " btable__num--good";

  // Reordering: within a group, among the rows on screen; the others keep their places.
  const reorderable = sort === null;
  function move(group: Row[], id: string, by: number) {
    const ids = group.map((r) => r.line.category_id);
    const from = ids.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const now = table.latest();
    table.save({ ...now, order: moveWithin(now.order, ids, from, to) });
    setSaid(`${group[from]?.name} moved to ${to + 1} of ${ids.length}`);
  }
  function startDrag(e: PointerEvent<HTMLButtonElement>, id: string) {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(id);
  }
  function dragOver(e: PointerEvent<HTMLButtonElement>, group: Row[], id: string) {
    if (dragging !== id || !body.current) return;
    const ids = group.map((r) => r.line.category_id);
    const trs = [...body.current.querySelectorAll<HTMLElement>("[data-btable-row]")];
    const over = ids.findIndex((other) => {
      const tr = trs.find((t) => t.dataset.btableRow === other);
      if (!tr) return false;
      const box = tr.getBoundingClientRect();
      return e.clientY >= box.top && e.clientY <= box.bottom;
    });
    const from = ids.indexOf(id);
    if (over >= 0 && over !== from) {
      const now = table.latest();
      table.save({ ...now, order: moveWithin(now.order, ids, from, over) });
    }
  }
  function endDrag(group: Row[], id: string) {
    if (dragging !== id) return;
    const ids = table.latest().order.filter((x) => group.some((r) => r.line.category_id === x));
    const name = group.find((r) => r.line.category_id === id)?.name;
    setSaid(`${name} moved to ${ids.indexOf(id) + 1} of ${ids.length}`);
    setDragging(null);
  }

  function toggleGroup(id: GroupId) {
    const now = table.latest();
    const collapsed = now.collapsed.includes(id)
      ? now.collapsed.filter((g) => g !== id)
      : [...now.collapsed, id];
    table.save({ ...now, collapsed });
  }

  function tapHeader(col: ColumnId) {
    setSort((s) =>
      s?.col !== col ? { col, dir: "desc" } : s.dir === "desc" ? { col, dir: "asc" } : null,
    );
  }

  function setColumn(col: ColumnId, on: boolean) {
    const now = table.latest();
    const current = wide ? now.columns : now.columns.slice(0, PHONE_COLUMNS_MAX);
    if (on && !wide && current.length >= PHONE_COLUMNS_MAX) {
      setColumnProblem("A phone fits 3 columns. Turn one off first.");
      return;
    }
    setColumnProblem("");
    const next = on ? [...current, col] : current.filter((c) => c !== col);
    table.save({
      ...now,
      columns: COLUMNS.map(([id]) => id).filter((id) => next.includes(id)),
    });
    if (!on && sort?.col === col) setSort(null);
  }

  function lineRows(row: Row, group: Row[], i: number) {
    const { line, name, spent, available, left, unplanned } = row;
    const over = !unplanned && left !== null && left < 0;
    const word = pace?.get(line.category_id) ?? null;
    const rolling = rollStarts[line.category_id] !== undefined;
    const id = line.category_id;
    const span = columns.length + 1;
    return [
      <tr
        key={line.id}
        data-btable-row={id}
        className={`btable__row${dragging === id ? " btable__row--dragging" : ""}`}
      >
        <th scope="row" className="btable__name">
          <span className="btable__namebox">
            {reorderable ? (
              <button
                type="button"
                className="btable__handle"
                aria-label={`Drag ${name}`}
                onPointerDown={(e) => startDrag(e, id)}
                onPointerMove={(e) => dragOver(e, group, id)}
                onPointerUp={() => endDrag(group, id)}
                onPointerCancel={() => endDrag(group, id)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M8 6h.01M16 6h.01M8 12h.01M16 12h.01M8 18h.01M16 18h.01"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            ) : null}
            <span className="btable__label">
              {word ? (
                <span className={`zb-line__word zb-line__word--${wordTone(word)}`}>{word}</span>
              ) : null}
              <button
                type="button"
                className="zb-line__name btable__link"
                aria-label={`Move money to or from ${name}`}
                onClick={() => onMove(line)}
              >
                {name}
              </button>
            </span>
          </span>
        </th>
        {columns.map((col) => (
          <td
            key={col}
            className={`btable__num${col === "left" && !unplanned ? leftTone(left) : ""}`}
          >
            {col === "planned" ? (
              plannedBox(row)
            ) : col === "spent" ? (
              formatCents(spent)
            ) : col === "left" ? (
              unplanned ? (
                <>
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">Nothing planned</span>
                </>
              ) : (
                <>
                  {money(left)}
                  {left === 0 ? (
                    <span className="btable__tick" aria-hidden="true">
                      {" "}
                      ✓
                    </span>
                  ) : null}
                </>
              )
            ) : (
              money(row.last)
            )}
          </td>
        ))}
      </tr>,
      <tr key={`${line.id}-more`} className="btable__more">
        <td colSpan={span}>
          <div className="btable__detail">
            {available !== null && available > 0 ? (
              categories.get(id)?.bucket === "save" ? (
                <ProgressBar
                  fraction={spent / available}
                  label={`${name} spent of planned`}
                  valueText={`${formatCents(spent)} of ${formatCents(available)}`}
                />
              ) : (
                <PaceBar
                  spentCents={spent}
                  plannedCents={available}
                  levelBps={levelBps}
                  alerts={alerting(id)}
                  label={`${name} spent of planned`}
                  valueText={`${formatCents(spent)} of ${formatCents(available)}`}
                  tone={over ? "warning" : undefined}
                />
              )
            ) : null}
            {!columns.includes("planned") ? (
              <div className="btable__plan">
                <span aria-hidden="true">Planned</span>
                {plannedBox(row)}
              </div>
            ) : null}
            <div className="btable__actions">
              {unplanned ? <span className="btable__note">Nothing planned yet.</span> : null}
              {row.carry > 0 ? (
                <span className="btable__note">
                  Plan {formatCents(line.planned_cents)} + {formatCents(row.carry)} carried
                </span>
              ) : null}
              {over && left !== null ? (
                <button
                  type="button"
                  className="auth__link zb-line__cover"
                  onClick={() => onCover(line, -left)}
                >
                  Cover it
                </button>
              ) : null}
              {reorderable && group.length > 1 ? (
                <span className="btable__moves">
                  <button
                    type="button"
                    className="customize__move"
                    aria-label={`Move ${name} up`}
                    disabled={i === 0}
                    onClick={() => move(group, id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="customize__move"
                    aria-label={`Move ${name} down`}
                    disabled={i === group.length - 1}
                    onClick={() => move(group, id, 1)}
                  >
                    ↓
                  </button>
                </span>
              ) : null}
            </div>
            {line.planned_cents > 0 && categories.get(id)?.bucket !== "save" ? (
              <Toggle
                className="zb-line__roll"
                checked={rolling}
                label={`Carry what's left of ${name}`}
                description="Leftover joins next month's plan."
                onChange={(on) => void setRollover(db, id, on ? month : null)}
              />
            ) : null}
          </div>
        </td>
      </tr>,
    ];
  }

  const sortName = sort ? COLUMN_NAME.get(sort.col) : null;
  if (!table.ready) return null;
  return (
    <>
      {active.length > 0 ? (
        <div className="btable__bar">
          <ChoiceChips
            name="budget-filter"
            options={FILTERS}
            value={filter}
            onPick={(v) => setFilter(FILTERS.find(([f]) => f === v)?.[0] ?? "all")}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setColumnProblem("");
              setPicking(true);
            }}
          >
            ⚙ Columns
          </Button>
        </div>
      ) : null}
      {sort ? (
        <p className="auth__hint btable__sorted">
          {sort.dir === "desc"
            ? `Sorted by ${sortName}, high to low.`
            : `Sorted by ${sortName}. Tap again to use your order.`}{" "}
          <button type="button" className="auth__link" onClick={() => setSort(null)}>
            Use my order
          </button>
        </p>
      ) : null}
      {groups.length === 0 ? (
        <p>
          {filter === "all"
            ? "Nothing planned yet. Type an amount below."
            : "Nothing here this month."}
        </p>
      ) : (
        <table className="btable" ref={body}>
          <thead>
            <tr>
              <th scope="col" className="btable__corner">
                <span className="sr-only">Category</span>
              </th>
              {columns.map((col) => (
                <th
                  key={col}
                  scope="col"
                  className="btable__head"
                  aria-sort={
                    sort?.col === col
                      ? sort.dir === "desc"
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                >
                  <button type="button" className="btable__sort" onClick={() => tapHeader(col)}>
                    {COLUMN_NAME.get(col)}
                    {sort?.col === col ? (
                      <span aria-hidden="true">{sort.dir === "desc" ? " ↓" : " ↑"}</span>
                    ) : null}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => {
            const open = !settings.collapsed.includes(g.id);
            return (
              <tbody key={g.id} className="btable__group">
                <tr className="btable__grouphead">
                  <th scope="rowgroup" className="btable__name">
                    <button
                      type="button"
                      className="btable__fold"
                      aria-expanded={open}
                      onClick={() => toggleGroup(g.id)}
                    >
                      <span aria-hidden="true">{open ? "▾" : "▸"}</span> {g.label}
                    </button>
                  </th>
                  {columns.map((col) => {
                    const t = total(g.all, col);
                    return (
                      <td
                        key={col}
                        className={`btable__num btable__total${col === "left" ? leftTone(t) : ""}`}
                      >
                        {money(t)}
                      </td>
                    );
                  })}
                </tr>
                {open ? g.shown.flatMap((r, i) => lineRows(r, g.shown, i)) : null}
              </tbody>
            );
          })}
        </table>
      )}
      {reorderable && groups.length > 0 ? (
        <p className="auth__hint btable__key">Drag ⠿ to reorder. Tap a header to sort.</p>
      ) : null}
      <p className="sr-only" role="status">
        {said}
      </p>
      {quiet.length && filter === "all" ? (
        <details className="zb-quiet" open={active.length === 0}>
          <summary>
            {quiet.length} {quiet.length === 1 ? "category" : "categories"} with nothing planned
          </summary>
          {quiet.map((r) => (
            <div className="btable__quiet" key={r.line.id}>
              <button
                type="button"
                className="zb-line__name btable__link"
                aria-label={`Move money to or from ${r.name}`}
                onClick={() => onMove(r.line)}
              >
                {r.name}
              </button>
              {plannedBox(r)}
            </div>
          ))}
        </details>
      ) : null}

      <Sheet open={picking} onClose={() => setPicking(false)} title="Columns">
        <p className="auth__hint">Pick the numbers to show.</p>
        {COLUMNS.map(([col, label]) => (
          <Toggle
            key={col}
            checked={columns.includes(col)}
            label={label}
            description={
              col === "last"
                ? lastCovered
                  ? "What each category spent last month."
                  : "Your data doesn't cover last month whole. It shows a dash."
                : undefined
            }
            onChange={(on) => setColumn(col, on)}
          />
        ))}
        {!wide ? <p className="auth__hint">A phone fits 3 columns.</p> : null}
        {columnProblem ? (
          <p className="auth__error" role="alert">
            {columnProblem}
          </p>
        ) : null}
        <Button block onClick={() => setPicking(false)}>
          Done
        </Button>
      </Sheet>
    </>
  );
}
