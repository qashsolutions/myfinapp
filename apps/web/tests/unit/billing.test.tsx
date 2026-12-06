import { readFileSync } from "node:fs";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { billingState } from "../../src/features/billing/billing.ts";
import { FREE_ENTITLEMENTS, resetEntitlements } from "../../src/features/billing/entitlements.ts";
import { BILLING_LINES } from "../../src/features/billing/PlanScreen.tsx";
import { createGoal } from "../../src/features/goals/useGoals.ts";
import {
  type FakeBilling,
  fakeMember,
  foundingBilling,
  freeBilling,
  installFakeApi,
  ME,
  mayasGroup,
  privateBilling,
  readySession,
} from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

async function seedGoals(n: number): Promise<string[]> {
  const db = openDb("u1");
  await seedDefaults(db);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    vi.setSystemTime(new Date(TODAY.getTime() + i * 60_000)); // made one after the other
    const goal = await createGoal(db, {
      kind: "save",
      title: `Jar ${i + 1}`,
      target_cents: 50000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-01",
      end_date: "2027-03-01",
      baseline_cents: null,
      group_id: null,
    });
    ids.push(goal.id);
  }
  return ids;
}

async function agree(user: ReturnType<typeof userEvent.setup>, line: string) {
  const sheet = await screen.findByRole("dialog", { name: "Before you subscribe" });
  await user.click(within(sheet).getByRole("checkbox", { name: line }));
  await user.click(within(sheet).getByRole("button", { name: "Continue to secure payment" }));
}

