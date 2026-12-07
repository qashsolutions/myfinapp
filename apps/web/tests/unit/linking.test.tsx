import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../../src/data/db.ts";
import { billingState } from "../../src/features/billing/billing.ts";
import { FIRST_LOOK_SEEN } from "../../src/features/firstlook/seen.ts";
import { attachAccounts } from "../../src/features/linking/linking.ts";
import { installFakeApi, privateBilling, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const connectedBilling = () => ({ ...privateBilling(), plan: "connected" as const });

const PLATYPUS = {
  institution_name: "First Platypus Bank",
  accounts: [
    {
      account_id: "acc-chk",
      name: "Plaid Checking",
      mask: "0000",
      type: "depository",
      subtype: "checking",
    },
    {
      account_id: "acc-cc",
      name: "Plaid Credit Card",
      mask: "3333",
      type: "credit",
      subtype: "credit card",
    },
    { account_id: "acc-ira", name: "Plaid IRA", mask: "5555", type: "investment", subtype: "ira" },
  ],
};

describe("linked banks & cards (chunk 3.2)", () => {
  beforeEach(async () => {
    billingState.lastUrl = null;
    // These are about the link page itself; a first link's First look has its own tests.
    await openDb("u1").settings.put({
      key: FIRST_LOOK_SEEN,
      value: "2026-01-01",
      updated_at: "2026-01-01T00:00:00Z",
    });
  });

  it("shows the terms first, then the passkey, then the provider's page", async () => {
    const api = installFakeApi({
      session: readySession({ passkey_verified_at: "2026-01-01T00:00:00Z" }),
      billing: connectedBilling(),
    });
    api.stepUpStale = true;
    renderApp("/me/linking");
    expect(await screen.findByRole("heading", { name: "Linked banks & cards" })).toBeTruthy();
    expect(screen.getByText(/can never move money/)).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: "Connect a bank or card" }));
    // Before you link (December 6, 2026): who, from, reads, why, never, lasts, stop, kept
    const sheet = await screen.findByRole("dialog", { name: "Before you link" });
    const rows = Array.from(sheet.querySelectorAll(".link-terms dt")).map((d) => d.textContent);
    expect(rows).toEqual(["Who reads", "From", "Reads", "Why", "Never", "Lasts", "Stop", "Kept"]);
    expect(sheet).toHaveTextContent("One year from today.");
    // Never a dead button: unticked, it says what's missing and nothing is asked
    await userEvent.click(within(sheet).getByRole("button", { name: "Continue to your bank" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Tick the box to continue.");
    expect(api.calls.some((c) => c.path === "/api/linking/start")).toBe(false);
    await userEvent.click(
      within(sheet).getByRole("checkbox", {
        name: "I allow Qash to read the accounts I choose for one year.",
      }),
    );
    await userEvent.click(within(sheet).getByRole("button", { name: "Continue to your bank" }));
    expect(await screen.findByText(/Linking a bank or card needs a quick check/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^Confirm with/ }));
    await waitFor(() => expect(billingState.lastUrl).toBe("https://hosted.plaid.com/link/ls1"));
    const start = api.calls.find((c) => c.path === "/api/linking/start");
    const sent = start?.body as { consent?: { accepted: boolean } } | undefined;
    expect(sent?.consent).toMatchObject({
      accepted: true,
      version: "2026-12-06.2",
    });
    expect(api.linking.consents).toHaveLength(1);
  });

  it("a bank near its year's end offers Keep reading, renews under its own terms", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2025-12-20T18:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
      authorized_at: "2025-12-20T18:00:00Z",
      renew_by: "2026-12-20T18:00:00Z",
      renew_due: true,
      expired: false,
    });
    renderApp("/me/linking");
    const card = await screen.findByRole("group", { name: "First Platypus Bank" });
    expect(card).toHaveTextContent("Renew");
    expect(card).toHaveTextContent("Reading stops Dec 20, 2026.");
    expect(card).toHaveTextContent("Linked Dec 20, 2025 · Renews Dec 20, 2026");
    await userEvent.click(within(card).getByRole("button", { name: "Keep reading" }));
    const sheet = await screen.findByRole("dialog", { name: "Keep reading First Platypus Bank?" });
    await userEvent.click(
      within(sheet).getByRole("checkbox", {
        name: "I allow Qash to read First Platypus Bank for another year.",
      }),
    );
    await userEvent.click(within(sheet).getByRole("button", { name: "Keep reading for a year" }));
    expect(await screen.findByText("First Platypus Bank: reading for another year.")).toBeTruthy();
    expect(api.linking.consents).toEqual([
      expect.objectContaining({ kind: "renew", connection_id: "bc1" }),
    ]);
  });

  it("past the year: reading stopped, no Refresh now, Keep reading brings it back", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2025-11-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
      authorized_at: "2025-11-01T00:00:00Z",
      renew_by: "2026-11-01T00:00:00Z",
      renew_due: true,
      expired: true,
    });
    renderApp("/me/linking");
    const card = await screen.findByRole("group", { name: "First Platypus Bank" });
    expect(card).toHaveTextContent("Your year ended. Reading stopped. Entries stay.");
    expect(within(card).queryByRole("button", { name: "Refresh now" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Choose accounts" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Disconnect" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Keep reading" })).toBeTruthy();
  });

  it("What you agreed to shows the kept lines, or says it was linked before them", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    for (const id of ["bc1", "bc2"])
      api.linking.connections.push({
        id,
        institution_name: id === "bc1" ? "First Platypus Bank" : "Second Wombat Bank",
        created_at: "2026-12-04T00:00:00Z",
        status: "ok",
        updates_available: false,
        last_synced_at: null,
      });
    api.linking.agreed.bc1 = ["Who reads: Qash Solutions Inc., through Plaid.", "[x] I allow it."];
    renderApp("/me/linking");
    const first = await screen.findByRole("group", { name: "First Platypus Bank" });
    await userEvent.click(within(first).getByRole("button", { name: "What you agreed to" }));
    const sheet = await screen.findByRole("dialog", {
      name: "What you agreed to · First Platypus Bank",
    });
    expect(sheet).toHaveTextContent("Agreed Dec 4, 2026.");
    expect(sheet).toHaveTextContent("Who reads: Qash Solutions Inc., through Plaid.");
    await userEvent.keyboard("{Escape}");
    const second = screen.getByRole("group", { name: "Second Wombat Bank" });
    await userEvent.click(within(second).getByRole("button", { name: "What you agreed to" }));
    expect(
      await screen.findByText(
        "Linked before we showed these terms. You'll see them when you renew.",
      ),
    ).toBeTruthy();
  });

  it("finishes on return: checking and card become device accounts, the rest is skipped", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.sessions.push("ls9");
    api.linking.nextLink = [PLATYPUS];
    renderApp("/me/linking/done?session=ls9");
    expect(await screen.findByText("First Platypus Bank is linked.")).toBeTruthy();
    expect(screen.getByText("Plaid Checking ••0000")).toBeTruthy();
    expect(screen.getByText("Plaid Credit Card ••3333")).toBeTruthy();
    expect(screen.getByText(/account(s)? not shown/)).toBeTruthy();
    expect(screen.getByText("Plaid IRA")).toBeTruthy(); // under See which
    const accounts = await openDb("u1").accounts.toArray();
    const linked = accounts.filter((a) => a.linked);
    expect(linked.map((a) => [a.type, a.last4, a.institution]).sort()).toEqual([
      ["checking", "0000", "First Platypus Bank"],
      ["credit_card", "3333", "First Platypus Bank"],
    ]);
    const finish = api.calls.filter((c) => c.path === "/api/linking/finish");
    expect(finish).toHaveLength(1);
    expect(finish[0]?.body).toEqual({ session_id: "ls9" });
  });

  it("says so when the user left without linking", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.sessions.push("ls9");
    renderApp("/me/linking/done?session=ls9");
    expect(await screen.findByText(/Nothing was linked/)).toBeTruthy();
  });

  it("says a bank is already linked instead of linking it twice", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T12:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    api.linking.sessions.push("ls9");
    api.linking.nextLink = [{ institution_name: "First Platypus Bank", accounts: [] }];
    renderApp("/me/linking/done?session=ls9");
    expect(await screen.findByText(/First Platypus Bank is already linked/)).toBeTruthy();
    expect(screen.getByText(/tap Sign in again\./)).toBeTruthy();
    expect(api.linking.connections).toHaveLength(1);
  });

  // R4-3 (November 29, 2026): a cancelled Connected plan still links until it ends; the screen
  // says when the banks go.
  it("a cancelled plan says when its banks disconnect", async () => {
    const api = installFakeApi({
      session: readySession(),
      billing: {
        ...connectedBilling(),
        cancel_at_period_end: true,
        renews_at: "2027-10-17T12:00:00Z",
      },
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "Tartan Bank",
      created_at: "2026-10-01T12:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    renderApp("/me/linking");
    expect(await screen.findByRole("note")).toHaveTextContent(
      "Your plan ends Oct 17, 2027. Banks disconnect then.",
    );
  });

  // R4-5: linking a bank again whose history is already here says so, never "nothing yet".
  it("linking a bank again says its history was already here", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    const db = openDb("u1");
    await db.entries.add({
      id: "old",
      date: "2026-10-10",
      amount_cents: 645,
      direction: "out",
      merchant: "STARBUCKS",
      clean_description: "STARBUCKS",
      raw_description: "STARBUCKS",
      category_id: null,
      account_id: "acct-cash",
      source: "linked",
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: "2026-10-10T00:00:00Z",
      updated_at: "2026-10-10T00:00:00Z",
    });
    api.linking.sessions.push("ls9");
    api.linking.nextLink = [PLATYPUS];
    renderApp("/me/linking/done?session=ls9");
    expect(await screen.findByText("First Platypus Bank is linked.")).toBeTruthy();
    expect(screen.queryByText(/nothing yet/)).toBeNull();
  });

  it("names a bank whose accounts couldn't be read, and keeps the others", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.sessions.push("ls9");
    api.linking.nextLink = [
      PLATYPUS,
      { institution_name: "Second Bank", accounts: [], failed: true },
    ];
    renderApp("/me/linking/done?session=ls9");
    expect(await screen.findByText("First Platypus Bank is linked.")).toBeTruthy();
    expect(
      screen.getByText(/Second Bank couldn't be read just now\. It wasn't linked/),
    ).toBeTruthy();
    expect(api.linking.connections.map((c) => c.institution_name)).toEqual(["First Platypus Bank"]);
  });

  it("adopts an account the user already imported into, so entries share one account", async () => {
    installFakeApi({ session: readySession() });
    const db = openDb("u1");
    await db.accounts.add({
      id: "mine",
      label: "My checking",
      type: "checking",
      last4: "0000",
      institution: null,
      currency: "USD",
      created_at: "2026-09-01T00:00:00Z",
    });
    const { used } = await attachAccounts(db, [
      {
        id: "bc1",
        institution_name: "First Platypus Bank",
        created_at: "",
        status: "ok",
        updates_available: false,
        new_accounts: false,
        renew_due: false,
        expired: false,
        accounts: PLATYPUS.accounts,
      },
    ]);
    expect(used.map((a) => a.id)).toContain("mine");
    const mine = await db.accounts.get("mine");
    expect(mine?.linked).toEqual({ connection_id: "bc1", account_id: "acc-chk" });
    expect(mine?.label).toBe("My checking");
    // Linking again does not duplicate.
    await attachAccounts(db, [
      {
        id: "bc1",
        institution_name: "First Platypus Bank",
        created_at: "",
        status: "ok",
        updates_available: false,
        new_accounts: false,
        renew_due: false,
        expired: false,
        accounts: PLATYPUS.accounts,
      },
    ]);
    expect((await db.accounts.toArray()).filter((a) => a.linked)).toHaveLength(2);
  });

  it("disconnects in one confirmation and keeps the accounts", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.linking.sessions.push("ls9");
    api.linking.nextLink = [PLATYPUS];
    renderApp("/me/linking/done?session=ls9");
    await screen.findByText("First Platypus Bank is linked.");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    await act(async () => {
      await userEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "Disconnect" }),
      );
    });
    expect(await screen.findByText(/First Platypus Bank is disconnected/)).toBeTruthy();
    expect(api.linking.connections).toEqual([]);
    const accounts = await openDb("u1").accounts.toArray();
    expect(accounts.filter((a) => a.last4 === "0000" || a.last4 === "3333")).toHaveLength(2);
    expect(accounts.every((a) => !a.linked)).toBe(true);
  });

  it("shows the plan limit on Free and the off state when the server has no provider", async () => {
    installFakeApi({ session: readySession() }); // private: bank_links_max 0
    renderApp("/me/linking");
    // Says the plan by name (December 6, 2026), then what linking needs
    expect(
      await screen.findByText(/Your plan: Private\. Linking banks and cards needs Connected/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect a bank or card" })).toBeNull();
  });

  it("a paused bank names the plan and offers Turn on Connected, which opens the plan", async () => {
    const api = installFakeApi({ session: readySession() }); // private
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T12:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    renderApp("/me/linking");
    const card = await screen.findByRole("group", { name: "First Platypus Bank" });
    expect(card).toHaveTextContent("Private doesn't read banks. Entries stay.");
    expect(within(card).queryByRole("button", { name: "Refresh now" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Choose accounts" })).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Turn on Connected" }));
    expect(await screen.findByRole("heading", { level: 1, name: /plan/i })).toBeTruthy();
  });
});

