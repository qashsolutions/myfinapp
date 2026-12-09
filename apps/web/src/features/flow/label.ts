/** A label cut to `max` characters with "…", counting whole characters so an emoji is never
 * cut in half (QA, December 8, 2026). */
export function shortLabel(label: string, max: number): string {
  const chars = Array.from(label);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : label;
}
