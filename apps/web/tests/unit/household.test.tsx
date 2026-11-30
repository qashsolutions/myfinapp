import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { closeDb, deleteDb, openDb, seedDefaults } from "../../src/data/db.ts";
import { resetEntitlements } from "../../src/features/billing/entitlements.ts";
import { addGoalEvent, createGoal } from "../../src/features/goals/useGoals.ts";
import {
  HOUSEHOLD_ID,
  HOUSEHOLD_KEY,
  PARTNER_SUMMARY,
  SHARE_SUMMARY,
  syncHousehold,
} from "../../src/features/household/householdSync.ts";
import {
  emptyHouseholds,
  type FakeHouseholds,
  freeBilling,
  installFakeApi,
  readySession,
} from "../fakeApi.ts";
import { readableIn } from "../leaks.ts";
import { renderApp } from "../render.tsx";

const connected = () => ({ ...freeBilling(), plan: "connected" as const });
const maya = () =>
  readySession({
    user: { id: "u1", email: "maya@example.com", display_name: "Maya R.", look: "modern" },
  });
const dev = () =>
  readySession({
    user: { id: "u2", email: "dev@example.com", display_name: "Dev P.", look: "modern" },
  });

async function switchUser(id: string) {
  await new Promise((r) => setTimeout(r, 30)); // let the shell's live queries wind down first
  closeDb(id);
  await deleteDb(id);
  resetEntitlements();
}

