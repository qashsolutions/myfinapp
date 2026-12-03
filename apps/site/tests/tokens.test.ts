import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Every colour the website's stylesheet uses is one the palette defines (December 2, 2026: an
 * undefined `--c-ink-2` silently dropped every text box's border, since a border whose colour
 * doesn't exist is no border at all).
 */
const css = readFileSync(resolve(import.meta.dirname, "../src/styles/site.css"), "utf8");
const tokens = readFileSync(
  resolve(import.meta.dirname, "../../../packages/tokens/dist/tokens.css"),
  "utf8",
);

it("site.css uses only colours the palette defines", () => {
  const defined = new Set([...tokens.matchAll(/(--c-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  for (const m of css.matchAll(/(--c-[a-z0-9-]+)\s*:/g)) defined.add(m[1]);
  const used = new Set([...css.matchAll(/var\((--c-[a-z0-9-]+)/g)].map((m) => m[1]));
  expect([...used].filter((name) => !defined.has(name))).toEqual([]);
});
