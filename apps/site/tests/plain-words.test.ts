import { FAQ } from "../src/data/faq.ts";

/**
 * Plain words on the website (owner, November 29, 2026): each paragraph at most 3 sentences,
 * each at most 8 words. The FAQ is most of the site's text, so its answers are checked here.
 * The privacy policy and terms are legal text and keep their own wording.
 */
const sentences = (t: string) =>
  t.split(/(?<=[.?!;])\s+(?=[A-Z$0-9“"(])/).filter((s) => /[A-Za-z]/.test(s));
const words = (s: string) => s.split(" ").filter((w) => /[A-Za-z0-9$]/.test(w)).length;

it("every FAQ question and answer is in short sentences", () => {
  const long: string[] = [];
  for (const { q, a } of FAQ) {
    if (words(q) > 8) long.push(q);
    for (const para of a) {
      const ss = sentences(para);
      if (ss.length > 3 || ss.some((s) => words(s) > 8)) long.push(para);
    }
  }
  expect(long).toEqual([]);
});
