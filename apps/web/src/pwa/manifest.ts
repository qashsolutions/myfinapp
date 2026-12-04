import type { ManifestOptions } from "vite-plugin-pwa";
import { TAGLINE } from "../lib/brand.ts";

/**
 * Web app manifest (docs/spec.md: theme + background #3D5AFE, standalone; icons 512 any,
 * 512 maskable, 192). For the app stores (December 4, 2026; the Microsoft Store through
 * PWABuilder): the tagline as the description, no orientation lock (a computer is landscape),
 * shortcuts for the two things people open most, and phone screenshots of the made-up person
 * (public/store, JPEG so the service worker never precaches them).
 */
export const manifest: Partial<ManifestOptions> = {
  id: "/",
  name: "Qash",
  short_name: "Qash",
  description: `${TAGLINE} No AI. No ads. Your money stays on your device.`,
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: "#3D5AFE",
  background_color: "#3D5AFE",
  categories: ["finance", "productivity"],
  shortcuts: [
    { name: "Add an entry", short_name: "Add", url: "/add" },
    { name: "Next 30 days", short_name: "Next 30 days", url: "/forecast" },
  ],
  screenshots: [
    ["next-30-days", "Next 30 days: covered, with every bill ahead"],
    ["first-look", "First look: pay, bills and subscriptions found"],
    ["subscriptions", "Subscriptions: yearly cost and price rises"],
    ["splits", "Split bills: who owes what"],
    ["credit-habits", "Credit habits: on-time payments and limit used"],
  ].map(([file, label]) => ({
    src: `/store/${file}.jpg`,
    sizes: "540x1170",
    type: "image/jpeg",
    form_factor: "narrow" as const,
    label,
  })),
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    {
      src: "/icons/icon-512-maskable.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ],
};
