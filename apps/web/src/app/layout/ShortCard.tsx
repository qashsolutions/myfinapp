import "./shortcard.css";

import { type ReactNode, useId, useState, useSyncExternalStore } from "react";

/**
 * The short cards opened this visit, by screen and card. Kept outside the card, so a card drawn
 * again (moved between panes when the window changes size) stays open.
 */
const opened = new Set<string>();
const listeners = new Set<() => void>();
function setOpened(key: string, open: boolean) {
  if (open === opened.has(key)) return;
  if (open) opened.add(key);
  else opened.delete(key);
  for (const fn of listeners) fn();
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Forget what was opened (tests, sign-out). */
export function resetOpenedCards() {
  opened.clear();
}

/**
 * One card, short or full (owner, December 10, 2026: "short versions and one tap with tool tip,
 * with customization option to user"). A short card shows its top, the one word and its line,
 * under one button: a tap opens the whole card in place, and Show less folds it again. Hovering
 * or focusing the button shows what the card is for. While short, the card's own links and
 * buttons are inert, so a tap never leaves the screen by surprise. The wrapper is always drawn,
 * so switching a card between short and full keeps it in place (invariant 142); a card with
 * nothing to show draws nothing, short or full.
 */
export function ShortCard({
  openKey,
  title,
  line,
  short,
  startOpen = false,
  children,
}: {
  /** The screen and card, e.g. "home:next30". */
  openKey: string;
  title: string;
  line: string;
  short: boolean;
  /** Opened for this visit: a link that means "this card" lands on it open (Make Qash yours). */
  startOpen?: boolean;
  children: ReactNode;
}) {
  // Opened by a link: open from the first paint, and Show less still folds it.
  useState(() => {
    if (startOpen) opened.add(openKey);
    return 0;
  });
  const open = useSyncExternalStore(subscribe, () => opened.has(openKey));
  const setOpen = (v: boolean) => setOpened(openKey, v);
  const tip = useId();
  const folded = short && !open;
  return (
    <div className={`short-card${folded ? " short-card--short" : ""}`}>
      <div className="short-card__body" inert={folded}>
        {children}
      </div>
      {folded ? (
        <button
          type="button"
          className="short-card__open"
          aria-label={`Show more of ${title}`}
          aria-describedby={tip}
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          <span className="short-card__more" aria-hidden="true">
            More
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.6" />
            </svg>
          </span>
          <span role="tooltip" id={tip} className="short-card__tip">
            {line}
          </span>
        </button>
      ) : short ? (
        <button
          type="button"
          className="short-card__less"
          aria-label={`Show less of ${title}`}
          aria-expanded={true}
          onClick={() => setOpen(false)}
        >
          Show less
        </button>
      ) : null}
    </div>
  );
}
