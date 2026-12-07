/**
 * Hide amounts (December 7, 2026): every amount on screen reads "$•••", for showing the app to
 * someone. Names stay. This device's choice, like Dark mode; `lib/format.ts` reads it, and the
 * shell redraws the screen when it changes.
 */
import { useSyncExternalStore } from "react";

export const HIDE_AMOUNTS_KEY = "stackd.hide_amounts";
export const HIDDEN = "$•••";

const listeners = new Set<() => void>();

export function amountsHidden(): boolean {
  try {
    return localStorage.getItem(HIDE_AMOUNTS_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAmountsHidden(on: boolean): void {
  try {
    if (on) localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    else localStorage.removeItem(HIDE_AMOUNTS_KEY);
  } catch {
    // private mode: nothing to keep
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useAmountsHidden(): boolean {
  return useSyncExternalStore(subscribe, amountsHidden);
}
