import "./customize.css";

import { type PointerEvent, type RefObject, useRef, useState } from "react";
import { moveCard } from "./cardLayout.ts";

/**
 * One way to put a list in the person's own order (December 9, 2026): drag a row by its handle
 * (pointer events, so a finger, a pen and a mouse all work), or Move up / Move down for keyboards
 * and screen readers. Used by Your goals (the jar order) and What matters to you (the person's
 * priorities); each keeps its own order and saves it the moment it changes.
 */
export interface DragOrder {
  /** The ids in the order shown now (the saved order, or the one under the finger mid-drag). */
  order: string[];
  dragging: string | null;
  /** Put on the `<ol>` / `<ul>`; every row inside carries `data-drag-row`. */
  listRef: RefObject<HTMLOListElement | null>;
  /** What a screen reader hears after a move ("Travel moved to 2 of 3"). */
  said: string;
  move: (id: string, by: number) => void;
  handleProps: (id: string) => {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
  };
}

export function useDragOrder(
  ids: string[],
  save: (next: string[]) => void | Promise<void>,
  nameOf: (id: string) => string,
): DragOrder {
  const [dragging, setDragging] = useState<string | null>(null);
  const key = ids.join(",");
  // The order shown, with the ids it was set against: a newer saved order replaces it (never a
  // render late), and one set by a move shows at once, before the save comes back.
  const [mine, setMine] = useState<{ order: string[]; from: string }>({ order: ids, from: key });
  const [said, setSaid] = useState("");
  const order = dragging || mine.from === key ? mine.order : ids;
  const latest = useRef(order);
  latest.current = order;
  const listRef = useRef<HTMLOListElement>(null);

  function put(next: string[]) {
    latest.current = next;
    setMine({ order: next, from: key });
    void save(next);
  }
  function move(id: string, by: number) {
    const now = latest.current;
    const from = now.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= now.length) return;
    put(moveCard(now, from, to));
    setSaid(`${nameOf(id)} moved to ${to + 1} of ${now.length}`);
  }
  function handleProps(id: string) {
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setMine({ order: latest.current, from: key });
        setDragging(id);
      },
      onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
        if (dragging !== id || !listRef.current) return;
        const rows = [...listRef.current.querySelectorAll<HTMLElement>("[data-drag-row]")];
        const over = rows.findIndex((r) => {
          const box = r.getBoundingClientRect();
          return e.clientY >= box.top && e.clientY <= box.bottom;
        });
        const now = latest.current;
        const from = now.indexOf(id);
        if (over >= 0 && over !== from) put(moveCard(now, from, over));
      },
      onPointerUp: () => end(id),
      onPointerCancel: () => end(id),
    };
  }
  function end(id: string) {
    if (dragging !== id) return;
    setSaid(`${nameOf(id)} is now ${latest.current.indexOf(id) + 1} of ${latest.current.length}`);
    setDragging(null);
  }
  return { order, dragging, listRef, said, move, handleProps };
}

/** The ⠿ handle a row is dragged by. */
export function DragHandle({ drag, id, name }: { drag: DragOrder; id: string; name: string }) {
  return (
    <button
      type="button"
      className="customize__handle"
      aria-label={`Drag ${name}`}
      {...drag.handleProps(id)}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M8 6h.01M16 6h.01M8 12h.01M16 12h.01M8 18h.01M16 18h.01"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}

/** Move up / Move down, for keyboards and screen readers. */
export function MoveButtons({
  drag,
  id,
  name,
  index,
  count,
}: {
  drag: DragOrder;
  id: string;
  name: string;
  index: number;
  count: number;
}) {
  return (
    <span className="customize__moves">
      <button
        type="button"
        className="customize__move"
        aria-label={`Move ${name} up`}
        disabled={index === 0}
        onClick={() => drag.move(id, -1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="customize__move"
        aria-label={`Move ${name} down`}
        disabled={index === count - 1}
        onClick={() => drag.move(id, 1)}
      >
        ↓
      </button>
    </span>
  );
}
