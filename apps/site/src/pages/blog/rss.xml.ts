import type { APIRoute } from "astro";
import { SORTED } from "../../data/blog.ts";

// The blog's RSS feed (December 5, 2026): newest first, so feed readers and aggregators pick
// up each new post. Text only; nothing is tracked.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const GET: APIRoute = ({ site }) => {
  const items = SORTED.map((p) => {
    const url = new URL(`/blog/${p.slug}`, site).toString();
    const date = new Date(`${p.date}T12:00:00Z`).toUTCString();
    return `  <item>
    <title>${esc(p.title)}</title>
    <link>${url}</link>
    <guid>${url}</guid>
    <pubDate>${date}</pubDate>
    <description>${esc(`${p.hook} ${p.dek}`)}</description>
${p.tags.map((t) => `    <category>${esc(t)}</category>`).join("\n")}
  </item>`;
  }).join("\n");
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Qash blog</title>
  <link>${new URL("/blog", site)}</link>
  <description>Short, practical money how-tos: the ways to go about it, with pros and cons.</description>
  <language>en-us</language>
${items}
</channel>
</rss>
`;
  return new Response(body, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
};
