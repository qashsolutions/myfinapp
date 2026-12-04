import { TAGLINE } from "../../src/lib/brand.ts";
import { manifest } from "../../src/pwa/manifest.ts";

describe("web app manifest", () => {
  it("matches the spec: #3D5AFE theme and background, standalone, 512 any + maskable, 192", () => {
    expect(manifest.theme_color).toBe("#3D5AFE");
    expect(manifest.background_color).toBe("#3D5AFE");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    const icons = manifest.icons ?? [];
    const by = (sizes: string, purpose?: string) =>
      icons.find(
        (i) =>
          i.sizes === sizes &&
          (purpose ? i.purpose === purpose : !i.purpose || i.purpose === "any"),
      );
    expect(by("512x512", "any")).toBeDefined();
    expect(by("512x512", "maskable")).toBeDefined();
    expect(by("192x192")).toBeDefined();
  });

  it("is store-ready: the tagline, no orientation lock, shortcuts and real screenshots", async () => {
    const { existsSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    expect(manifest.description).toContain(TAGLINE);
    expect(manifest.orientation).toBeUndefined();
    expect(manifest.shortcuts?.map((s) => s.url)).toEqual(["/add", "/forecast"]);
    const shots = manifest.screenshots ?? [];
    expect(shots.length).toBeGreaterThanOrEqual(3);
    for (const s of shots) {
      expect(s.src).toMatch(/\.jpg$/);
      expect(existsSync(resolve(import.meta.dirname, "../../public", s.src.slice(1)))).toBe(true);
    }
  });
});