describe("Plans & billing", () => {
  it("How billing works is folded, one short plain line a fact", async () => {
    // Owner, November 30, 2026: fold it, every fact kept, 6 to 8 words a line
    const user = userEvent.setup();
    installFakeApi({ session: readySession(), billing: freeBilling() });
    renderApp("/me/plan");
    const summary = await screen.findByText("How billing works", { selector: "summary" });
    const fold = summary.closest("details") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    await user.click(summary);
    expect(fold.open).toBe(true);
    expect(within(fold).getAllByRole("listitem")).toHaveLength(BILLING_LINES.length);
    for (const line of BILLING_LINES) expect(line.split(" ").length).toBeLessThanOrEqual(8);
    // The facts that matter most are all still there
    expect(fold).toHaveTextContent("Cancelling refunds nothing.");
    expect(fold).toHaveTextContent("Card fee: 2.9% plus 30¢.");
    expect(fold).toHaveTextContent("Bank account fee: 0.8%, up to $5.");
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    billingState.lastUrl = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the sheets show the server's lines and send them back unchanged", async () => {
    // Invariant: consent wording has one source, the server (October 28, 2026). Whatever it
    // says is what the sheet shows and what goes back; the app never writes or edits a line.
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession(), billing: freeBilling() });
    const fake = globalThis.fetch;
    const words = {
      version: "2026-12-06",
      points: [
        { icon: "price", text: "Words only the server wrote." },
        { icon: null, text: "A second line, also the server's." },
      ],
      lines: ["Words only the server wrote.", "A second line, also the server's."],
      agreement: "I agree to exactly these words.",
    };
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (new URL(request.url).pathname === "/api/billing/consent/purchase") {
        await fake(request); // recorded like any call
        return new Response(JSON.stringify(words), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return fake(request);
    };
    renderApp("/me/plan");
    const priv = await screen.findByRole("article", { name: "Private" });
    await user.click(within(priv).getByRole("button", { name: "Choose Private" }));
    const sheet = await screen.findByRole("dialog", { name: "Before you subscribe" });
    expect(
      within(sheet)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Words only the server wrote.", "A second line, also the server's."]);
    expect(sheet).not.toHaveTextContent("today, then every year");
    await user.click(within(sheet).getByRole("checkbox", { name: words.agreement }));
    await user.click(within(sheet).getByRole("button", { name: "Continue to secure payment" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === "/api/billing/checkout")?.body).toMatchObject({
        consent: {
          version: words.version,
          lines: words.lines,
          agreement: words.agreement,
          accepted: true,
        },
      }),
    );
    // The fake server did not write these words, so it refuses them, as the real one would.
    expect(
      await screen.findByText(
        "The terms changed since you opened them. Choose the plan again to see them.",
      ),
    ).toBeInTheDocument();
    expect(billingState.lastUrl).toBeNull();
  });

  it("the Free fallback on the device matches plans.yaml", () => {
    const yaml = readFileSync(
      `${process.cwd()}/../../services/api/app/rules_server/plans.yaml`,
      "utf8",
    );
    const free = yaml.split("\n  free:\n")[1]?.split("\n  private:\n")[0] ?? "";
    const value = (key: string) => free.match(new RegExp(`${key}: ([^\\n#]+)`))?.[1]?.trim();
    expect(value("goals_active_max")).toBe(String(FREE_ENTITLEMENTS.goals_active_max));
    expect(value("statement_accounts_max")).toBe(String(FREE_ENTITLEMENTS.statement_accounts_max));
    expect(value("groups_create")).toBe(String(FREE_ENTITLEMENTS.groups_create));
    expect(value("groups_join_max")).toBe(String(FREE_ENTITLEMENTS.groups_join_max));
    expect(value("bank_links_max")).toBe(String(FREE_ENTITLEMENTS.bank_links_max));
    expect(value("backup")).toBe(String(FREE_ENTITLEMENTS.backup));
    expect(value("household")).toBe(String(FREE_ENTITLEMENTS.household));
    expect(value("import_files_max")).toBe(String(FREE_ENTITLEMENTS.import_files_max));
    expect(value("import_file_mb")).toBe(String(FREE_ENTITLEMENTS.import_file_mb));
    expect(value("import_batch_mb")).toBe(String(FREE_ENTITLEMENTS.import_batch_mb));
  });

  // Invariant 100: a failed renewal keeps the plan for 14 days at most; the screen says until when.
  it("a failed renewal says to update the card and the date the plan stops", async () => {
    installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), status: "past_due", past_due_until: "2026-12-12T15:00:00Z" },
    });
    renderApp("/me/plan");
    const current = await screen.findByRole("region", { name: "Current plan" });
    expect(current).toHaveTextContent("payment failed, update your card by Dec 12, 2026");
  });

  it("Free: prices, the period picker and Checkout for Private after a passkey check", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession(), billing: freeBilling() });
    renderApp("/me/plan");
    expect(await screen.findByRole("heading", { level: 1, name: "Your plan" })).toBeInTheDocument();
    const current = await screen.findByRole("region", { name: "Current plan" });
    expect(current).toHaveTextContent("Free");
    expect(current).toHaveTextContent(
      "2 jars and goals · 1 statement account · join 1 challenge at a time",
    );
    expect(screen.getByRole("radio", { name: "Yearly · save up to 44%" })).toBeChecked();
    const priv = screen.getByRole("article", { name: "Private" });
    expect(priv).toHaveTextContent("$20.00 a year");
    expect(priv).toHaveTextContent("$1.67 a month, billed yearly");
    expect(priv).not.toHaveTextContent("Most popular"); // nothing backs it yet (December 5, 2026)
    expect(screen.getByRole("article", { name: "Connected" })).toHaveTextContent(
      "$65.00 a year$5.42 a month, billed yearly",
    );
    const founding = screen.getByRole("article", { name: "Founding member" });
    expect(founding).toHaveTextContent("$150.00 once · 4 years of Connected");
    // The value right under the price (owner, October 14, 2026).
    expect(founding).toHaveTextContent("42% savings vs the annual Connected plan");
    expect(founding).toHaveTextContent("Save $110 over 4 years · one payment, no renewal");
    expect(founding).toHaveTextContent("147 of 250 places left");
    expect(screen.queryByText("Receipts & invoices")).not.toBeInTheDocument();
    expect(screen.getByText("Cancel here in the app, any time.")).toBeInTheDocument();
    // What every plan promises, above the plans; Connected says its bank data isn't kept
    // (owner, November 24, 2026).
    const every = screen.getByRole("region", { name: "On every plan" });
    for (const promise of ["No AI", "No ads, no analytics", "We can't see your money", "Read-only"])
      expect(within(every).getByText(promise)).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Connected" })).toHaveTextContent(
      "Linked securely through Plaid. Only the last 4 digits reach your device. Nothing is kept.",
    );
    expect(priv).not.toHaveTextContent("through Plaid");

    await user.click(within(priv).getByRole("button", { name: "Choose Private" }));
    // Before you subscribe: the terms are read and ticked before the payment page.
    const sheet = await screen.findByRole("dialog", { name: "Before you subscribe" });
    expect(sheet).toHaveTextContent("$20.00 today, then every year.");
    expect(sheet).toHaveTextContent("Renews automatically each year until you cancel.");
    const pay = within(sheet).getByRole("button", { name: "Continue to secure payment" });
    expect(pay).toBeDisabled();
    expect(api.calls.some((c) => c.path === "/api/billing/checkout")).toBe(false);
    await user.click(within(sheet).getByRole("checkbox"));
    await user.click(pay);
    await waitFor(() => expect(billingState.lastUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//));
    // Something on screen while Stripe's page loads (owner, November 24, 2026).
    expect(screen.getByText("Opening Stripe's secure payment page…")).toBeInTheDocument();
    // The server gets what was read and ticked, to keep as the record of consent.
    expect(api.calls.find((c) => c.path === "/api/billing/checkout")?.body).toEqual({
      plan: "private",
      interval: "yearly",
      consent: {
        version: "2026-12-06",
        lines: [
          "$20.00 today, then every year.",
          "Renews automatically each year until you cancel.",
          "Yearly costs less than 12 monthly payments ($36.00) only if you stay the year.",
          "Cancel any time in Me → Plan. It runs to the end of the paid year; nothing is refunded.",
          "Switch up any time for the difference. Switch down from 30 days in; the rest becomes credit.",
          "Delete your account early: the months used, this one included, cost the monthly price ($3.00); the rest of the year comes back, less Stripe's fee.",
          "A card from a US bank (Visa, Mastercard, Amex, Discover) or a US bank account.",
          "Paid through Stripe. We never see your card or bank details.",
          "A bank payment takes up to 4 business days; your plan starts then.",
        ],
        agreement:
          "I understand my plan renews every year until I cancel, cancelling refunds nothing, and deleting my account early charges the months used at the monthly price.",
        // The device's zone: the server wrote the lines' dates on this calendar.
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        accepted: true,
      },
    });
    // The lines came from the server for this offer (October 28, 2026).
    expect(api.calls.find((c) => c.path === "/api/billing/consent/purchase")?.url).toMatch(
      /plan=private&interval=yearly/,
    );

    await user.click(screen.getByRole("radio", { name: "Monthly" }));
    expect(priv).toHaveTextContent("$3.00 a month");
    await user.click(within(priv).getByRole("button", { name: "Choose Private" }));
    await agree(user, "I understand my plan renews every month until I cancel.");
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.path === "/api/billing/checkout").at(-1)?.body,
      ).toMatchObject({
        plan: "private",
        interval: "monthly",
      }),
    );
    await user.click(within(founding).getByRole("button", { name: "Become a Founding member" }));
    await agree(user, "I understand this is one payment for the whole term, and it doesn't renew.");
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.path === "/api/billing/checkout").at(-1)?.body,
      ).toMatchObject({
        plan: "founding",
        interval: null,
      }),
    );
    // Me shows the plan row
  });

  it("once all 250 Founding places are taken, the offer says so and can't be bought", async () => {
    const api = installFakeApi({ session: readySession() });
    api.foundingLeft = 0;
    renderApp("/me/plan");
    const founding = await screen.findByRole("article", { name: "Founding member" });
    expect(founding).toHaveTextContent("0 of 250 places left");
    expect(within(founding).getByRole("button", { name: "All places taken" })).toBeDisabled();
  });

  it("Private yearly: the renewal line, the portal for receipts, cancel and keep in the app", async () => {
    const user = userEvent.setup();
    // refund_cents: what deleting would pay back.
    const api = installFakeApi({
      session: readySession(),
      billing: {
        ...privateBilling(),
        refund_cents: 1966,
        history: [
          {
            kind: "subscribed",
            plan: "connected",
            interval: "monthly",
            amount_cents: 999,
            until: null,
            at: "2025-11-02T14:00:00Z",
          },
          {
            kind: "trial_started",
            plan: "private",
            interval: null,
            amount_cents: null,
            until: null,
            at: "2026-08-20T14:00:00Z",
          },
          {
            kind: "subscribed",
            plan: "private",
            interval: "yearly",
            amount_cents: 2388,
            until: null,
            at: "2026-10-09T15:30:00Z",
          },
        ],
      },
    });
    renderApp("/me/account");
    const row = await screen.findByRole("link", { name: /Private · yearly/ });
    expect(row).toHaveTextContent("Renews Oct 9, 2027 · $20.00");
    await user.click(row);
    expect(await screen.findByRole("heading", { level: 1, name: "Your plan" })).toBeInTheDocument();
    const current = await screen.findByRole("region", { name: "Current plan" });
    expect(current).toHaveTextContent("Private · yearly");
    expect(current).toHaveTextContent("$20.00 a year · renews Oct 9, 2027");
    expect(current).toHaveTextContent(
      "4 jars and goals · unlimited statement accounts · start and join challenges",
    );
    expect(screen.getByText("Switch to monthly")).toBeInTheDocument();
    expect(
      screen.getByText("$3.00 a month · the rest of this year becomes credit"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("article", { name: "Private" })).getByRole("button", {
        name: "Current plan",
      }),
    ).toBeDisabled();

    await user.click(screen.getByText("Receipts & invoices"));
    await waitFor(() => expect(billingState.lastUrl).toMatch(/^https:\/\/billing\.stripe\.com\//));
    expect(api.calls.some((c) => c.method === "POST" && c.path === "/api/billing/portal")).toBe(
      true,
    );
    billingState.lastUrl = null;

    await user.click(screen.getByText("Cancel plan"));
    const sheet = await screen.findByRole("dialog", { name: "If you cancel" });
    expect(sheet).toHaveTextContent("Stays onPrivate runs until Oct 9, 2027.");
    expect(sheet).toHaveTextContent("No chargesNothing more is billed after that.");
    expect(sheet).toHaveTextContent("7-day graceThen subscribe again or download your data.");
    expect(sheet).toHaveTextContent(
      "Then deletedAccount and data go; leftover credit is refunded.",
    );
    expect(sheet).toHaveTextContent(
      /Want money back\?Delete your account instead: \$[\d.,]+ back\./,
    );
    // Nothing cancels until the box is ticked (owner decision, October 18, 2026); the red
    // button stays tappable and says what's missing (never a dead button).
    await user.click(within(sheet).getByRole("button", { name: "Cancel plan" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Tick the box above to cancel.");
    expect(within(sheet).getByLabelText("I have read and understood these terms.")).toHaveFocus();
    expect(api.calls.some((c) => c.path === "/api/billing/cancel")).toBe(false);
    expect(within(sheet).getByRole("button", { name: "Cancel plan" })).toHaveClass(
      "sk-btn--danger",
    );
    expect(within(sheet).getByRole("button", { name: "Keep Private" })).toHaveClass(
      "sk-btn--secondary",
    );
    await user.click(within(sheet).getByRole("button", { name: "Keep Private" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "If you cancel" })).not.toBeInTheDocument(),
    );
    expect(billingState.lastUrl).toBeNull();

    await user.click(screen.getByText("Cancel plan"));
    const again = await screen.findByRole("dialog", { name: "If you cancel" });
    expect(within(again).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(within(again).getByLabelText("I have read and understood these terms."));
    await user.click(within(again).getByRole("button", { name: "Cancel plan" }));
    // Cancelled in the app, no Stripe page: the plan runs to the end of the paid year.
    expect(
      await screen.findByText(
        "Cancelled. Private stays on until Oct 9, 2027. Renew before then to keep your data.",
      ),
    ).toBeInTheDocument();
    expect(billingState.lastUrl).toBeNull();
    const cancelled = api.calls.find(
      (c) => c.method === "POST" && c.path === "/api/billing/cancel",
    );
    expect(cancelled?.body).toMatchObject({
      consent: {
        accepted: true,
        agreement: "I have read and understood these terms.",
        lines: expect.arrayContaining(["Stays on: Private runs until Oct 9, 2027."]),
      },
    });
    expect(await screen.findByRole("region", { name: "Current plan" })).toHaveTextContent(
      "$20.00 a year · ends Oct 9, 2027; renew to keep your data",
    );
    // The plan's own card says when it ends and keeps it in one tap (owner, November 24, 2026).
    const ending = screen.getByRole("article", { name: "Private" });
    expect(within(ending).getByText("Current")).toBeInTheDocument();
    expect(
      within(ending).getByText("Cancels on Oct 9, 2027. You won't be charged again."),
    ).toBeInTheDocument();
    expect(within(ending).getByRole("button", { name: "Keep Private" })).toBeEnabled();

    // Plan history, newest first (owner decision, October 18, 2026).
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Plan history" }))
          .getAllByRole("listitem")
          .map((li) => li.querySelector("strong")?.textContent),
      ).toEqual([
        "Cancelled",
        "Subscribed to Private yearly",
        "Free trial started",
        "Subscribed to Connected monthly", // 2025, folded
      ]),
    );
    const history = screen.getByRole("region", { name: "Plan history" });
    // Earlier years fold under their own line; the latest year is open.
    expect(screen.getByText("2026 · 3 changes").closest("details")).toHaveAttribute("open");
    expect(screen.getByText("2025 · 1 change").closest("details")).not.toHaveAttribute("open");
    expect(history).toHaveTextContent("Runs until Oct 9, 2027");
    expect(history).toHaveTextContent("$23.88 a year"); // what was paid then

    expect(screen.getByText("Keep my plan")).toBeInTheDocument();
    await user.click(within(ending).getByRole("button", { name: "Keep Private" }));
    expect(
      await screen.findByText("Kept. Private renews on Oct 9, 2027 as usual."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole("article", { name: "Private" })).queryByText(/^Cancels on/),
      ).toBeNull(),
    );
    expect(
      within(screen.getByRole("article", { name: "Private" })).getByText("Current"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Plan history" })).getAllByRole("listitem")[0],
      ).toHaveTextContent("KeptPrivate yearly renews as usual"),
    );
    expect(screen.getByText("Cancel plan")).toBeInTheDocument();
  });

  it("Private yearly → Connected: the difference now; down again waits 30 days, then credit", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    renderApp("/me/plan");
    const connected = await screen.findByRole("article", { name: "Connected" });
    await user.click(within(connected).getByRole("button", { name: "Choose Connected" }));
    // A switch on the same subscription: never a second Checkout.
    const sheet = await screen.findByRole("dialog", { name: "Change your plan" });
    // The email's rows, label beside value (December 6, 2026)
    const rows = Object.fromEntries(
      Array.from(sheet.querySelectorAll(".change-rows > div")).map((r) => [
        r.querySelector("dt")?.textContent,
        r.querySelector("dd")?.textContent,
      ]),
    );
    expect(rows.Was).toBe("Private · yearly");
    expect(rows.Now).toBe("Connected · yearly, starts now");
    expect(rows.Today).toBe("$5.12: Connected less what's left of Private.");
    expect(rows.Then).toBe("$65.00 a year");
    expect(rows.Renews).toBe("Every year until you cancel.");
    expect(rows.Later).toBe("Switching down again opens in 30 days.");
    expect(sheet).toHaveTextContent(
      "Delete your account early: the months used, this one included, cost the monthly price ($7.00); the rest of the year comes back, less Stripe's fee.",
    );
    const pay = within(sheet).getByRole("button", { name: "Pay $5.12 and switch" });
    expect(pay).toBeDisabled();
    await user.click(
      within(sheet).getByRole("checkbox", {
        name: "I understand my plan renews every year until I cancel, cancelling refunds nothing, and deleting my account early charges the months used at the monthly price.",
      }),
    );
    await user.click(pay);
    expect(await screen.findByText("You're now on Connected · yearly.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === "/api/billing/checkout")).toBe(false);
    const sent = api.calls.find((c) => c.path === "/api/billing/change")?.body as Record<
      string,
      unknown
    >;
    expect(sent).toMatchObject({
      plan: "connected",
      interval: "yearly",
      proration_date: 1_792_000_000,
    });
    expect(sent.consent).toMatchObject({ accepted: true });
    expect((sent.consent as { lines: string[] }).lines).toContain(
      "If you leave: Delete your account early: the months used, this one included, cost the monthly price ($7.00); the rest of the year comes back, less Stripe's fee.",
    );

    // Just switched: down is held for 30 days (no hopping); the button says from when and why.
    const privateCard = await screen.findByRole("article", { name: "Private" });
    const later = await within(privateCard).findByRole("button", {
      name: /^Switch to Private from /,
    });
    await user.click(later);
    const why = await screen.findByRole("dialog", { name: /^Switch to Private from / });
    expect(why).toHaveTextContent("You lose nothing by waiting.");
    expect(why).toHaveTextContent("Keep Connected until then; unused time becomes credit.");
    expect(api.calls.filter((c) => c.path === "/api/billing/change/preview")).toHaveLength(1);
    await user.click(within(why).getByRole("button", { name: "Got it" }));
    expect(screen.getByText("Switch to monthly").closest("li")).toHaveTextContent(
      /Available from /,
    );
  });

  it("Connected yearly → Private: at once, the rest becomes credit, banks disconnect", async () => {
    const user = userEvent.setup();
    installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected", disconnects_banks: true },
    });
    renderApp("/me/plan");
    const privateCard = await screen.findByRole("article", { name: "Private" });
    await user.click(within(privateCard).getByRole("button", { name: "Choose Private" }));
    const sheet = await screen.findByRole("dialog", { name: "Change your plan" });
    expect(sheet).toHaveTextContent("Nothing charged. $71.99 credit pays your next bills.");
    expect(sheet).toHaveTextContent("Private · yearly, starts now");
    expect(sheet).toHaveTextContent(
      "Private doesn't link banks: yours are disconnected now. Accounts and entries stay.",
    );
    await user.click(
      within(sheet).getByRole("checkbox", {
        name: "I understand my plan renews every year until I cancel, cancelling refunds nothing, and deleting my account early charges the months used at the monthly price.",
      }),
    );
    await user.click(within(sheet).getByRole("button", { name: "Switch now" }));
    expect(
      await screen.findByText(
        "You're now on Private · yearly. $71.99 credit goes to your next bills.",
      ),
    ).toBeInTheDocument();
    const current = await screen.findByRole("region", { name: "Current plan" });
    await waitFor(() =>
      expect(current).toHaveTextContent("$71.99 credit, used for your next bills"),
    );
  });

  it("tester tools: only an admin sees them, and switches plans for free", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    const first = renderApp("/me/plan");
    await screen.findByRole("region", { name: "Current plan" });
    expect(screen.queryByRole("region", { name: "Tester tools" })).not.toBeInTheDocument();
    first.unmount();

    const api = installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), tester: true },
    });
    renderApp("/me/plan");
    const tools = await screen.findByRole("region", { name: "Tester tools" });
    await user.click(within(tools).getByRole("button", { name: "Connected" }));
    expect(
      await screen.findByText("Testing as Connected. Nothing is charged."),
    ).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === "/api/billing/tester")?.body).toEqual({
      plan: "connected",
    });
    const current = screen.getByRole("region", { name: "Current plan" });
    await waitFor(() => expect(current).toHaveTextContent("Testing for free: not billed."));
    await user.click(within(tools).getByRole("button", { name: "Back to my real plan" }));
    expect(await screen.findByText("Back to your real plan: Private.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === "/api/billing/checkout")).toBe(false);
  });

  it("Delete account shows the refund before anything is deleted", async () => {
    installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected", refund_cents: 5500 },
    });
    renderApp("/me/delete");
    const card = await screen.findByRole("region", { name: "Your refund" });
    expect(within(card).getByRole("status")).toHaveTextContent("$55.00");
    expect(card).toHaveTextContent("Back to your card, not as credit.");
    expect(card).toHaveTextContent("This month is kept, through Nov 9, 2026.");
    expect(card).toHaveTextContent(
      "Months used cost the monthly price. This month counts as used. The rest comes back",
    );
    expect(card).toHaveTextContent("$56.95 unused − $1.95 Stripe card fee = $55.00");
    expect(card).toHaveTextContent("Stripe keeps its fee: 2.9% + 30¢. It comes off the refund.");
  });

  it("Delete account names the bank and its fee when the plan was paid by bank", async () => {
    installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected", refund_cents: 5500, paid_by_bank: true },
    });
    renderApp("/me/delete");
    const card = await screen.findByRole("region", { name: "Your refund" });
    expect(card).toHaveTextContent("Back to your bank account, not as credit.");
    expect(card).toHaveTextContent("Stripe bank fee");
    expect(card).toHaveTextContent("Stripe keeps its fee: 0.8%, at most $5.00.");
    expect(card).not.toHaveTextContent("card fee");
  });

  // Invariant 61 (October 29, 2026): each refund case says only what is true of it.
  const refundCard = async (billing: Partial<FakeBilling>) => {
    installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected", ...billing },
    });
    renderApp("/me/delete");
    return screen.findByRole("region", { name: "Your refund" });
  };

  it("a first bank payment still clearing: all of it, no fee, no credit, no month kept", async () => {
    const card = await refundCard({
      refund_cents: 6500,
      refund_kind: "clearing",
      paid_by_bank: true,
    });
    expect(within(card).getByRole("status")).toHaveTextContent("$65.00");
    expect(card).toHaveTextContent("All of it, once your bank payment clears.");
    expect(card).not.toHaveTextContent(/fee comes off the refund|Stripe bank fee|card fee/);
    expect(card).not.toHaveTextContent(/credit/i);
    expect(card).not.toHaveTextContent("This month is kept");
    expect(card).toHaveTextContent("and no fee");
  });

  it("a clearing refund names the bank account even when the method reads as card", async () => {
    const card = await refundCard({ refund_cents: 6500, refund_kind: "clearing" });
    expect(card).toHaveTextContent("bank account you used");
    expect(card).not.toHaveTextContent(/card/);
  });

  it("a monthly plan's refund is its credit, and says so without 'not as credit'", async () => {
    const card = await refundCard({ refund_cents: 3854, refund_kind: "credit" });
    expect(card).toHaveTextContent("Your credit goes back to your card.");
    expect(card).toHaveTextContent("You get back the credit on your account.");
    expect(card).toHaveTextContent("$40.49 credit − $1.95 Stripe card fee = $38.54");
    expect(card).not.toHaveTextContent(/not as credit|yearly|rest of the year/);
  });

  it("Founding's refund is the rest of its term, with the card fee", async () => {
    const card = await refundCard({ refund_cents: 10_500, refund_kind: "founding" });
    expect(card).toHaveTextContent("Unused Founding time comes back");
    expect(card).toHaveTextContent("Stripe card fee");
    expect(card).not.toHaveTextContent(/yearly|rest of the year|credit on your account/);
  });

  it("nothing to refund (a disputed payment, or no paid plan) shows no refund card", async () => {
    installFakeApi({
      session: readySession(),
      billing: { ...privateBilling(), plan: "connected", refund_cents: 0 },
    });
    renderApp("/me/delete");
    await screen.findByRole("heading", { name: "Delete account" });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Your refund" })).not.toBeInTheDocument(),
    );
  });

  it("an inbox that may not buy again is told so and how to reach us", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession(), billing: freeBilling(), purchaseBlocked: true });
    renderApp("/me/plan");
    const priv = await screen.findByRole("article", { name: "Private" });
    await user.click(within(priv).getByRole("button", { name: "Choose Private" }));
    const sheet = await screen.findByRole("dialog", { name: "Before you subscribe" });
    await user.click(within(sheet).getByRole("checkbox"));
    await user.click(within(sheet).getByRole("button", { name: "Continue to secure payment" }));
    expect(
      await screen.findByText(/We can't take new payments on this account\. Write to support@/),
    ).toBeInTheDocument();
    expect(billingState.lastUrl).toBeNull();
  });

  it("subscribed: Founding asks to cancel first rather than charging twice", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    renderApp("/me/plan");
    const founding = await screen.findByRole("article", { name: "Founding member" });
    await user.click(within(founding).getByRole("button", { name: "Become a Founding member" }));
    await agree(user, "I understand this is one payment for the whole term, and it doesn't renew.");
    expect(
      await screen.findByText(/To go Founding, cancel your current plan first/),
    ).toBeInTheDocument();
    expect(billingState.lastUrl).toBeNull();
  });

  it("a bank payment still clearing: on its way, and nothing else can be bought meanwhile", async () => {
    installFakeApi({
      session: readySession(),
      billing: { ...freeBilling(), payment_pending: true },
    });
    renderApp("/me/plan");
    expect(await screen.findByText("Your bank payment is on its way")).toBeInTheDocument();
    for (const name of ["Private", "Connected"]) {
      const card = screen.getByRole("article", { name });
      expect(within(card).getByRole("button", { name: `Choose ${name}` })).toBeDisabled();
    }
    const founding = screen.getByRole("article", { name: "Founding member" });
    expect(
      within(founding).getByRole("button", { name: "Become a Founding member" }),
    ).toBeDisabled();
  });

  it("a purchase refused for a card from outside the US says why and lets them choose again", async () => {
    // Invariant 75: the plan never started and the payment came back; the picker stays open.
    resetEntitlements();
    installFakeApi({
      session: readySession(),
      billing: { ...freeBilling(), foreign_card_refused: true },
    });
    renderApp("/me/plan");
    expect(await screen.findByText("Your plan didn't start")).toBeInTheDocument();
    expect(screen.getByText(/issued outside the US/)).toBeInTheDocument();
    expect(screen.queryByText(/\$/, { selector: ".plan-alert p" })).toBeNull();
    for (const name of ["Private", "Connected"]) {
      const card = screen.getByRole("article", { name });
      expect(within(card).getByRole("button", { name: `Choose ${name}` })).toBeEnabled();
    }
  });

  it("after a plan ends, receipts and invoices are still one tap away", async () => {
    const user = userEvent.setup();
    resetEntitlements();
    const api = installFakeApi({
      session: readySession(),
      billing: { ...freeBilling(), has_customer: true },
    });
    api.access = { state: "lapsed", plan: "free", delete_at: "2026-10-20T00:00:00Z" };
    renderApp("/me/plan");
    const receipts = await screen.findByRole("list", { name: "Receipts" });
    await user.click(within(receipts).getByRole("button", { name: /Receipts & invoices/ }));
    await waitFor(() =>
      expect(billingState.lastUrl).toBe("https://billing.stripe.com/p/session/test"),
    );
  });

  it("Founding member: four years of Connected, no renewal, nothing to buy", async () => {
    installFakeApi({ session: readySession(), billing: foundingBilling() });
    renderApp("/me/plan");
    const current = await screen.findByRole("region", { name: "Current plan" });
    expect(current).toHaveTextContent("Founding member");
    expect(current).toHaveTextContent(
      "$150.00 once · Connected until Oct 10, 2030 · doesn't renew",
    );
    expect(current).toHaveTextContent("10 jars and goals");
    expect(screen.queryByRole("button", { name: /Choose/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Become a Founding member" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Pick a plan before your term ends/)).toBeInTheDocument();
  });

  it("Free caps jars at 2: a third is refused, and after a downgrade the newest extra is read-only", async () => {
    const user = userEvent.setup();
    const ids = await seedGoals(3); // as if made on Private, then downgraded
    installFakeApi({ session: readySession(), billing: freeBilling() });
    renderApp("/goals");
    await screen.findByRole("navigation", { name: "Primary" });
    const usage = await screen.findByText("Using 3 of 2 on your plan");
    expect(usage.closest(".jar-usage")).toHaveTextContent("See plans");

    await user.click(screen.getByRole("link", { name: "+ New" }));
    await screen.findByRole("heading", { level: 1, name: "New goal" });
    await user.click(screen.getByRole("button", { name: "Create jar" }));
    const limit = await screen.findByRole("status", { name: "Plan limit" });
    expect(limit).toHaveTextContent(
      "You have 3 of 2 jars and goals. Move a finished one to your templates.",
    );
    expect(within(limit).getByRole("link", { name: "See plans" })).toHaveAttribute(
      "href",
      "/me/plan",
    );
    expect(await openDb("u1").goals.count()).toBe(3);

    await user.click(screen.getByRole("link", { name: "Back" }));
    await user.click(await screen.findByRole("link", { name: /Jar 3/ }));
    await screen.findByRole("heading", { level: 1, name: "Jar 3" });
    expect(await screen.findByRole("status", { name: "Plan limit" })).toHaveTextContent(
      "Read-only",
    );
    expect(
      screen.queryByRole("region", { name: "Log money you set aside" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove/ })).toBeInTheDocument();
    // Read-only means nothing changes it: no pausing and no moving money out (invariant 90).
    expect(screen.queryByRole("button", { name: "Pause jar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move money" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Back" }));
    await user.click(await screen.findByRole("link", { name: /Jar 1/ }));
    await screen.findByRole("heading", { level: 1, name: "Jar 1" });
    expect(screen.getByRole("region", { name: "Log money you set aside" })).toBeInTheDocument();
    expect(ids).toHaveLength(3);
  });

  it("Free: statements for one account, challenges joined one at a time and never started", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    const cash = (await db.accounts.toArray())[0];
    if (!cash) throw new Error("no default account");
    await db.statement_imports.add({
      id: "imp-1",
      account_id: cash.id,
      format: "csv",
      template_key: null,
      file_name: "october.csv",
      period_start: null,
      period_end: null,
      ending_balance_cents: null,
      rows_found: 3,
      rows_added: 3,
      rows_skipped: 0,
      file_key: null,
      status: "done",
      created_at: "2026-10-01T10:00:00Z",
    });
    const mine = { ...mayasGroup(), id: "g-mine", invite_code: "STK-M1NE" };
    mine.members.push(fakeMember(ME, "Nia", 2000));
    const api = installFakeApi({
      session: readySession({
        user: { id: ME, email: "nia@example.com", display_name: "Nia", look: "modern" },
      }),
      billing: freeBilling(),
      groups: [mine, mayasGroup()],
    });

    renderApp("/import");
    await screen.findByRole("heading", { level: 1, name: "Import a statement" });
    const limit = await screen.findByRole("status", { name: "Plan limit" });
    expect(limit).toHaveTextContent("Your plan reads 1 account. You use 1.");
    expect(screen.queryByRole("button", { name: "+ New account" })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Cash/ })).toBeEnabled();

    await user.click(screen.getByRole("link", { name: "Goals" }));
    await user.click(await screen.findByRole("radio", { name: "Challenges" }));
    expect(await screen.findByText(/Starting one needs Private or Connected/)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Start a challenge" }));
    await screen.findByRole("heading", { level: 1, name: "Start a challenge" });
    expect(screen.getByRole("button", { name: "Start challenge" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Plan limit" })).toHaveTextContent(
      "needs Private or Connected",
    );

    await user.click(screen.getByRole("link", { name: "Back" }));
    await user.click(await screen.findByRole("radio", { name: "Challenges" }));
    await user.click(await screen.findByRole("link", { name: "Join with a code" }));
    await user.type(await screen.findByLabelText("Invite code"), "4f9q");
    await screen.findByRole("region", { name: "Group" });
    await user.click(screen.getByRole("button", { name: 'Join as "Nia"' }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your plan joins one challenge at a time.",
    );
    expect(api.calls.filter((c) => c.path === "/api/groups/join")).toHaveLength(1);
  });
});
