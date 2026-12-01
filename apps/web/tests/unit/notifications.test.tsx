import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { PUSH_STEP_TIMEOUT_MS, subscribeToPush } from "../../src/pwa/pushSubscribe.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-10T12:00:00");

function fakePushBrowser() {
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    toJSON: () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: "p", auth: "a" },
    }),
    unsubscribe: async () => true,
  };
  // Like a browser: once subscribed, it holds the subscription.
  let held: typeof subscription | null = null;
  const pushManager = {
    getSubscription: vi.fn(async () => held),
    subscribe: vi.fn(async () => {
      held = subscription;
      return subscription;
    }),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    value: { ready: Promise.resolve({ pushManager }) },
    configurable: true,
  });
  Object.defineProperty(window, "PushManager", {
    value: function PushManager() {},
    configurable: true,
  });
  Object.defineProperty(window, "Notification", {
    value: { requestPermission: vi.fn(async () => "granted") },
    configurable: true,
  });
  return { pushManager, subscription };
}

describe("Notifications", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets low balance, milestones and group activity wait for one daily summary", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    renderApp("/me/notifications");
    const item = await screen.findByText("Milestone reached", { selector: ".sk-row__label" });
    const row = item.closest("li") as HTMLElement;
    expect(row).toHaveTextContent("When a jar hits a milestone · as it happens");
    // Options open in a sheet; the row keeps its summary line (November 30, 2026)
    await user.click(within(row).getByRole("button", { name: "Milestone reached options" }));
    const sheet = await screen.findByRole("dialog", { name: "Milestone reached" });
    const options = within(sheet).getByRole("group", { name: "Milestone reached options" });
    expect(within(options).getByRole("radio", { name: "As it happens" })).toBeChecked();
    await user.click(within(options).getByRole("radio", { name: "One daily summary" }));
    await waitFor(() =>
      expect(row).toHaveTextContent("When a jar hits a milestone · one summary daily at 7:00 pm"),
    );
    const time = within(options).getByLabelText("Summary time");
    await user.clear(time);
    await user.type(time, "18:30");
    await user.tab();
    await waitFor(() => expect(row).toHaveTextContent("one summary daily at 6:30 pm"));
    const puts = api.calls.filter(
      (c) => c.method === "PUT" && c.path === "/api/notifications/settings",
    );
    expect(puts.map((c) => c.body)).toEqual([
      { prefs: { milestone_reached: { delivery: "daily" } } },
      { prefs: { milestone_reached: { time_of_day: "18:30" } } },
    ]);
    // Bills keep their own timing; only the three event alerts offer the summary
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const bills = screen
      .getByText("Upcoming expense", { selector: ".sk-row__label" })
      .closest("li") as HTMLElement;
    await user.click(within(bills).getByRole("button", { name: "Upcoming expense options" }));
    const billSheet = await screen.findByRole("dialog", { name: "Upcoming expense" });
    expect(billSheet).toHaveTextContent("Days before");
    expect(within(billSheet).queryByRole("radio", { name: "One daily summary" })).toBeNull();
  });

  it("shows every type with its switch, saves changes, and turns push on after the explainer", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    const browser = fakePushBrowser();
    renderApp("/me/notifications");
    await screen.findByRole("navigation", { name: "Primary" });
    const list = await screen.findByRole("list", { name: "Alert types" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    // The growing-debt alert has its own switch, on by default (November 30, 2026)
    expect(within(list).getByRole("switch", { name: "Card balance growing alerts" })).toBeChecked();
    expect(within(list).getByRole("switch", { name: "Group activity alerts" })).not.toBeChecked();
    await user.click(within(list).getByRole("switch", { name: "Group activity alerts" }));
    await waitFor(() =>
      expect(within(list).getByRole("switch", { name: "Group activity alerts" })).toBeChecked(),
    );
    expect(
      api.calls.find((c) => c.method === "PUT" && c.path === "/api/notifications/settings")?.body,
    ).toEqual({ prefs: { group_activity: { enabled: true } } });
    // An off type has no Options; How often is three rows, each with its own sheet
    expect(
      within(list).queryByRole("button", { name: "Card balance growing options" }),
    ).not.toBeNull();
    await user.click(within(list).getByRole("switch", { name: "Group activity alerts" }));
    await waitFor(() =>
      expect(within(list).queryByRole("button", { name: "Group activity options" })).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "Change most per day" }));
    const most = await screen.findByRole("dialog", { name: "Most alerts a day" });
    await user.click(within(most).getByRole("radio", { name: "5" }));
    await waitFor(() =>
      expect(screen.getByText("5 · extras go in one summary")).toBeInTheDocument(),
    );
    await user.click(within(most).getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Pause all alerts" }));
    const pause = await screen.findByRole("dialog", { name: "Pause all alerts" });
    await user.click(within(pause).getByRole("button", { name: "1 week" }));
    await waitFor(() => expect(screen.getAllByText(/Paused until/).length).toBeGreaterThan(0));
    expect(screen.getByRole("region", { name: "Push" })).toBeInTheDocument();
    expect(screen.getByText("Security alerts are always on")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Turn on notifications" }));
    const sheet = await screen.findByRole("dialog", { name: "Stay on track" });
    expect(sheet).toHaveTextContent("No spam, no marketing");
    await user.click(within(sheet).getByRole("button", { name: "Turn on notifications" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Notifications are on."),
    );
    expect(browser.pushManager.subscribe).toHaveBeenCalledTimes(1);
    const posted = api.calls.find(
      (c) => c.method === "POST" && c.path === "/api/notifications/push",
    )?.body as Record<string, unknown>;
    expect(posted).toMatchObject({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: "p", auth: "a" },
    });
    expect(Object.keys(posted).sort()).toEqual(["endpoint", "keys", "user_agent"]);
    await waitFor(() => expect(screen.getByText(/Push is on/)).toBeInTheDocument());
  });

  async function openPrompt(user: ReturnType<typeof userEvent.setup>) {
    renderApp("/me/notifications");
    await screen.findByRole("list", { name: "Alert types" });
    await user.click(screen.getByRole("button", { name: "Turn on notifications" }));
    return screen.findByRole("dialog", { name: "Stay on track" });
  }

  it("a private window's refusal says what happened and what to try (invariant 63)", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    const browser = fakePushBrowser();
    // Chrome's private window: the permission is already "denied" and nothing is ever asked.
    Object.defineProperty(window, "Notification", {
      value: { permission: "denied", requestPermission: vi.fn(async () => "denied") },
      configurable: true,
    });
    const sheet = await openPrompt(user);
    await user.click(within(sheet).getByRole("button", { name: "Turn on notifications" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "This browser didn't allow notifications. Private windows can't get them. Try a normal window, or check site settings.",
    );
    // Nothing another tap could change: no spinner, no disabled button, a way out.
    expect(within(sheet).queryByRole("button", { name: /Turn on|Try again/ })).toBeNull();
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled();
    expect(api.calls.filter((c) => c.path === "/api/notifications/push")).toEqual([]);
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent("Private windows can't get them");
  });

  it("the browser's Allow question has no time limit; only the technical steps do (owner, October 29, 2026)", async () => {
    installFakeApi({ session: readySession() });
    const browser = fakePushBrowser();
    vi.useFakeTimers(); // every timer, so a 15-second limit would fire
    let answer: (v: string) => void = () => {};
    Object.defineProperty(window, "Notification", {
      value: {
        permission: "default",
        requestPermission: vi.fn(() => new Promise<string>((r) => (answer = r))),
      },
      configurable: true,
    });
    const outcome = subscribeToPush();
    await vi.advanceTimersByTimeAsync(60_000); // the person takes a minute to decide
    answer("granted");
    await vi.advanceTimersByTimeAsync(0);
    await expect(outcome).resolves.toBe("subscribed");
    expect(browser.pushManager.subscribe).toHaveBeenCalledTimes(1);

    // A push service that never answers is given up on after 15 seconds.
    browser.pushManager.getSubscription.mockResolvedValue(null);
    browser.pushManager.subscribe.mockImplementation(() => new Promise(() => {}));
    Object.defineProperty(window, "Notification", {
      value: { permission: "granted", requestPermission: vi.fn(async () => "granted") },
      configurable: true,
    });
    const stuck = subscribeToPush();
    await vi.advanceTimersByTimeAsync(PUSH_STEP_TIMEOUT_MS);
    await expect(stuck).resolves.toBe("push_failed");
  });

  it("a push service that throws, then answers, ends in a message and a working Try again (invariant 63)", async () => {
    const user = userEvent.setup();
    installFakeApi({ session: readySession() });
    const browser = fakePushBrowser();
    browser.pushManager.subscribe.mockRejectedValueOnce(
      new DOMException("Registration failed - push service not available", "AbortError"),
    );
    const sheet = await openPrompt(user);
    await user.click(within(sheet).getByRole("button", { name: "Turn on notifications" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "The browser's push service didn't answer.",
    );
    const again = within(sheet).getByRole("button", { name: "Try again" });
    expect(again).toBeEnabled();
    await user.click(again);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent("Notifications are on.");
  });

  it("answering Block (or a private window answering it unasked), and going offline before the device is saved, each say so (invariant 63)", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    fakePushBrowser();
    const ask = vi.fn(async () => "denied");
    Object.defineProperty(window, "Notification", {
      value: { permission: "default", requestPermission: ask },
      configurable: true,
    });
    const sheet = await openPrompt(user);
    await user.click(within(sheet).getByRole("button", { name: "Turn on notifications" }));
    // Chrome's private window answers Block itself, without showing the question
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "This site's notifications are blocked. Allow them in the browser's site settings. Private windows can't get them.",
    );
    expect(ask).toHaveBeenCalledTimes(1);
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    Object.defineProperty(window, "Notification", {
      value: { permission: "default", requestPermission: vi.fn(async () => "granted") },
      configurable: true,
    });
    await user.click(screen.getByRole("button", { name: "Turn on notifications" }));
    const again = await screen.findByRole("dialog", { name: "Stay on track" });
    api.offline = true;
    await user.click(within(again).getByRole("button", { name: "Turn on notifications" }));
    expect(await within(again).findByRole("alert")).toHaveTextContent(
      "You're offline. Try again when connected.",
    );
    expect(within(again).getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("lets the weekly recap arrive by push, email or both", async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ session: readySession() });
    renderApp("/me/notifications");
    const list = await screen.findByRole("list", { name: "Alert types" });
    const row = within(list).getByText("Weekly recap").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Sundays 9:00 am · push");
    await user.click(within(row).getByRole("button", { name: "Weekly recap options" }));
    const sheet = await screen.findByRole("dialog", { name: "Weekly recap" });
    const options = within(sheet).getByRole("group", { name: "Weekly recap options" });
    await user.click(within(options).getByRole("radio", { name: "Email" }));
    await waitFor(() => expect(row).toHaveTextContent("Sundays 9:00 am · email"));
    expect(
      api.calls.find((c) => c.method === "PUT" && c.path === "/api/notifications/settings")?.body,
    ).toEqual({ prefs: { weekly_recap: { channel: "email" } } });
    await user.click(within(options).getByRole("radio", { name: "Both" }));
    await waitFor(() => expect(row).toHaveTextContent("Sundays 9:00 am · push and email"));
    expect(options).toHaveTextContent("The email has a link, never your numbers.");
  });

  it("registers the device's schedule as dates, types and keys only", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 210000,
      source: "statement",
      created_at: "2026-10-05T00:00:00Z",
    });
    await db.recurring_series.add({
      id: "rent",
      payee: "RENT",
      label: "Rent",
      kind: "bill",
      expected_cents: 165000,
      interval: "monthly",
      next_date: "2026-10-25",
      status: "confirmed",
      source: "manual",
      account_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    });
    const api = installFakeApi({ session: readySession() });
    renderApp("/insights");
    await screen.findByRole("navigation", { name: "Primary" });
    await waitFor(
      () =>
        expect(api.calls.some((c) => c.method === "PUT" && c.path === "/api/alerts/schedule")).toBe(
          true,
        ),
      { timeout: 4000 },
    );
    const body = api.calls.find((c) => c.method === "PUT" && c.path === "/api/alerts/schedule")
      ?.body as { items: Array<Record<string, unknown>> };
    const rent = body.items.find((i) => i.dedupe_key === "upcoming:rent:2026-10-25");
    expect(rent).toBeDefined();
    expect(Object.keys(rent as object).sort()).toEqual(["dedupe_key", "due_at", "type"]);
    expect(rent?.type).toBe("upcoming_expense");
    expect(new Date(String(rent?.due_at)).toISOString()).toBe(
      new Date(2026, 9, 22, 9, 0).toISOString(),
    );
    expect(body.items.find((i) => i.dedupe_key === "recap:2026-10-11")).toBeDefined();
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/cents|Rent|merchant|1650/);
    expectNoAmountInKeys(body.items);
  });

  it("sends no shortfall alert while pay is unknown", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 210000,
      source: "statement",
      created_at: "2026-10-05T00:00:00Z",
    });
    await db.recurring_series.add({
      id: "rent",
      payee: "RENT",
      label: "Rent",
      kind: "bill",
      expected_cents: 345600,
      interval: "monthly",
      next_date: "2026-10-25",
      status: "confirmed",
      source: "manual",
      account_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    });
    const api = installFakeApi({ session: readySession() });
    renderApp("/insights");
    await screen.findByRole("navigation", { name: "Primary" });
    const sent = () =>
      api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule");
    await waitFor(() => expect(sent().length).toBeGreaterThan(0), { timeout: 4000 });
    const body = sent().at(-1)?.body as { items: Array<Record<string, unknown>> } | undefined;
    const items = body?.items ?? [];
    expect(items.filter((i) => i.type === "shortfall_risk")).toEqual([]);
  });

  it("keys a shortfall by its date and a tag, never the amount", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 210000,
      source: "statement",
      created_at: "2026-10-05T00:00:00Z",
    });
    await db.recurring_series.add({
      id: "rent",
      payee: "RENT",
      label: "Rent",
      kind: "bill",
      expected_cents: 345600,
      interval: "monthly",
      next_date: "2026-10-25",
      status: "confirmed",
      source: "manual",
      account_id: null,
      created_at: "2026-10-01T00:00:00Z",
      updated_at: "2026-10-01T00:00:00Z",
    });
    // Pay is known (a small monthly paycheck after the dip): only then is a dip a shortfall.
    await db.settings.put({
      key: "pay",
      value: {
        amount_cents: 1000,
        frequency: "monthly",
        next_payday: "2026-11-15",
        monthly_cents: 1000,
        days: [15],
      },
      updated_at: "2026-10-01T00:00:00Z",
    });
    const api = installFakeApi({ session: readySession() });
    renderApp("/insights");
    await screen.findByRole("navigation", { name: "Primary" });
    const shortfallKeys = () =>
      (
        api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
          ?.body as { items: Array<Record<string, unknown>> } | undefined
      )?.items.filter((i) => i.type === "shortfall_risk") ?? [];
    await waitFor(() => expect(shortfallKeys().length).toBe(1), { timeout: 4000 });
    const key = String(shortfallKeys()[0]?.dedupe_key);
    expect(key).toMatch(/^shortfall:\d{4}-\d{2}-\d{2}$/);
    const body = api.calls
      .filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule")
      .at(-1)?.body as { items: Array<Record<string, unknown>> };
    expectNoAmountInKeys(body.items);
    expect(JSON.stringify(body)).not.toMatch(/3456|1356/);
  });

  it("a budget alert carries a month, a tag and a level: never the category or an amount (invariant 29)", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    const row = (id: string, date: string, cents: number, category: string) => ({
      id,
      date,
      amount_cents: cents,
      direction: "out" as const,
      merchant: "Bistro Nine",
      clean_description: "BISTRO NINE",
      raw_description: null,
      category_id: category,
      account_id: "acct-cash",
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: `${date}T10:00:00.000Z`,
      updated_at: `${date}T10:00:00.000Z`,
    });
    await db.entries.bulkAdd([
      row("d1", "2026-10-05", 18500, "cat-dining"), // 92.5% of 200.00: Close
      row("f1", "2026-10-06", 12000, "cat-fun"), // 120% of 100.00: Over
      row("s1", "2026-10-07", 60000, "cat-savings"), // the save bucket never alerts
    ]);
    await createBudget(db, "2026-10", "zero_based", 400000, [
      { category_id: "cat-dining", planned_cents: 20000 },
      { category_id: "cat-fun", planned_cents: 10000 },
      { category_id: "cat-savings", planned_cents: 50000 },
    ]);
    const api = installFakeApi({ session: readySession() });
    renderApp("/insights");
    await screen.findByRole("navigation", { name: "Primary" });
    const budgetItems = () =>
      (
        api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
          ?.body as { items: Array<Record<string, unknown>> } | undefined
      )?.items.filter((i) => i.type === "budget_pace") ?? [];
    await waitFor(() => expect(budgetItems()).toHaveLength(2), { timeout: 4000 });
    const items = budgetItems();
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(["dedupe_key", "due_at", "type"]);
      // 09:00 has passed at noon: due now
      expect(new Date(String(item.due_at)).toISOString()).toBe(TODAY.toISOString());
    }
    const levels = items.map((i) => String(i.dedupe_key).split(":").at(-1)).sort();
    expect(levels).toEqual(["10000", "9000"]);
    for (const item of items)
      expect(String(item.dedupe_key)).toMatch(/^budget:2026-10:[a-p]{16}:(9000|10000)$/);
    const body = JSON.stringify(
      api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)?.body,
    );
    expect(body).not.toMatch(/cat-|Dining|Fun|Savings|Bistro|BISTRO|18500|185\.00|20000|12000/);
    // The tag's salt is the device's own random value, kept in settings
    expect((await db.settings.get("alerts.tag_salt"))?.value).toMatch(/^[0-9a-f]{32}$/);
  });

  it("a card's balance growing two months running alerts once, as a month and a tag only", async () => {
    // Owner decision, November 30, 2026. Today is October 10: the two whole months are August
    // and September. The Visa spent more than it was paid both months; the Amex did not.
    const db = openDb("u1");
    await seedDefaults(db);
    const card = (id: string, label: string, last4: string) => ({
      id,
      label,
      type: "credit_card" as const,
      last4,
      institution: null,
      currency: "USD" as const,
      created_at: "2026-06-01T00:00:00Z",
    });
    await db.accounts.bulkAdd([
      card("acct-visa", "Visa", "4242"),
      card("acct-amex", "Amex", "1005"),
    ]);
    const row = (id: string, account: string, date: string, cents: number, dir: "in" | "out") => ({
      id,
      date,
      amount_cents: cents,
      direction: dir,
      merchant: dir === "out" ? "Corner Mkt" : "Payment",
      clean_description: dir === "out" ? "CORNER MKT" : "PAYMENT",
      raw_description: null,
      category_id: null,
      account_id: account,
      source: "manual" as const,
      receipt_id: null,
      import_id: null,
      is_transfer: false,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      created_at: `${date}T10:00:00.000Z`,
      updated_at: `${date}T10:00:00.000Z`,
    });
    await db.entries.bulkAdd([
      row("v1", "acct-visa", "2026-08-05", 30000, "out"),
      row("v2", "acct-visa", "2026-08-20", 10000, "in"),
      row("v3", "acct-visa", "2026-09-05", 25000, "out"),
      row("v4", "acct-visa", "2026-09-20", 20000, "in"),
      row("a1", "acct-amex", "2026-08-05", 5000, "out"),
      row("a2", "acct-amex", "2026-08-20", 1000, "in"),
      row("a3", "acct-amex", "2026-09-05", 5000, "out"),
      row("a4", "acct-amex", "2026-09-20", 5000, "in"),
    ]);
    const api = installFakeApi({ session: readySession() });
    renderApp("/insights");
    await screen.findByRole("navigation", { name: "Primary" });
    const schedule = () =>
      api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
        ?.body as { items: Array<Record<string, unknown>> } | undefined;
    const debtItems = () => schedule()?.items.filter((i) => i.type === "debt_growing") ?? [];
    await waitFor(() => expect(debtItems()).toHaveLength(1), { timeout: 4000 });
    const item = debtItems()[0] as Record<string, unknown>;
    expect(Object.keys(item).sort()).toEqual(["dedupe_key", "due_at", "type"]);
    expect(String(item.dedupe_key)).toMatch(/^debt:2026-10:[a-p]{16}$/);
    // 09:00 has passed at noon: due now
    expect(new Date(String(item.due_at)).toISOString()).toBe(TODAY.toISOString());
    const body = JSON.stringify(schedule());
    expect(body).not.toMatch(/acct-|Visa|Amex|4242|1005|CORNER|30000|300\.00|25000/);
    expectNoAmountInKeys(schedule()?.items ?? []);
  });

  it.each([
    ["paid_in_full", 0],
    ["carried", 1],
  ] as const)(
    "a linked card the bank says is %s gets %i growing-debt alerts",
    async (carried, n) => {
      // Owner decision, November 30, 2026: a card paid in full each month is not debt piling up
      // (invariant 102), whatever its spending did; a carried balance is.
      const db = openDb("u1");
      await seedDefaults(db);
      await db.accounts.add({
        id: "acct-visa",
        label: "Visa",
        type: "credit_card",
        last4: "4242",
        institution: "First Platypus Bank",
        currency: "USD",
        created_at: "2026-06-01T00:00:00Z",
        linked: { connection_id: "bc1", account_id: "acc-cc" },
      });
      await db.card_details.put({
        account_id: "acct-visa",
        statement_balance_cents: 25000,
        statement_date: "2026-09-28",
        due_date: "2026-10-25",
        minimum_cents: 2500,
        last_payment_cents: 20000,
        last_payment_date: "2026-09-20",
        limit_cents: 500000,
        apr_bps: 2499,
        is_overdue: false,
        carried,
        updated_at: "2026-10-09T00:00:00Z",
      });
      const row = (id: string, date: string, cents: number, dir: "in" | "out") => ({
        id,
        date,
        amount_cents: cents,
        direction: dir,
        merchant: "Shop",
        clean_description: "SHOP",
        raw_description: null,
        category_id: null,
        account_id: "acct-visa",
        source: "manual" as const,
        receipt_id: null,
        import_id: null,
        is_transfer: false,
        transfer_pair_id: null,
        split_parent_id: null,
        is_recurring: false,
        created_at: `${date}T10:00:00.000Z`,
        updated_at: `${date}T10:00:00.000Z`,
      });
      await db.entries.bulkAdd([
        row("v1", "2026-08-05", 30000, "out"),
        row("v2", "2026-08-20", 10000, "in"),
        row("v3", "2026-09-05", 25000, "out"),
        row("v4", "2026-09-20", 20000, "in"),
      ]);
      const api = installFakeApi({ session: readySession() });
      // The bank still lists the connection, so the card stays linked
      api.linking.connections.push({
        id: "bc1",
        institution_name: "First Platypus Bank",
        created_at: "2026-06-01T00:00:00Z",
        status: "ok",
        updates_available: false,
        last_synced_at: null,
      });
      renderApp("/insights");
      await screen.findByRole("navigation", { name: "Primary" });
      const schedule = () =>
        api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
          ?.body as { items: Array<Record<string, unknown>> } | undefined;
      await waitFor(() => expect(schedule()).toBeDefined(), { timeout: 4000 });
      // Let the schedule settle (a later run replaces an earlier one)
      await new Promise((r) => setTimeout(r, 300));
      const debt = schedule()?.items.filter((i) => i.type === "debt_growing") ?? [];
      expect(debt).toHaveLength(n);
    },
  );

  it.each([
    [true, 0],
    [false, 1],
  ] as const)(
    "a card added by hand with 'I pay this in full' %s gets %i growing-debt alerts",
    async (paysInFull, n) => {
      // Owner decision, November 30, 2026: the person's own word stands in for the bank's.
      const db = openDb("u1");
      await seedDefaults(db);
      await db.accounts.add({
        id: "acct-visa",
        label: "Visa",
        type: "credit_card",
        last4: "4242",
        institution: null,
        currency: "USD",
        created_at: "2026-06-01T00:00:00Z",
        pays_in_full: paysInFull,
      });
      const row = (id: string, date: string, cents: number, dir: "in" | "out") => ({
        id,
        date,
        amount_cents: cents,
        direction: dir,
        merchant: "Shop",
        clean_description: "SHOP",
        raw_description: null,
        category_id: null,
        account_id: "acct-visa",
        source: "manual" as const,
        receipt_id: null,
        import_id: null,
        is_transfer: false,
        transfer_pair_id: null,
        split_parent_id: null,
        is_recurring: false,
        created_at: `${date}T10:00:00.000Z`,
        updated_at: `${date}T10:00:00.000Z`,
      });
      await db.entries.bulkAdd([
        row("v1", "2026-08-05", 30000, "out"),
        row("v2", "2026-08-20", 10000, "in"),
        row("v3", "2026-09-05", 25000, "out"),
        row("v4", "2026-09-20", 20000, "in"),
      ]);
      const api = installFakeApi({ session: readySession() });
      renderApp("/insights");
      await screen.findByRole("navigation", { name: "Primary" });
      const schedule = () =>
        api.calls.filter((c) => c.method === "PUT" && c.path === "/api/alerts/schedule").at(-1)
          ?.body as { items: Array<Record<string, unknown>> } | undefined;
      await waitFor(() => expect(schedule()).toBeDefined(), { timeout: 4000 });
      await new Promise((r) => setTimeout(r, 300));
      expect(schedule()?.items.filter((i) => i.type === "debt_growing") ?? []).toHaveLength(n);
    },
  );
});

/** Outside its ISO dates, no key carries a run of 3 or more digits (an amount, an account). A
 * budget alert's key is its own fixed shape: a month, a 16-letter tag and a level (invariant 29). */
function expectNoAmountInKeys(items: Array<Record<string, unknown>>): void {
  for (const item of items) {
    if (item.type === "debt_growing") {
      expect(String(item.dedupe_key)).toMatch(/^debt:\d{4}-\d{2}:[a-p]{16}$/);
      continue;
    }
    if (item.type === "budget_pace") {
      expect(String(item.dedupe_key)).toMatch(/^budget:\d{4}-\d{2}:[a-p]{16}:\d{4,5}$/);
      continue;
    }
    const key = String(item.dedupe_key).replace(/\d{4}-\d{2}-\d{2}/g, "");
    expect(key, String(item.dedupe_key)).not.toMatch(/\d{3,}/);
  }
}
