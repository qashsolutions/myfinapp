import { formatMonth, todayIso } from "../../lib/format.ts";

/** ‹ October 2026 ›, and Today back to this month when another month is shown (December 7, 2026). */
export function MonthPicker({
  start,
  onShift,
  onToday,
  atLatest = false,
}: {
  start: string | null;
  onShift: (delta: number) => void;
  onToday?: () => void;
  /** The month shown is this month: there is nothing later to count (October 27, 2026). */
  atLatest?: boolean;
}) {
  const away = !!start && start.slice(0, 7) !== todayIso().slice(0, 7);
  return (
    <div className="entries-month">
      <button
        type="button"
        className="entries-month__btn"
        aria-label="Previous month"
        onClick={() => onShift(-1)}
      >
        ‹
      </button>
      <span className="entries-month__mid">
        <span className="entries-month__label" aria-live="polite">
          {start ? formatMonth(start) : ""}
        </span>
        {onToday && away ? (
          <button type="button" className="entries-month__today" onClick={onToday}>
            Today
          </button>
        ) : null}
      </span>
      <button
        type="button"
        className="entries-month__btn"
        aria-label="Next month"
        disabled={atLatest}
        onClick={() => onShift(1)}
      >
        ›
      </button>
    </div>
  );
}
