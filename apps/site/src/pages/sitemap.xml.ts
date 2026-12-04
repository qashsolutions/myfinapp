import type { APIRoute } from "astro";
import { POSTS } from "../data/blog.ts";

// Every public page for search engines (December 3, 2026). The 404 page is not a page, and the
// deletion page is left out as robots.txt asks; a new page is listed by being in this folder,
// and every blog post by being in data/blog.ts.
const LEFT_OUT = new Set(["404", "delete-account"]);
const pages = Object.keys(import.meta.glob("./*.astro"))
  .map((file) => file.replace(/^\.\//, "").replace(/\.astro$/, ""))
  .filter((name) => !LEFT_OUT.has(name))
  .map((name) => (name === "index" ? "/" : `/${name}`))
  .concat(POSTS.map((p) => `/blog/${p.slug}`))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export const GET: APIRoute = ({ site }) => {
  const urls = pages.map((path) => `  <url><loc>${new URL(path, site)}</loc></url>`).join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  );
};
