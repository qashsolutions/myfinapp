/**
 * Builds Qash Orders into dist/ (load unpacked in Chrome, or as a temporary add-on in Firefox)
 * and dist/qash-orders.zip for the Chrome Web Store and Firefox Add-ons: one build for both.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "icons"), { recursive: true });
await build({
  entryPoints: { amazon: join(root, "src/amazonMain.ts"), bridge: join(root, "src/bridgeMain.ts") },
  outdir: dist,
  bundle: true,
  format: "iife",
  target: "es2022",
  minify: false, // reviewers read the code
  legalComments: "none",
});
copyFileSync(join(root, "manifest.json"), join(dist, "manifest.json"));
const icons = join(root, "../web/public/icons");
copyFileSync(join(icons, "favicon-32.png"), join(dist, "icons/32.png"));
copyFileSync(join(icons, "icon-192.png"), join(dist, "icons/192.png"));
execFileSync(
  "zip",
  ["-qr", "qash-orders.zip", "manifest.json", "amazon.js", "bridge.js", "icons"],
  {
    cwd: dist,
  },
);
console.log("built", dist);
