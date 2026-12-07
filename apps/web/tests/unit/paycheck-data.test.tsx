import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { buildSnapshot, mergeSnapshot } from "../../src/data/backup/snapshot.ts";
import { openDb, type PayStub, type StackdDb, seedDefaults } from "../../src/data/db.ts";
import { collectExport } from "../../src/data/export.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Paycheck data (owner, December 7, 2026: destructive tests of data too): a stub travels in
 * the encrypted backup and the export, a removed one never comes back from an older backup,
 * the newer edit wins between devices, and Remove asks with the safe choice first.
 */
const stamp = "2026-01-01T12:00:00Z";
function stub(over: Partial<PayStub> = {}): PayStub {
  return {
    id: "s1",
    employer: "budget",
    pay_date: "2026-12-05",
    gross_cents: 300000,
    lines: [{ label: "Federal tax", group: "taxes", cents: 22250 }],
    net_cents: 277750,
    entry_id: null,
    source: "typed",
    created_at: stamp,
    updated_at: stamp,
    ...over,
  };
}

const meta = { rulesVersion: "test", deviceId: "d1" };

describe("Paycheck data", () => {
  let db: StackdDb;
  beforeEach(async () => {
    db = openDb("u1");
    await seedDefaults(db);
    installFakeApi({ session: readySession() });
  });

  it("travels in the backup and the export", async () => {
    await db.pay_stubs.add(stub());
    const snap = await buildSnapshot(db, meta);
    expect(snap.tables.pay_stubs).toHaveLength(1);
    const files = await collectExport(db, null, stamp);
    const text = files.map((f) => new TextDecoder().decode(f.data)).join("\n");
    expect(text).toContain('"pay_stubs"');
    expect(text).toContain('"Federal tax"');
  });

  it("a removed stub never comes back from an older backup", async () => {
    await db.pay_stubs.add(stub());
    const older = await buildSnapshot(db, meta);
    const { removeStub } = await import("../../src/features/paycheck/useStubView.ts");
    await removeStub(db, "s1");
    const report = await mergeSnapshot(db, older);
    expect(await db.pay_stubs.get("s1")).toBeUndefined();
    expect(report.added).toBe(0);
  });

  it("the newer edit wins between devices, the older one never overwrites it", async () => {
    await db.pay_stubs.add(stub({ net_cents: 277750, updated_at: "2026-12-06T10:00:00Z" }));
    const mine = await buildSnapshot(db, meta);
    await db.pay_stubs.put(stub({ net_cents: 270000, updated_at: "2026-12-07T10:00:00Z" }));
    await mergeSnapshot(db, mine);
    expect((await db.pay_stubs.get("s1"))?.net_cents).toBe(270000);
  });

  it("Remove asks first, Keep it is the safe choice, then the stub goes", async () => {
    await db.settings.put({
      key: "pay",
      value: { amount_cents: 277750, frequency: "biweekly", next_payday: null, monthly_cents: 0 },
      updated_at: stamp,
    });
    await db.pay_stubs.add(stub());
    const user = userEvent.setup();
    renderApp("/paycheck");
    const where = await screen.findByRole("group", { name: "Where it went" });
    await user.click(within(where).getByRole("button", { name: "Remove this stub" }));
    const sheet = await screen.findByRole("dialog", { name: "Remove this stub?" });
    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    expect(await db.pay_stubs.get("s1")).toBeTruthy();
    await user.click(within(where).getByRole("button", { name: "Remove this stub" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Remove this stub?" })).getByRole("button", {
        name: "Remove stub",
      }),
    );
    await waitFor(async () => expect(await db.pay_stubs.get("s1")).toBeUndefined());
    expect(await screen.findByRole("group", { name: "Where the rest went" })).toBeTruthy();
    expect((await db.tombstones.toArray()).some((t) => t.table === "pay_stubs")).toBe(true);
  });
});
