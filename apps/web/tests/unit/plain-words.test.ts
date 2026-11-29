// @vitest-environment node
/**
 * Plain words on every screen (owner, November 29, 2026): a block of text a person reads is at
 * most 3 sentences, and a sentence at most 8 words, at a sixth-grade reading level. This walks
 * every screen's source with the TypeScript parser (the JS one the API client already pins) and
 * fails on any JSX text or string that breaks it. A few strings are not prose (search keywords,
 * the version block) or are fixed by the server or the terms; they are listed in ALLOWED.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// The TypeScript 5 compiler API is plain JavaScript here: the repo's own compiler (TS 7) has no
// types for it, so its nodes are typed loosely.
// biome-ignore lint/suspicious/noExplicitAny: an untyped compiler API
type Any = any;
const ts: Any = createRequire(join(__dirname, "../../../../packages/api-client/package.json"))(
  "typescript",
);

const SRC = join(__dirname, "../../src");
const SKIP_DIRS = /\/(engine|native)$/;
/** Files whose long strings are not prose: search keywords and reasons for developers. */
const SKIP_FILES = /features\/(search\/searchIndex|settings\/settingsIndex)\.ts$/;
/** Fixed text: the terms consent line, the version block, input names screen readers use. */
const ALLOWED = [
  "By continuing you agree to the",
  "Webapp v",
  "Your own number of",
  "Your own time",
  "Your own percent",
  "Your own most",
];
const SKIP_ATTR =
  /^(className|id|key|role|style|type|name|to|href|src|inputMode|autoComplete|data-.*|aria-(?!label).*|htmlFor|tone|variant|size|as|pattern|accept|rel|target|lang|viewBox|d|fill|stroke.*)$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP_DIRS.test(path) ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.d\.ts$/.test(name) && !SKIP_FILES.test(path) ? [path] : [];
  });
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.?!;])\s+(?=[A-Z$0-9X“"(])|\s+·\s+|\s+—\s+/)
    .filter((s) => /[A-Za-z]/.test(s));
}
const words = (s: string) => s.split(" ").filter((w) => /[A-Za-z0-9$]/.test(w)).length;

function textOf(node: Any, sf: Any): string {
  if (ts.isJsxText(node)) return node.text;
  if (ts.isJsxExpression(node)) {
    const e = node.expression;
    if (!e) return "";
    return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : "X";
  }
  if (ts.isJsxElement(node)) {
    const tag = node.openingElement.tagName.getText(sf);
    const ownText = node.children.some((c: Any) => ts.isJsxText(c) && /\w{3}/.test(c.text));
    // A paragraph inside a paragraph's parent is its own block.
    if (
      /^(p|li|div|ul|ol|section|Card|button|Button|label|summary|details|h\d|span)$/.test(tag) &&
      ownText
    )
      return " ¶ ";
    return node.children.map((c: Any) => textOf(c, sf)).join("");
  }
  return " ";
}

function literalText(n: Any): string {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n))
    return n.head.text + n.templateSpans.map((s: Any) => `X${s.literal.text}`).join("");
  return "";
}

/** A literal that never reaches a person: errors thrown, logs, storage and lookup keys. */
function notShown(node: Any, sf: Any): boolean {
  let q: Any = node.parent;
  while (q && !ts.isBlock(q) && !ts.isSourceFile(q)) {
    if (ts.isThrowStatement(q)) return true;
    if (ts.isNewExpression(q) && /Error/.test(q.expression.getText(sf))) return true;
    if (
      ts.isCallExpression(q) &&
      /console\.|querySelector|matchMedia|getItem|setItem|\.where|\.get\(|startsWith|includes|endsWith/.test(
        q.expression.getText(sf),
      )
    )
      return true;
    q = q.parent;
  }
  return false;
}

it("every block is 3 sentences at most, each 8 words at most", () => {
  const offenders: string[] = [];
  for (const file of files(SRC)) {
    const src = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(
      file,
      src,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const check = (node: Any, text: string) => {
      for (const block of text.split("¶")) {
        const ss = sentences(block);
        if (ss.reduce((n, s) => n + words(s), 0) < 5) continue;
        if (ss.length <= 3 && ss.every((s) => words(s) <= 8)) continue;
        const flat = block.replace(/\s+/g, " ").trim();
        if (ALLOWED.some((a) => flat.includes(a))) continue;
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        offenders.push(`${file.split("/src/")[1]}:${line + 1}: ${flat.slice(0, 120)}`);
      }
    };
    const visit = (node: Any): void => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isJsxAttribute(node) && SKIP_ATTR.test(node.name.getText(sf))) return;
      if (
        ts.isJsxElement(node) &&
        node.children.some((c: Any) => ts.isJsxText(c) && /[A-Za-z]{2,}/.test(c.text))
      )
        check(node, node.children.map((c: Any) => textOf(c, sf)).join(""));
      const text = literalText(node);
      const p = node.parent;
      if (
        text &&
        p &&
        !ts.isPropertyAccessExpression(p) &&
        !ts.isElementAccessExpression(p) &&
        !(ts.isPropertyAssignment(p) && p.name === node) &&
        /[A-Za-z]{2,} [a-z]{2,} [a-z]{2,}/.test(text) &&
        !/var\(|\bpx\b|https?:|^\(|=>|\bsk-|__/.test(text) &&
        !notShown(node, sf)
      )
        check(node, text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  expect(offenders).toEqual([]);
});
