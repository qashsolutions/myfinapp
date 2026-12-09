/**
 * What matters to you? (owner request, December 9, 2026): the first step of Make Qash yours.
 * Pick what matters in any order (the tap order is kept), shape each pick from the builder's
 * suggestions or your own values, make it or say not now, then set the order. Made-up data only.
 *
 * Today is Oct 10, 2026: the suggested date "In 6 months" is Apr 10, 2027 (dates.add_months).
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Goal, openDb, seedDefaults } from "../../src/data/db.ts";
import { FREE_ENTITLEMENTS } from "../../src/features/billing/entitlements.ts";
import { createGoal } from "../../src/features/goals/useGoals.ts";
import { orderWithNew } from "../../src/features/onboarding/firstGoals.ts";
import { type SearchContext, search } from "../../src/features/search/searchEngine.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { fakeEntitlements, freeBilling, installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

const TODAY = new Date("2026-10-10T12:00:00");
const RANKING =
  /\b(first|start with|most important|top priority|priority|best|rank\w*|before anything)\b/i;
const ALL = [
  "A cushion for surprises",
  "Pay off a card or loan",
  "Save for something",
  "Spend less on something",
  "Retire someday",
  "A habit to build",
];

async function open(billing?: ReturnType<typeof freeBilling>) {
  installFakeApi({ session: readySession(), ...(billing ? { billing } : {}) });
  const view = renderApp("/setup/goals");
  await screen.findByRole("heading", { level: 1, name: "What matters to you?" });
  return view;
}

const chip = (name: string) =>
  within(screen.getByRole("list", { name: "What matters to you" })).getByRole("button", {
    name: new RegExp(name.replace(/[?]/g, "\\?")),
  });

async function tap(user: ReturnType<typeof userEvent.setup>, ...names: string[]) {
  for (const n of names) await user.click(chip(n));
}

/** The shape step's cards, by their pick's name. */
function card(name: string): HTMLElement {
  return screen.getByRole("region", { name: new RegExp(name) });
}

function sentence(el: HTMLElement): string {
  return (el.querySelector(".sk-sentence__text")?.textContent ?? "").replace(/\s+/g, " ");
}

async function toShape(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("heading", { level: 2, name: "Shape each one" });
}

async function make(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(within(card(name)).getByRole("button", { name: "Make it" }));
  await waitFor(() => expect(within(card(name)).getByText("Done")).toBeInTheDocument());
}

/** Opens a blank's sheet on a card, types an own value and taps Use this. */
async function own(
  user: ReturnType<typeof userEvent.setup>,
  cardName: string,
  blank: string,
  text: string,
) {
  await user.click(within(card(cardName)).getByRole("button", { name: blank }));
  const sheet = await screen.findByRole("dialog");
  const box = within(sheet).getByRole("textbox");
  await user.clear(box);
  await user.type(box, text);
  await user.click(within(sheet).getByRole("button", { name: "Use this" }));
  return sheet;
}

async function goals(): Promise<Goal[]> {
  return (await openDb("u1").goals.toArray()).sort(
    (a, b) => (a.priority ?? 99) - (b.priority ?? 99),
  );
}

function noBadNumbers() {
  expect(document.body.textContent ?? "").not.toMatch(/NaN|Infinity|undefined/);
}

function mainText(): string {
  return screen.getByRole("main").textContent ?? "";
}

