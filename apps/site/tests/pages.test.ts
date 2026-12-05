import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Runs against the built site (`pnpm build` first; turbo orders test after build). */
const dist = resolve(import.meta.dirname, "../dist");
const page = (name: string) => readFileSync(resolve(dist, name), "utf8");
const REQUIRED = [
  "index.html",
  "how-it-works.html",
  "pricing.html",
  "security.html",
  "privacy.html",
  "terms.html",
  "delete-account.html",
  "debt-calculator.html",
  "what-if.html",
  "support.html",
  "licenses.html",
  "compare.html",
  "privacy-first.html",
  "blog.html",
  "templates.html",
  "templates/monthly-budget.xlsx",
  "templates/debt-payoff.xlsx",
  "templates/bills-calendar.xlsx",
  "templates/savings-goals.xlsx",
  "templates/split-bills.xlsx",
  "templates/net-worth.xlsx",
  "templates/retirement-401k.xlsx",
  "templates/emergency-fund.xlsx",
  "templates/wealth-growth.xlsx",
  "templates/subscriptions-tracker.xlsx",
  "templates/sinking-funds.xlsx",
  "templates/spend-less.xlsx",
  "templates/pay-off-debt-with-savings.xlsx",
  "blog/pay-off-credit-card-debt.html",
  "blog/student-loans-and-going-back-to-school.html",
  "blog/help-pay-for-sibling-college.html",
  "blog/pay-off-student-loans-or-save-for-a-house.html",
  "blog/how-to-budget-without-paying-for-an-app.html",
  "blog/am-i-spending-too-much.html",
  "blog/are-money-apps-worth-it-for-busy-families.html",
  "blog/spreadsheet-or-budgeting-app.html",
  "404.html",
  ".well-known/security.txt",
];