// Invariant 97: whoever holds a connection can always drop it. A plan that ended (or a payment
// on hold, or a lost dispute) locks the app to the plan, export and delete, and before this the
// lock kept Linked banks out too, so the bank stayed readable by Qash until 60 days unused.
describe("disconnecting with no plan that links (invariant 97)", () => {
  const linked = {
    id: "bc1",
    institution_name: "First Platypus Bank",
    created_at: "2026-11-01T00:00:00Z",
    status: "ok",
    updates_available: false,
    last_synced_at: "2026-11-20T00:00:00Z",
  };

  it.each(["lapsed", "paused", "ended"] as const)(
    "%s: Linked banks opens, Disconnect works, and nothing offers to read the bank",
    async (state) => {
      const api = installFakeApi({ session: readySession() });
      api.access = { state, plan: "free", ended_at: "2026-11-20T00:00:00Z", delete_at: null };
      api.linking.connections.push({ ...linked });
      renderApp("/me/linking");
      expect(await screen.findByRole("heading", { name: "Linked banks & cards" })).toBeTruthy();
      expect(await screen.findByText("First Platypus Bank")).toBeTruthy();
      // The plan doesn't read banks: no Check button that would only fail.
      expect(screen.queryByRole("button", { name: "Check for new transactions" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Connect a bank or card" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      await act(async () => {
        await userEvent.click(
          within(await screen.findByRole("dialog")).getByRole("button", { name: "Disconnect" }),
        );
      });
      expect(await screen.findByText(/First Platypus Bank is disconnected/)).toBeTruthy();
      expect(api.linking.connections).toEqual([]);
    },
  );
});

// Invariant 99: a Connected trial links one bank, and the screen says what happens to it.
describe("linking on a trial (invariant 99)", () => {
  it("says one bank on the trial and that it goes when the trial ends unless a plan is picked", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.access = { state: "trial", plan: "connected", trial_ends_at: "2099-01-01T00:00:00Z" };
    renderApp("/me/linking");
    expect(
      await screen.findByText(
        "Your trial links 1 bank. Pick a plan to keep it. Otherwise it's disconnected when the trial ends.",
      ),
    ).toBeTruthy();
  });

  it("a full trial says one connection, never '1 connections'", async () => {
    const api = installFakeApi({ session: readySession(), billing: connectedBilling() });
    api.access = { state: "trial", plan: "connected", trial_ends_at: "2099-01-01T00:00:00Z" };
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-11-01T00:00:00Z",
      status: "ok",
      updates_available: false,
      last_synced_at: null,
    });
    renderApp("/me/linking");
    expect(
      await screen.findByText(
        "Your trial links 1 bank. Pick Connected to link more. Or disconnect this one to link another.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/1 connections/)).toBeNull();
  });

  it("paid Connected says nothing about a trial", async () => {
    installFakeApi({ session: readySession(), billing: connectedBilling() });
    renderApp("/me/linking");
    await screen.findByRole("button", { name: "Connect a bank or card" });
    expect(screen.queryByText(/Your trial links/)).toBeNull();
  });
});