describe("Couples & household", () => {
  afterEach(async () => {
    closeDb("u2");
    await deleteDb("u2");
  });

  it("needs Connected", async () => {
    installFakeApi({ session: maya(), billing: freeBilling() });
    renderApp("/me/household");
    expect(await screen.findByRole("status", { name: "Plan limit" })).toHaveTextContent(
      "Part of Connected",
    );
  });

  it("invite with a key in the link, the partner joins, a shared jar shows who added what, leaving splits it", async () => {
    const user = userEvent.setup();
    const households: FakeHouseholds = emptyHouseholds();

    // Maya (Connected) starts the household; the link carries the key after '#'
    const mayaApi = installFakeApi({ session: maya(), billing: connected(), households });
    let view = renderApp("/me/household");
    await user.click(await screen.findByRole("button", { name: "Make an invite link" }));
    const linkText = (await screen.findByText(/\/household\/join\?code=/)).textContent ?? "";
    const link = linkText.replace("Invite link: ", "").trim();
    const url = new URL(link, "http://localhost");
    const code = url.searchParams.get("code") ?? "";
    const key = url.hash.replace(/^#k=/, "");
    expect(code).toMatch(/^HH-/);
    expect(key.length).toBeGreaterThan(30);
    for (const c of mayaApi.calls) expect(JSON.stringify(c.body ?? {})).not.toContain(key);
    expect(screen.getByText(/Waiting for your partner/)).toBeInTheDocument();
    view.unmount();

    // Dev (Free, covered by Maya's plan) opens the link on their device
    await switchUser("u2");
    installFakeApi({ session: dev(), billing: freeBilling(), households });
    view = renderApp(`/household/join?code=${code}#k=${key}`);
    expect(await screen.findByText(/invited you to share a household/)).toHaveTextContent(
      "Maya R.",
    );
    await user.click(screen.getByRole("button", { name: "Join Maya R.'s household" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Couples & household" }),
    ).toBeInTheDocument();
    const members = await screen.findByRole("region", { name: "Household" });
    expect(members).toHaveTextContent("Maya R.");
    expect(members).toHaveTextContent("Dev P. (you)");
    expect(await openDb("u2").settings.get("household.key")).toMatchObject({ value: key });

    // Dev makes a shared jar and logs a deposit; it is published as ciphertext
    const devDb = openDb("u2");
    await seedDefaults(devDb);
    const jar = await createGoal(devDb, {
      kind: "save",
      title: "Trip",
      target_cents: 100000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-01",
      end_date: null,
      baseline_cents: null,
      group_id: null,
      household_id: households.rows[0]?.id ?? "",
    });
    await addGoalEvent(devDb, jar.id, "deposit", "2026-10-05", 20000, new Date(), "u2");
    await syncHousehold(devDb, "u2", "2026-10-10");
    const blob = households.rows[0]?.blobs.find((b) => b.kind === "jars");
    expect(blob?.author_id).toBe("u2");
    for (const w of ["Trip", "20000", "deposit"])
      expect(readableIn(blob?.ciphertext ?? "", w), w).toBe(false);
    view.unmount();

    // Back on Maya's device: the jar arrives with Dev's deposit; Maya adds her own
    await switchUser("u1");
    installFakeApi({ session: maya(), billing: connected(), households });
    const mayaDb = openDb("u1");
    await seedDefaults(mayaDb);
    await mayaDb.settings.put({
      key: "household.id",
      value: households.rows[0]?.id,
      updated_at: "x",
    });
    await mayaDb.settings.put({ key: "household.key", value: key, updated_at: "x" });
    await syncHousehold(mayaDb, "u1", "2026-10-10");
    expect(await mayaDb.goals.get(jar.id)).toMatchObject({
      title: "Trip",
      household_id: households.rows[0]?.id,
    });
    await addGoalEvent(mayaDb, jar.id, "deposit", "2026-10-06", 5000, new Date(), "u1");
    view = renderApp("/me/household");
    const shared = await screen.findByRole("article", { name: "Trip" });
    await waitFor(() => expect(shared).toHaveTextContent("You $50.00 · Dev P. $200.00"));
    expect(shared).toHaveTextContent("of $1,000.00");

    // The jar's screen names who deposited
    await user.click(within(shared).getByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { level: 1, name: "Trip" });
    expect(screen.getByText("Shared")).toBeInTheDocument();
    const recent = await screen.findByRole("region", { name: "Recent" });
    expect(recent).toHaveTextContent("Oct 6 · you");
    expect(recent).toHaveTextContent("Oct 5 · Dev P.");

    // Maya leaves: she keeps the jar with only her own deposit
    await user.click(screen.getByRole("link", { name: "Back" }));
    await user.click(await screen.findByRole("link", { name: "Me" }));
    await user.click(await screen.findByRole("link", { name: /Groups & household/ }));
    await user.click(await screen.findByRole("link", { name: /Couples & household/ }));
    await user.click(await screen.findByRole("button", { name: "Leave household" }));
    const sheet = await screen.findByRole("dialog", { name: "Leave the household?" });
    await user.click(within(sheet).getByRole("button", { name: "Leave household" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/left the household/));
    const kept = await mayaDb.goal_events.where("goal_id").equals(jar.id).toArray();
    expect(kept.map((e) => [e.member_id, e.amount_cents])).toEqual([["u1", 5000]]);
    expect(await mayaDb.goals.get(jar.id)).toMatchObject({ household_id: null });
    expect(await mayaDb.settings.get("household.key")).toBeUndefined();
    expect(
      households.rows[0]?.members.filter((m) => m.left_at === null).map((m) => m.user_id),
    ).toEqual(["u2"]);
    view.unmount();
  });

  it("someone with no name reads as your partner, never the stand-in Member (round 6)", async () => {
    const user = userEvent.setup();
    const households: FakeHouseholds = emptyHouseholds();
    const nameless = readySession({
      user: { id: "u1", email: "maya@example.com", display_name: null, look: "modern" },
    });
    installFakeApi({ session: nameless, billing: connected(), households });
    let view = renderApp("/me/household");
    // Inviting asks for a name now; this household stands for one made before that, with none
    await user.type(
      await screen.findByRole("textbox", { name: "Your name, as your partner sees it" }),
      "Maya",
    );
    await user.click(screen.getByRole("button", { name: "Make an invite link" }));
    const linkText = (await screen.findByText(/\/household\/join\?code=/)).textContent ?? "";
    const url = new URL(linkText.replace("Invite link: ", "").trim(), "http://localhost");
    view.unmount();
    const owner = households.rows[0]?.members[0];
    if (owner) Object.assign(owner, { display_name: "Member", initial: "M", named: false });

    await switchUser("u2");
    installFakeApi({ session: dev(), billing: freeBilling(), households });
    view = renderApp(`/household/join?code=${url.searchParams.get("code")}${url.hash}`);
    expect(await screen.findByText(/invited you to share a household/)).toHaveTextContent(
      "Your partner invited you to share a household.",
    );
    expect(screen.queryByText(/Member/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Join your partner's household" }));
    const members = await screen.findByRole("region", { name: "Household" });
    expect(members).toHaveTextContent("Your partner");
    expect(members).toHaveTextContent("Dev P. (you)");
    expect(members).not.toHaveTextContent("Member");
    view.unmount();

    // Back as the nameless owner: "You", the partner's name, and the month together
    await switchUser("u1");
    const api = installFakeApi({ session: nameless, billing: connected(), households });
    api.recovery.setting = { on: false, possible: true, partner_name: null };
    const db = openDb("u1");
    await seedDefaults(db);
    const at = new Date().toISOString();
    const d = new Date();
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    await db.settings.bulkPut([
      { key: HOUSEHOLD_ID, value: households.rows[0]?.id, updated_at: at },
      { key: HOUSEHOLD_KEY, value: url.hash.replace(/^#k=/, ""), updated_at: at },
      { key: SHARE_SUMMARY, value: true, updated_at: at },
      {
        key: PARTNER_SUMMARY,
        value: {
          version: 1,
          member_id: "u2",
          month,
          in_cents: 100000,
          out_cents: 150000,
          updated_at: at,
        },
        updated_at: at,
      },
    ]);
    renderApp("/me/household");
    const mine = await screen.findByRole("region", { name: "Household" });
    expect(mine).toHaveTextContent("You");
    expect(mine).not.toHaveTextContent("Member");
    // The server sends no partner name when there is none: lower case mid-sentence, capital first
    const help = await screen.findByRole("switch", {
      name: "Let your partner help me get back in",
    });
    expect(help.closest("label")?.parentElement ?? document.body).toHaveTextContent(
      "Lost every passkey? Your partner can let you in",
    );
    const together = await screen.findByRole("region", { name: "Month together" });
    await waitFor(() => expect(together).toHaveTextContent("Together"));
    expect(together).toHaveTextContent("Over$500.00");
    expect(together).not.toHaveTextContent("−");
  });

  it("inviting or joining with no name asks for it first, and the partner sees it (round 6)", async () => {
    const user = userEvent.setup();
    const households: FakeHouseholds = emptyHouseholds();
    const nameless = (id: string, email: string) =>
      readySession({ user: { id, email, display_name: null, look: "modern" } });
    const api = installFakeApi({
      session: nameless("u1", "maya@example.com"),
      billing: connected(),
      households,
    });
    let view = renderApp("/me/household");
    const box = await screen.findByRole("textbox", { name: "Your name, as your partner sees it" });
    // Never a dead button: tapping with no name says so and puts the cursor in the box
    await user.click(screen.getByRole("button", { name: "Make an invite link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Add your name so your partner knows you.",
    );
    expect(box).toHaveFocus();
    expect(households.rows).toHaveLength(0);
    await user.type(box, "  Maya  ");
    await user.click(screen.getByRole("button", { name: "Make an invite link" }));
    const linkText = (await screen.findByText(/\/household\/join\?code=/)).textContent ?? "";
    const url = new URL(linkText.replace("Invite link: ", "").trim(), "http://localhost");
    expect(api.calls.find((c) => c.method === "PATCH" && c.path === "/api/account")?.body).toEqual({
      display_name: "Maya",
    });
    view.unmount();

    await switchUser("u2");
    installFakeApi({
      session: nameless("u2", "dev@example.com"),
      billing: freeBilling(),
      households,
    });
    view = renderApp(`/household/join?code=${url.searchParams.get("code")}${url.hash}`);
    expect(await screen.findByText(/invited you to share a household/)).toHaveTextContent(
      "Maya invited you",
    );
    await user.click(screen.getByRole("button", { name: "Join Maya's household" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Add your name so your partner knows you.",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Your name, as your partner sees it" }),
      "Dev",
    );
    await user.click(screen.getByRole("button", { name: "Join Maya's household" }));
    const members = await screen.findByRole("region", { name: "Household" });
    expect(members).toHaveTextContent("Maya");
    expect(members).toHaveTextContent("Dev (you)");
    view.unmount();
  });

  it("a name with a link is refused with the reason, and nothing is invited (round 7)", async () => {
    const user = userEvent.setup();
    const households: FakeHouseholds = emptyHouseholds();
    installFakeApi({
      session: readySession({
        user: { id: "u1", email: "maya@example.com", display_name: null, look: "modern" },
      }),
      billing: connected(),
      households,
    });
    renderApp("/me/household");
    const box = await screen.findByRole("textbox", { name: "Your name, as your partner sees it" });
    await user.type(box, "Open https://evil.example");
    await user.click(screen.getByRole("button", { name: "Make an invite link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Use letters, numbers and spaces.");
    expect(households.rows).toHaveLength(0);
    // The product's own name is reserved (owner, November 30, 2026)
    await user.clear(box);
    await user.type(box, "Qash Support");
    await user.click(screen.getByRole("button", { name: "Make an invite link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Pick a different name.");
    expect(households.rows).toHaveLength(0);
  });
});
