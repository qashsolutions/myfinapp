/**
 * The one word every card leads with (owner decision, October 25, 2026: one word of value to the
 * person, then a short line). Words that ask for a look are red, words of progress green.
 */
export const BAD_WORDS: ReadonlySet<string> = new Set([
  "Over",
  "Tight",
  "Down",
  "Behind",
  "Short",
  "Review",
  "Stalled",
  "Missed",
  "Reported",
]);
export const GOOD_WORDS: ReadonlySet<string> = new Set([
  "Paid",
  "Kept",
  "Room",
  "Up",
  "Ahead",
  "Covered",
  "Sorted",
  "Steady",
  "Saved",
  "Saving",
  "Reached",
  "Found",
  "Done",
  "Clear",
  "Shrinking",
  "Building",
  "All good",
  "On track",
  "Sooner",
  "Extra",
  "Raise",
  "Held",
  "Less",
  "All set",
]);

/** Words that say something is coming, not that anything is wrong: amber (November 29, 2026). */
export const WARN_WORDS: ReadonlySet<string> = new Set([
  "Due",
  "Sign in",
  "Late",
  "Changed",
  "More",
  "Missing",
]);

export function wordTone(word: string): "good" | "bad" | "warn" | "plain" {
  if (BAD_WORDS.has(word)) return "bad";
  if (GOOD_WORDS.has(word)) return "good";
  return WARN_WORDS.has(word) ? "warn" : "plain";
}

export function Word({ children, className = "" }: { children: string; className?: string }) {
  return <p className={`word word--${wordTone(children)} ${className}`.trim()}>{children}</p>;
}