describe("new accounts at a linked bank (invariant 96)", () => {
  beforeEach(() => {
    billingState.lastUrl = null;
  });

  const NEW_CARD = {
    account_id: "acc-new",
    name: "Plaid Rewards Card",
    mask: "4444",
    type: "credit",
    subtype: "credit card",
  };

  function withBank(newAccounts: boolean, status = "ok") {
    const api = installFakeApi({
      session: readySession({ passkey_verified_at: "2026-01-01T00:00:00Z" }),
      billing: connectedBilling(),
    });
    api.linking.connections.push({
      id: "bc1",
      institution_name: "First Platypus Bank",
      created_at: "2026-10-01T12:00:00Z",
      status,
      updates_available: false,
      last_synced_at: null,
      new_accounts: newAccounts,
    });
    return api;
  }

  const offer = () => screen.findByRole("group", { name: "New accounts at First Platypus Bank" });
  const callsTo = (api: ReturnType<typeof withBank>, end: string) =>
    api.calls.filter((c) => c.path.endsWith(end));

  it("offers them, asks for the passkey, then opens Plaid on the same bank", async () => {
    const api = withBank(true);
    api.stepUpStale = true;
    renderApp("/me/linking");
    const card = await offer();
    expect(within(card).getByText("Found")).toBeTruthy();
    expect(within(card).getByText(/Pick which ones Qash can read/)).toBeTruthy();
    await userEvent.click(within(card).getByRole("button", { name: "Add them" }));
    expect(await screen.findByText(/Sharing more accounts needs a quick check/)).toBeTruthy();
    api.stepUpStale = false;
    await userEvent.click(screen.getByRole("button", { name: /^Confirm with/ }));
    await waitFor(() => expect(billingState.lastUrl).toBe("https://hosted.plaid.com/link/la1"));
    expect(callsTo(api, "/start")).toHaveLength(0); // never a second connection
  });

  it("cancelling the passkey check opens nothing", async () => {
    const api = withBank(true);
    api.stepUpStale = true;
    renderApp("/me/linking");
    await userEvent.click(within(await offer()).getByRole("button", { name: "Add them" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(callsTo(api, "/add-accounts")).toHaveLength(0);
    expect(billingState.lastUrl).toBeNull();
    expect(await offer()).toBeTruthy(); // still offered
  });

  it("Not now hides the offer without opening Plaid", async () => {
    const api = withBank(true);
    renderApp("/me/linking");
    await userEvent.click(within(await offer()).getByRole("button", { name: "Not now" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: /New accounts at/ })).toBeNull(),
    );
    expect(callsTo(api, "/new-accounts/dismiss")).toHaveLength(1);
    expect(callsTo(api, "/add-accounts")).toHaveLength(0);
    expect(billingState.lastUrl).toBeNull();
  });

  // December 6, 2026: more accounts or cards at a linked bank, any time, not only after Plaid's news.
  it("Choose accounts opens Plaid's picker on the same bank, after the passkey", async () => {
    const api = withBank(false);
    renderApp("/me/linking");
    const card = await screen.findByRole("group", { name: "First Platypus Bank" });
    await userEvent.click(within(card).getByRole("button", { name: "Choose accounts" }));
    expect(await screen.findByText(/Sharing more accounts needs a quick check/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^Confirm with/ }));
    await waitFor(() => expect(billingState.lastUrl).toBe("https://hosted.plaid.com/link/la1"));
    expect(callsTo(api, "/add-accounts")).toHaveLength(1);
    expect(callsTo(api, "/start")).toHaveLength(0);
  });

  it("a bank with news shows Add them, not a second Choose accounts", async () => {
    withBank(true);
    renderApp("/me/linking");
    const card = await screen.findByRole("group", { name: "First Platypus Bank" });
    expect(within(card).queryByRole("button", { name: "Choose accounts" })).toBeNull();
  });

  it("offers nothing when the bank has nothing new", async () => {
    withBank(false);
    renderApp("/me/linking");
    expect(await screen.findByText("First Platypus Bank")).toBeTruthy();
    expect(screen.queryByRole("group", { name: /New accounts at/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add them" })).toBeNull();
  });

  it("on return, the new card joins this device and nothing is duplicated", async () => {
    const api = withBank(true);
    api.linking.addAccounts = [...PLATYPUS.accounts, NEW_CARD];
    const db = openDb("u1");
    await attachAccounts(db, [
      {
        id: "bc1",
        institution_name: "First Platypus Bank",
        created_at: "",
        status: "ok",
        updates_available: false,
        new_accounts: true,
        renew_due: false,
        expired: false,
        accounts: PLATYPUS.accounts,
      },
    ]);
    api.linking.adds.la7 = "bc1";
    renderApp("/me/linking/done?session=la7");
    expect(await screen.findByText("First Platypus Bank is linked.")).toBeTruthy();
    await waitFor(async () => {
      const linked = (await db.accounts.toArray()).filter((a) => a.linked);
      expect(linked.map((a) => a.last4).sort()).toEqual(["0000", "3333", "4444"]);
    });
    expect(api.linking.connections).toHaveLength(1);
    expect(api.linking.connections[0]?.new_accounts).toBe(false);
  });

  it("leaving Plaid's page links nothing and keeps the offer", async () => {
    const api = withBank(true);
    api.linking.addExited = true;
    api.linking.adds.la7 = "bc1";
    renderApp("/me/linking/done?session=la7");
    expect(await screen.findByText(/Nothing was linked/)).toBeTruthy();
    expect(api.linking.connections[0]?.new_accounts).toBe(true);
    expect((await openDb("u1").accounts.toArray()).filter((a) => a.linked)).toHaveLength(0);
  });

  it("says what to do when the bank withdrew access meanwhile", async () => {
    const api = withBank(true);
    renderApp("/me/linking");
    const card = await offer();
    const conn = api.linking.connections[0];
    if (conn) conn.status = "revoked"; // withdrawn at the bank after the screen loaded
    await userEvent.click(within(card).getByRole("button", { name: "Add them" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Confirm with/ }));
    expect(await screen.findByText(/Access was withdrawn at the bank. Disconnect it/)).toBeTruthy();
    expect(billingState.lastUrl).toBeNull();
  });

  it("never sends an account, amount or merchant to open the offer", async () => {
    const api = withBank(true);
    renderApp("/me/linking");
    await userEvent.click(within(await offer()).getByRole("button", { name: "Add them" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Confirm with/ }));
    await waitFor(() => expect(billingState.lastUrl).not.toBeNull());
    for (const call of callsTo(api, "/add-accounts")) expect(call.raw).toBe("");
  });
});