describe.skipIf(!existsSync(dist))("the built site", () => {
  it.each(REQUIRED)("ships %s", (name) => {
    expect(existsSync(resolve(dist, name))).toBe(true);
  });

  it("every page has a title, a description, one h1, a skip link and the legal footer", () => {
    for (const name of REQUIRED.filter((n) => n.endsWith(".html"))) {
      const html = page(name);
      expect(html, name).toMatch(/<title>[^<]+<\/title>/);
      expect(html, name).toMatch(/<meta name="description" content="[^"]+"/);
      expect(html.match(/<h1[\s>]/g)?.length, name).toBe(1);
      expect(html, name).toContain('href="#main"');
      expect(html, name).toContain("© 2026 Qash Solutions Inc.");
      expect(html, name).toContain('href="/privacy"');
      expect(html, name).toContain('href="/terms"');
      expect(html, name).toContain('href="/security"');
      expect(html, name).toContain('href="/support"');
    }
  });

  it("lists every public page in the sitemap, which robots.txt names, and every page has a share picture", () => {
    const xml = page("sitemap.xml");
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const pages = REQUIRED.filter(
      (n) => n.endsWith(".html") && n !== "404.html" && n !== "delete-account.html",
    );
    for (const name of pages) {
      const path = name === "index.html" ? "" : name.replace(/\.html$/, "");
      expect(locs, name).toContain(`https://qash.solutions/${path}`);
    }
    expect(locs.some((l) => /404|delete-account/.test(l))).toBe(false);
    expect(page("robots.txt")).toContain("Sitemap: https://qash.solutions/sitemap.xml");
    expect(existsSync(resolve(dist, "og.jpg"))).toBe(true);
    for (const name of REQUIRED.filter((n) => n.endsWith(".html"))) {
      // A blog post shares its own picture (public/blog/<slug>.jpg); every other page the hero.
      const post = name.match(/^blog\/(.+)\.html$/)?.[1];
      const src = post ? `blog/${post}.jpg` : "og.jpg";
      expect(page(name), name).toContain(
        `<meta property="og:image" content="https://qash.solutions/${src}"`,
      );
      expect(existsSync(resolve(dist, src)), src).toBe(true);
    }
  });

  it("the blog has search, topics, month headings and RSS; each post carries its date, topics and breadcrumbs", () => {
    const index = page("blog.html");
    expect(index).toContain('id="bl-q"');
    expect(index).toContain('data-topic="Debt"');
    expect(index).toMatch(/class="bl-month__label">[A-Z][a-z]+ \d{4}</);
    expect(index).toContain('type="application/rss+xml"');
    const rss = page("blog/rss.xml");
    expect(rss).toContain('<rss version="2.0">');
    expect(rss).toContain("https://qash.solutions/blog/pay-off-credit-card-debt");
    const post = page("blog/pay-off-credit-card-debt.html");
    expect(post).toContain('<meta property="article:published_time" content="2026-12-04"');
    expect(post).toContain('<meta property="article:tag" content="Debt"');
    expect(post).toContain('"@type":"BreadcrumbList"');
    // No stray text before the post (a template slip once printed ">" above every post).
    expect(post).not.toMatch(/<main[^>]*>\s*>/);
    // The search script sends nothing.
    expect(scriptsOf("blog.html")).not.toMatch(
      /\bfetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|document\.cookie/,
    );
  });

  it("loads nothing from a third party: fonts and scripts are local", () => {
    for (const name of REQUIRED.filter((n) => n.endsWith(".html"))) {
      const html = page(name);
      // Loaded resources only (scripts, styles, fonts, images); outbound links are fine.
      const loaded = [
        ...html.matchAll(/<(?:script|img|iframe)[^>]+src="(https?:\/\/[^"]+)"/g),
        ...html.matchAll(/<link[^>]+href="(https?:\/\/[^"]+)"/g),
      ].map((m) => m[1]);
      for (const url of loaded)
        expect(url, `${name} loads ${url}`).toMatch(/^https:\/\/qash\.solutions\//);
    }
  });

  it("app links follow PUBLIC_APP_LIVE: closed, only the install page; open, every header opens the app; the delete page posts only to the API", () => {
    // Open to everyone since December 5, 2026 (deploy.yml builds with PUBLIC_APP_LIVE=true).
    const live = process.env.PUBLIC_APP_LIVE === "true";
    for (const name of REQUIRED.filter((n) => n.endsWith(".html"))) {
      if (live) {
        expect(page(name), name).toContain('href="https://app.qash.solutions">Open the app</a>');
      } else {
        expect(page(name), name).not.toMatch(/href="https:\/\/app\.qash\.solutions(?!\/install")/);
        // Every page offers the install page in its header (owner decision, October 19, 2026)
        expect(page(name), name).toContain('href="https://app.qash.solutions/install"');
      }
    }
    if (live) {
      expect(page("index.html")).toContain("Start your free trial");
      expect(page("pricing.html")).toContain("Become a Founding member");
    }
    expect(page("index.html")).toContain('<link rel="canonical" href="https://qash.solutions/">');
    expect(page("pricing.html")).toContain(
      '<link rel="canonical" href="https://qash.solutions/pricing">',
    );
    const deletion = scriptsOf("delete-account.html");
    expect(deletion).toContain("/api/public/account/delete/send");
    expect(page("delete-account.html") + deletion).not.toMatch(/stripe|googleapis|analytics/i);
  });

  it("the debt calculator sends nothing and keeps nothing: no request, beacon or storage", () => {
    // Owner decision, November 30, 2026: it runs on the page. Its script (and every module it
    // pulls in) never calls the network or the browser's storage.
    const html = page("debt-calculator.html");
    expect(html).toContain("Runs on this page. Nothing is sent.");
    const code = scriptsOf("debt-calculator.html");
    expect(code.length).toBeGreaterThan(0);
    expect(code).not.toMatch(
      /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie/,
    );
  });

  it("What if sends nothing; Build your own keeps its plan in this browser only", () => {
    // Owner, December 2, 2026: the plan is remembered here, never sent and never in a link.
    const html = page("what-if.html");
    expect(html).toContain("Your plan stays in this browser only.");
    const code = scriptsOf("what-if.html");
    expect(code.length).toBeGreaterThan(0);
    expect(code).not.toMatch(
      /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|sessionStorage|indexedDB|document\.cookie|history\.(?:push|replace)State/,
    );
    expect(code).toContain("qash.whatif.plan");
  });

  it("no page carries an inline script or event handler, so the CSP allows this origin's files only", () => {
    // Round 7 (November 30, 2026): the website's Content-Security-Policy is script-src 'self'.
    for (const name of REQUIRED.filter((n) => n.endsWith(".html"))) {
      const html = page(name);
      // A schema.org data block is never run, so the CSP doesn't apply to it; it must parse.
      for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        expect(() => JSON.parse(m[1] ?? ""), name).not.toThrow();
      }
      const inline = [
        ...html.matchAll(
          /<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g,
        ),
      ].filter((m) => (m[1] ?? "").trim() !== "");
      expect(inline, name).toEqual([]);
      expect(html, name).not.toMatch(/\son[a-z]+="/);
    }
  });
});

/** The text of every script file a built page loads (from this origin's /_astro/). */
function scriptsOf(name: string): string {
  return [...page(name).matchAll(/<script[^>]*\bsrc="\/([^"]+)"/g)]
    .map((m) => readFileSync(resolve(dist, m[1] ?? ""), "utf8"))
    .join("\n");
}
