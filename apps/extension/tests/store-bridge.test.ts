import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Order } from "../src/amazon.ts";
import { answer, savedIds } from "../src/bridge.ts";
import * as protocol from "../src/protocol.ts";
import { keepNewest } from "../src/store.ts";

const order = (id: string, day: string): Order => ({
  id,
  store: "amazon",
  ordered_on: day,
  total_cents: 100,
  items: [],
  returned: null,
});

describe("the bridge to the Qash tab", () => {
  it("answers only the app's ready message, and reads only a saved list of ids", () => {
    expect(answer({ type: "qash:ready" }, [order("a", "2026-12-01")])).toMatchObject({
      type: "qash:orders",
      version: 1,
    });
    for (const bad of [null, "qash:ready", { type: "qash:orders" }, { type: "ready" }])
      expect(answer(bad, [])).toBeNull();
    expect(savedIds({ type: "qash:orders-saved", ids: ["a", 5, "b"] })).toEqual(["a", "b"]);
    expect(savedIds({ type: "qash:orders-saved", ids: "a" })).toBeNull();
    expect(savedIds({ type: "qash:ready" })).toBeNull();
  });

  it("keeps the newest orders, never more than the cap", () => {
    const many = Object.fromEntries(
      Array.from({ length: protocol.MAX_ORDERS + 5 }, (_, i) => {
        const o = order(`o${i}`, `2026-${String((i % 12) + 1).padStart(2, "0")}-01`);
        return [o.id, o];
      }),
    );
    const kept = Object.values(keepNewest(many));
    expect(kept).toHaveLength(protocol.MAX_ORDERS);
    expect(kept.some((o) => o.ordered_on === "2026-12-01")).toBe(true);
  });

  it("the app speaks the same protocol", () => {
    const app = readFileSync(join(__dirname, "../../web/src/features/orders/protocol.ts"), "utf8");
    for (const [name, value] of Object.entries(protocol))
      expect(app, name).toContain(`export const ${name} = ${JSON.stringify(value)}`);
  });
});

describe("Qash Orders never reaches the network", () => {
  it("no request, socket, beacon, dynamic import or eval in its code; only storage permission", () => {
    const dir = join(__dirname, "../src");
    for (const f of ["amazon.ts", "amazonMain.ts", "bridge.ts", "bridgeMain.ts", "store.ts"]) {
      const code = readFileSync(join(dir, f), "utf8");
      for (const word of [
        "fetch(",
        "XMLHttpRequest",
        "WebSocket",
        "sendBeacon",
        "import(",
        "eval(",
        "new Function",
      ])
        expect(code, `${f}: ${word}`).not.toContain(word);
    }
    const manifest = JSON.parse(readFileSync(join(__dirname, "../manifest.json"), "utf8"));
    expect(manifest.permissions).toEqual(["storage"]);
    expect(manifest.host_permissions).toBeUndefined();
    const hosts = manifest.content_scripts.flatMap((c: { matches: string[] }) => c.matches);
    for (const h of hosts)
      expect(h).toMatch(/^https:\/\/(www\.amazon\.com|app\.qash\.solutions)\//);
  });
});