describe("What matters to you?", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    await seedDefaults(openDb("u1"));
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setViewportWidth(390);
    setSystemDark(false);
  });

  it("leads Make Qash yours and Home's list, replacing the jar step; done once a goal exists", async () => {
    installFakeApi({ session: readySession() });
    renderApp("/setup");
    const list = await screen.findByRole("list", { name: "Things to set up" });
    const links = await within(list).findAllByRole("link");
    expect(links).toHaveLength(7);
    expect(links[0]).toHaveTextContent("What matters to you?");
    expect(links[0]).toHaveAttribute("href", "/setup/goals");
    expect(list).not.toHaveTextContent("A jar of your own");
    expect(links[0]).not.toHaveTextContent("Done");
    await createGoal(openDb("u1"), {
      kind: "save",
      title: "Bike",
      target_cents: 50000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-10",
      end_date: null,
      baseline_cents: null,
      group_id: null,
    });
    await waitFor(() => expect(links[0]).toHaveTextContent("Done"));
  });

  it("Home's Make Qash yours list leads with it", async () => {
    installFakeApi({ session: readySession() });
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Still to set up" });
    const first = within(list).getAllByRole("link")[0];
    expect(first).toHaveTextContent("What matters to you?");
    expect(first).toHaveAttribute("href", "/setup/goals");
    expect(list).not.toHaveTextContent("A jar of your own");
  });

  it("keeps the tap order: numbers on picked chips, cards in that order", async () => {
    const user = userEvent.setup();
    await open();
    await tap(user, "Save for something", "Retire someday", "A cushion for surprises");
    expect(chip("Save for something")).toHaveTextContent(/^1Save/);
    expect(chip("Retire someday")).toHaveTextContent(/^2Retire/);
    expect(chip("A cushion")).toHaveTextContent(/^3A cushion/);
    expect(chip("Retire someday")).toHaveAttribute("aria-pressed", "true");
    expect(chip("A habit")).toHaveAttribute("aria-pressed", "false");
    // Unpicking renumbers the rest.
    await tap(user, "Retire someday");
    expect(chip("A cushion")).toHaveTextContent(/^2A cushion/);
    await tap(user, "Retire someday");
    await toShape(user);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual([
      "1Save for something",
      "2A cushion for surprises",
      "3Retire someday",
    ]);
  });

  it("each kind's card is prefilled with suggestions and takes the person's own values", async () => {
    const user = userEvent.setup();
    await open();
    await tap(user, ...ALL);
    await toShape(user);
    expect(sentence(card("Save for something"))).toBe("Save $2,000.00 for Travel by Apr 10, 2027");
    expect(sentence(card("A cushion"))).toBe("Save $2,000.00 for Emergency fund by Apr 10, 2027");
    expect(sentence(card("Retire someday"))).toBe("Save $2,000.00 for Retirement by no date");
    expect(sentence(card("Pay off"))).toBe("Pay off $2,000.00 on Credit card by Apr 10, 2027");
    expect(sentence(card("Spend less"))).toBe("Spend $150.00 less on Dining this month");
    expect(sentence(card("A habit"))).toBe("Do 7 days of no eating out, from today");
    expect(
      within(card("Pay off")).getByRole("radio", { name: "Pay off (suggested)" }),
    ).toBeChecked();

    // The amount sheet marks the suggestion and checks the person's own.
    await user.click(
      within(card("Save for something")).getByRole("button", { name: "Change amount" }),
    );
    let sheet = await screen.findByRole("dialog", { name: "How much?" });
    expect(within(sheet).getByRole("radio", { name: "$2,000.00 (suggested)" })).toBeChecked();
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    sheet = await own(user, "Save for something", "Change amount", "lots");
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Enter an amount like 1,500.",
    );
    await user.clear(within(sheet).getByRole("textbox"));
    await user.type(within(sheet).getByRole("textbox"), "0");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Enter an amount like 1,500.",
    );
    // Past 2^53 − 1 cents: refused plainly, never rounded.
    await user.clear(within(sheet).getByRole("textbox"));
    await user.type(within(sheet).getByRole("textbox"), "99999999999999999");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      /That amount is too large|Enter an amount like 1,500/,
    );
    // The largest whole-cent amount the engine takes (2^53 − 1 cents) is kept exact; the screen
    // formats it through lib/format's float division, so only the cents digit may read off.
    await user.clear(within(sheet).getByRole("textbox"));
    await user.type(within(sheet).getByRole("textbox"), "90071992547409.91");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sentence(card("Save for something"))).toMatch(
      /^Save \$90,071,992,547,409\.9\d for Travel by Apr 10, 2027$/,
    );
    await own(user, "Save for something", "Change amount", "750");
    await waitFor(() =>
      expect(sentence(card("Save for something"))).toBe("Save $750.00 for Travel by Apr 10, 2027"),
    );

    // The name: checked like a custom jar's (1 to 10 whole characters).
    sheet = await own(user, "Save for something", "Change name", "A very long name indeed");
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Give it a name, up to 10 characters.",
    );
    await user.clear(within(sheet).getByRole("textbox"));
    await user.type(within(sheet).getByRole("textbox"), "🏖️ Lisbon");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    await waitFor(() =>
      expect(sentence(card("Save for something"))).toBe(
        "Save $750.00 for 🏖️ Lisbon by Apr 10, 2027",
      ),
    );

    // The date: never in the past.
    await user.click(
      within(card("Save for something")).getByRole("button", { name: "Change date" }),
    );
    sheet = await screen.findByRole("dialog", { name: "By when?" });
    expect(within(sheet).getByRole("radio", { name: "In 6 months (suggested)" })).toBeChecked();
    const dateBox = sheet.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dateBox, { target: { value: "2026-01-01" } });
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Pick a date after today.");
    fireEvent.change(dateBox, { target: { value: "2027-06-30" } });
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    await waitFor(() =>
      expect(sentence(card("Save for something"))).toBe(
        "Save $750.00 for 🏖️ Lisbon by Jun 30, 2027",
      ),
    );

    // Habit days: 1 to 365, whole.
    sheet = await own(user, "A habit", "Change days", "400");
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "Pick 1 to 365 days, a whole number.",
    );
    await user.clear(within(sheet).getByRole("textbox"));
    await user.type(within(sheet).getByRole("textbox"), "21");
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    await waitFor(() =>
      expect(sentence(card("A habit"))).toBe("Do 21 days of no eating out, from today"),
    );

    // The kind is the person's too, with Back to suggested.
    await user.click(within(card("Retire someday")).getByRole("radio", { name: "Habit" }));
    expect(sentence(card("Retire someday"))).toBe("Do 7 days of no eating out, from today");
    await user.click(
      within(card("Retire someday")).getByRole("button", { name: "Back to suggested" }),
    );
    expect(sentence(card("Retire someday"))).toBe("Save $2,000.00 for Retirement by no date");
    noBadNumbers();
  });

  it("Make it makes each kind through the goal path; spend less asks for the usual spend", async () => {
    const user = userEvent.setup();
    await open(); // Private: room for 4
    await tap(user, "Spend less on something", "A habit to build", "Pay off a card", "Save for");
    await toShape(user);
    await user.click(within(card("Spend less")).getByRole("button", { name: "Make it" }));
    const alert = await within(card("Spend less")).findByRole("alert");
    expect(alert).toHaveTextContent("Say what you usually spend on Dining.");
    expect(
      within(card("Spend less")).getByLabelText("Usual monthly spend on Dining"),
    ).toHaveFocus();
    await user.type(
      within(card("Spend less")).getByLabelText("Usual monthly spend on Dining"),
      "abc",
    );
    await user.click(within(card("Spend less")).getByRole("button", { name: "Make it" }));
    expect(await within(card("Spend less")).findByRole("alert")).toHaveTextContent(
      "Enter what you usually spend, like 380.",
    );
    const box = within(card("Spend less")).getByLabelText("Usual monthly spend on Dining");
    await user.clear(box);
    await user.type(box, "380");
    await make(user, "Spend less");
    await make(user, "A habit");
    await make(user, "Pay off");
    await make(user, "Save for something");
    expect(within(card("Save for")).getByText("Travel is on your goals.")).toBeInTheDocument();
    const made = await openDb("u1").goals.toArray();
    const by = (k: string) => made.find((g) => g.kind === k) as Goal;
    expect(by("spend_less")).toMatchObject({
      title: "Dining",
      category_id: "cat-dining",
      target_cents: 15000,
      baseline_cents: 38000,
      end_date: "2026-10-31",
    });
    expect(by("habit")).toMatchObject({
      title: "no eating out",
      target_days: 7,
      label: "no eating out",
    });
    expect(by("payoff")).toMatchObject({
      title: "Credit card",
      target_cents: 200000,
      end_date: "2027-04-10",
    });
    expect(by("save")).toMatchObject({
      title: "Travel",
      target_cents: 200000,
      end_date: "2027-04-10",
      milestones_bps: [2500, 5000, 7500],
      status: "active",
    });
  });

  it("a grows jar where the builder offers one: Kids' education rises with time", async () => {
    const user = userEvent.setup();
    await open();
    await tap(user, "Save for something");
    await toShape(user);
    const save = card("Save for something");
    expect(within(save).queryByRole("switch", { name: /Grows over time/ })).toBeNull();
    await user.click(within(save).getByRole("button", { name: "Change name" }));
    const sheet = await screen.findByRole("dialog", { name: "What's it for?" });
    await user.click(within(sheet).getByRole("radio", { name: "Kids' education" }));
    await user.click(within(sheet).getByRole("button", { name: "Use this" }));
    expect(within(save).getByRole("switch", { name: /Grows over time/ })).toBeChecked();
    expect(sentence(save)).toBe(
      "Save for Kids' education, costing $2,000.00 today by Apr 10, 2027",
    );
    await make(user, "Save for something");
    const [goal] = await openDb("u1").goals.toArray();
    expect(goal?.grow).toEqual({
      today_cents: 200000,
      cost_rise_bps: 500,
      return_bps: 500,
      priced_on: "2026-10-10",
    });
    expect(goal?.target_cents ?? 0).toBeGreaterThan(200000);
  });

  it("Not now leaves a pick out; Bring it back undoes it", async () => {
    const user = userEvent.setup();
    await open();
    await tap(user, "Save for something", "A habit to build");
    await toShape(user);
    await user.click(within(card("A habit")).getByRole("button", { name: "Not now" }));
    expect(within(card("A habit")).getByText("Not now")).toHaveClass("word");
    expect(card("A habit")).toHaveTextContent("Left out for now.");
    await user.click(within(card("A habit")).getByRole("button", { name: "Bring it back" }));
    expect(within(card("A habit")).getByRole("button", { name: "Make it" })).toBeInTheDocument();
    await user.click(within(card("A habit")).getByRole("button", { name: "Not now" }));
    await make(user, "Save for");
    expect(await openDb("u1").goals.count()).toBe(1);
  });

  it("a plan of 2 with 6 picks: two are made, PlanLimit says so, the rest wait as Not now", async () => {
    const user = userEvent.setup();
    await open(freeBilling());
    await tap(user, ...ALL);
    await toShape(user);
    expect(await screen.findByText("Room for 2 more on your plan.")).toBeInTheDocument();
    await make(user, "A cushion");
    await make(user, "Pay off");
    await user.click(within(card("Save for something")).getByRole("button", { name: "Make it" }));
    const limit = await screen.findByRole("status", { name: "Plan limit" });
    expect(limit).toHaveTextContent("Your plan holds 2 goals. The rest wait as Not now.");
    expect(within(limit).getByRole("link", { name: "See plans" })).toHaveAttribute(
      "href",
      "/me/plan",
    );
    for (const n of ["Save for something", "Spend less", "Retire someday", "A habit"])
      expect(card(n)).toHaveTextContent("Your plan is full for now.");
    expect(await openDb("u1").goals.count()).toBe(2);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { level: 2, name: "Your order" });
  });

  it("the order step keeps the tap order, saves moves and drags as priority, and Done opens Goals", async () => {
    const user = userEvent.setup();
    await open();
    await tap(user, "A habit to build", "A cushion for surprises", "Save for something");
    await toShape(user);
    // Made out of order: the tap order still decides.
    await make(user, "Save for");
    await make(user, "A cushion");
    await make(user, "A habit");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { level: 2, name: "Your order" });
    expect(mainText()).toContain("Check in monthly. Change it anytime.");
    await waitFor(async () =>
      expect((await goals()).map((g) => g.title)).toEqual([
        "no eating out",
        "Emergency fund",
        "Travel",
      ]),
    );
    const list = screen.getByRole("list", { name: "Your goals" });
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole("link")
          .map((l) => l.querySelector(".gscore__name")?.textContent),
      ).toEqual(["no eating out", "Emergency fund", "Travel"]),
    );
    // Only the person's order: no sort views, Adjust or … menu here.
    expect(screen.queryByRole("radio", { name: "Behind first" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Adjust" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^More for/ })).toBeNull();
    await user.click(within(list).getByRole("button", { name: "Move Travel up" }));
    await waitFor(async () =>
      expect((await goals()).map((g) => g.title)).toEqual([
        "no eating out",
        "Travel",
        "Emergency fund",
      ]),
    );
    const handle = within(list).getByRole("button", { name: "Drag Emergency fund" });
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 0 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 0 });
    await waitFor(async () =>
      expect((await goals()).map((g) => g.title)).toEqual([
        "Emergency fund",
        "no eating out",
        "Travel",
      ]),
    );
    await user.click(screen.getByRole("button", { name: "Done" }));
    await screen.findByRole("heading", { level: 1, name: "Goals" });
    const board = await screen.findByRole("list", { name: "Your goals" });
    await waitFor(() =>
      expect(
        within(board)
          .getAllByRole("link")
          .map((l) => l.querySelector(".gscore__name")?.textContent),
      ).toEqual(["Emergency fund", "no eating out", "Travel"]),
    );
  });

  it("coming back shows goals already made and adds more after them, never wiping", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    const car = await createGoal(db, {
      kind: "save",
      title: "Car",
      target_cents: 300000,
      target_days: null,
      label: null,
      category_id: null,
      start_date: "2026-10-01",
      end_date: null,
      baseline_cents: null,
      group_id: null,
      priority: 0,
    } as Parameters<typeof createGoal>[1]);
    await open();
    expect(await screen.findByText("Already yours: Car")).toBeInTheDocument();
    await tap(user, "Save for something");
    await toShape(user);
    await make(user, "Save for");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { level: 2, name: "Your order" });
    expect(mainText()).toContain("New ones go after yours.");
    await waitFor(async () =>
      expect((await goals()).map((g) => g.title)).toEqual(["Car", "Travel"]),
    );
    expect(await db.goals.get(car.id)).toMatchObject({ status: "active", target_cents: 300000 });
  });

  it("Skip for now is on every step and goes back to Make Qash yours", async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getByRole("link", { name: "Skip for now" })).toHaveAttribute("href", "/setup");
    await tap(user, "Save for something");
    await toShape(user);
    await user.click(screen.getByRole("link", { name: "Skip for now" }));
    await screen.findByRole("heading", { level: 1, name: "Make Qash yours" });
    expect(await openDb("u1").goals.count()).toBe(0);
  });

  it("no copy ranks goals on any step", async () => {
    const user = userEvent.setup();
    await open();
    expect(mainText()).not.toMatch(RANKING);
    await user.click(screen.getByRole("button", { name: "Your own" }));
    expect(mainText()).not.toMatch(RANKING);
    await tap(user, ...ALL);
    await toShape(user);
    expect(mainText()).not.toMatch(RANKING);
    await make(user, "A cushion");
    for (const n of ALL.slice(1))
      await user.click(within(card(n.slice(0, 10))).getByRole("button", { name: "Not now" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { level: 2, name: "Your order" });
    expect(mainText()).not.toMatch(RANKING);
  });

  it("is found by search", () => {
    const ctx = {
      entitlements: {
        ...FREE_ENTITLEMENTS,
        ...(fakeEntitlements("private") as Partial<typeof FREE_ENTITLEMENTS>),
      },
      installed: false,
    } as SearchContext;
    const hit = search("what matters", ctx).find((r) => r.entry.path === "/setup/goals");
    expect(hit?.entry.label).toBe("What matters to you?");
    expect(search("my goals", ctx).some((r) => r.entry.path === "/setup/goals")).toBe(true);
  });

  it("passes axe on each step", async () => {
    const user = userEvent.setup();
    const rules = { rules: { "color-contrast": { enabled: false } } };
    await open();
    expect((await axe.run(document.body, rules)).violations).toEqual([]);
    await tap(user, "Save for something", "Spend less on something");
    await user.click(screen.getByRole("button", { name: "Your own" }));
    expect((await axe.run(document.body, rules)).violations).toEqual([]);
    await toShape(user);
    expect((await axe.run(document.body, rules)).violations).toEqual([]);
    await make(user, "Save for");
    await user.click(within(card("Spend less")).getByRole("button", { name: "Not now" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { level: 2, name: "Your order" });
    expect((await axe.run(document.body, rules)).violations).toEqual([]);
  });

  describe("when things go wrong", () => {
    it("Next with nothing picked says what's missing and focuses the chips", async () => {
      const user = userEvent.setup();
      await open();
      const next = screen.getByRole("button", { name: "Next" });
      expect(next).toBeEnabled();
      await user.click(next);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Pick one or more. Or skip for now.",
      );
      expect(chip("A cushion")).toHaveFocus();
      await tap(user, "A cushion");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("Next on the shape step names the first card still open, then wants one goal", async () => {
      const user = userEvent.setup();
      await open();
      await tap(user, "A habit to build", "Save for something");
      await toShape(user);
      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Make it or say not now: no eating out.",
      );
      expect(within(card("A habit")).getByRole("button", { name: "Make it" })).toHaveFocus();
      await user.click(within(card("A habit")).getByRole("button", { name: "Not now" }));
      await user.click(within(card("Save for")).getByRole("button", { name: "Not now" }));
      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Make one goal. Or skip for now.");
    });

    it("all seven picked, own names checked by whole characters, duplicates refused", async () => {
      const user = userEvent.setup();
      await open();
      await tap(user, ...ALL);
      await user.click(screen.getByRole("button", { name: "Your own" }));
      const box = screen.getByLabelText("Name your own, up to 10 characters");
      await user.click(screen.getByRole("button", { name: "Add" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Type a name for your own goal.");
      await user.type(box, "x".repeat(200));
      await user.click(screen.getByRole("button", { name: "Add" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Give it a name, up to 10 characters.",
      );
      await user.clear(box);
      // Nine whole characters, three of them emoji: accepted whole.
      await user.type(box, "  🐶🐱🐭 Fund!  ");
      await user.click(screen.getByRole("button", { name: "Add" }));
      expect(await screen.findByRole("button", { name: /🐶🐱🐭 Fund!/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(chip("🐶🐱🐭 Fund!")).toHaveTextContent(/^7🐶🐱🐭 Fund!$/);
      await user.type(box, "🐶🐱🐭 Fund!");
      await user.click(screen.getByRole("button", { name: "Add" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("You have that one already.");
      await toShape(user);
      expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(7);
      expect(sentence(card("🐶🐱🐭 Fund!"))).toBe(
        "Save $2,000.00 for 🐶🐱🐭 Fund! by Apr 10, 2027",
      );
      await make(user, "🐶🐱🐭 Fund!");
      expect((await openDb("u1").goals.toArray())[0]?.title).toBe("🐶🐱🐭 Fund!");
      noBadNumbers();
    });

    it("going back and forth keeps picks, numbers and every card's values", async () => {
      const user = userEvent.setup();
      await open();
      await tap(user, "Retire someday", "Save for something");
      await toShape(user);
      await own(user, "Save for something", "Change amount", "750");
      await waitFor(() => expect(sentence(card("Save for something"))).toContain("$750.00"));
      await make(user, "Retire someday");
      await user.click(screen.getByRole("button", { name: "Back" }));
      await screen.findByRole("heading", { level: 2, name: "Pick what matters" });
      expect(chip("Retire someday")).toHaveTextContent(/^1Retire/);
      expect(chip("Save for something")).toHaveTextContent(/^2Save/);
      await toShape(user);
      expect(sentence(card("Save for something"))).toContain("$750.00");
      expect(within(card("Retire someday")).getByText("Done")).toBeInTheDocument();
      await make(user, "Save for something");
      await user.click(screen.getByRole("button", { name: "Next" }));
      await screen.findByRole("heading", { level: 2, name: "Your order" });
      await user.click(screen.getByRole("button", { name: "Back" }));
      await screen.findByRole("heading", { level: 2, name: "Shape each one" });
      expect(within(card("Save for something")).getByText("Done")).toBeInTheDocument();
      expect(await openDb("u1").goals.count()).toBe(2);
    });

    it("Hide amounts reads $••• on every amount", async () => {
      const user = userEvent.setup();
      setAmountsHidden(true);
      await open();
      await tap(user, "Save for something", "Spend less on something");
      await toShape(user);
      expect(sentence(card("Save for something"))).toBe("Save $••• for Travel by Apr 10, 2027");
      expect(mainText()).not.toMatch(/\$[0-9]/);
      await user.click(
        within(card("Save for something")).getByRole("button", { name: "Change amount" }),
      );
      const sheet = await screen.findByRole("dialog", { name: "How much?" });
      expect(sheet.textContent).not.toMatch(/\$[0-9]/);
      expect(within(sheet).getAllByRole("radio")[2]).toHaveAccessibleName("$••• (suggested)");
    });

    it.each([
      [320, false],
      [1400, false],
      [390, true],
    ])("renders whole at %ipx (dark %s) with no bad numbers", async (width, dark) => {
      const user = userEvent.setup();
      setViewportWidth(width);
      setSystemDark(dark);
      await open();
      await tap(user, ...ALL);
      noBadNumbers();
      await toShape(user);
      noBadNumbers();
      await make(user, "A cushion");
      for (const n of ALL.slice(1))
        await user.click(within(card(n.slice(0, 10))).getByRole("button", { name: "Not now" }));
      await user.click(screen.getByRole("button", { name: "Next" }));
      await screen.findByRole("heading", { level: 2, name: "Your order" });
      noBadNumbers();
    });
  });
});

describe("orderWithNew", () => {
  const g = (id: string, priority: number | null, created: string, over: Partial<Goal> = {}) =>
    ({ id, priority, created_at: created, status: "active", group_id: null, ...over }) as Goal;

  it("keeps every placed goal, then unplaced old ones, then the new ones in tap order", () => {
    const goals = [
      g("old-b", 1, "2026-10-01T00:00:00Z"),
      g("old-a", 0, "2026-10-02T00:00:00Z"),
      g("old-unplaced", null, "2026-10-03T00:00:00Z"),
      g("new-2", null, "2026-10-04T00:00:00Z"),
      g("new-1", null, "2026-10-05T00:00:00Z"),
      g("gone", null, "2026-10-01T00:00:00Z", { status: "archived" }),
      g("challenge", null, "2026-10-01T00:00:00Z", { group_id: "grp" }),
    ];
    expect(orderWithNew(goals, ["new-1", "new-2"])).toEqual([
      "old-a",
      "old-b",
      "old-unplaced",
      "new-1",
      "new-2",
    ]);
  });

  it("a new goal the person already placed keeps its place", () => {
    const goals = [g("a", 1, "2026-10-01T00:00:00Z"), g("n", 0, "2026-10-04T00:00:00Z")];
    expect(orderWithNew(goals, ["n"])).toEqual(["n", "a"]);
  });
});
