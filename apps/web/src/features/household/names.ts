/**
 * How a household member is named in a sentence (round 6, November 29, 2026). Someone who never
 * set a name reads as "your partner" (or "You"), never the server's stand-in "Member", which read
 * as "Join Member's household".
 */
export interface Named {
  display_name: string;
  /** False when the person never set a name; older answers leave it out, meaning named. */
  named?: boolean;
}

/** Their own name, else "your partner"; `start` capitalises it to begin a sentence. */
export function partnerName(m: Named | null | undefined, start = false): string {
  if (m && m.named !== false) return m.display_name;
  return start ? "Your partner" : "your partner";
}

/** "Maya's" or "your partner's". */
export function partnerPossessive(m: Named | null | undefined, start = false): string {
  return `${partnerName(m, start)}'s`;
}
