/**
 * What matters to you, on Home (owner, December 9, 2026): the person's priorities in their own
 * order, jars made from them or linked to them, jars not linked yet. Made-up data only.
 *
 * Today is Oct 10, 2026: the suggested date "In 6 months" is Apr 10, 2027 (dates.add_months).
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Goal, openDb, seedDefaults } from "../../src/data/db.ts";
import { FREE_ENTITLEMENTS } from "../../src/features/billing/entitlements.ts";
import { addGoalEvent, createGoal } from "../../src/features/goals/useGoals.ts";
import { DEFAULT_ORDER, normalizeLayout } from "../../src/features/home/homeLayout.ts";
import {
  changePriorities,
  healStructure,
  PRIORITIES_SETTING,
  type Priority,
  readPriorities,
} from "../../src/features/priorities/priorities.ts";
import { type SearchContext, search } from "../../src/features/search/searchEngine.ts";
import { setAmountsHidden } from "../../src/lib/hideAmounts.ts";
import { fakeEntitlements, freeBilling, installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

const TODAY = new Date("2026-10-10T12:00:00");
// Words that rank or recommend an order. "Priority" is the person's own word here, not a rank.
const RANKING = /\b(first|start with|most important|top|best|rank\w*|before anything|should)\b/i;
const SIX = [
  "A cushion for surprises",
  "Pay off a card or loan",
  "Save for something",
  "Spend less on something",
  "Retire someday",
  "A habit to build",
];

function db() {
  return openDb("u1");
}

async function jar(title: string, over: Partial<Goal> = {}): Promise<Goal> {
  return createGoal(db(), {
    kind: "save",
    title,
    target_cents: 100000,
    target_days: null,
    label: null,
    category_id: null,
    start_date: "2026-10-01",
    end_date: null,
    baseline_cents: null,
    group_id: null,
    ...over,
  } as Parameters<typeof createGoal>[1]);
}

let seq = 0;
function prio(kind: Priority["kind"], label = "", over: Partial<Priority> = {}): Priority {
  seq += 1;
  return { id: `p-${seq}`, kind, label, created_at: "2026-10-01T00:00:00Z", ...over };
}

async function setPriorities(list: Priority[]) {
  await db().settings.put({ key: PRIORITIES_SETTING, value: list, updated_at: "2026-10-01" });
}

async function saved(): Promise<Priority[]> {
  return healStructure((await db().settings.get(PRIORITIES_SETTING))?.value);
}

async function openHome(path = "/", billing?: ReturnType<typeof freeBilling>) {
  installFakeApi({ session: readySession(), ...(billing ? { billing } : {}) });
  const view = renderApp(path);
  return { view, card: await theCard() };
}

async function theCard(): Promise<HTMLElement> {
  return screen.findByRole("region", { name: "What matters to you" }, { timeout: 4000 });
}

const chip = (card: HTMLElement, name: string) =>
  within(within(card).getByRole("list", { name: "What matters to you" })).getByRole("button", {
    name: new RegExp(name.replace(/[?+]/g, "\\$&")),
  });

/** A priority's row in the list, by its label. */
function row(card: HTMLElement, label: string): HTMLElement {
  const list = within(card).getByRole("list", { name: "Your priorities" });
  return within(list).getByRole("listitem", { name: label });
}

function rowLabels(card: HTMLElement): string[] {
  return [...card.querySelectorAll(".prio__label")].map((e) => e.textContent ?? "");
}

function cardTitles(): string[] {
  const main = document.querySelector(".pane--main");
  return [...(main?.querySelectorAll("h2") ?? [])].map((h) => h.textContent ?? "");
}

function noBadNumbers() {
  expect(document.body.textContent ?? "").not.toMatch(/NaN|Infinity|undefined/);
}

async function pickAndSave(
  user: ReturnType<typeof userEvent.setup>,
  card: HTMLElement,
  names: string[],
) {
  for (const n of names) await user.click(chip(card, n));
  await user.click(within(card).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(within(card).getByRole("list", { name: "Your priorities" })).toBeInTheDocument(),
  );
}

async function goalById(id: string) {
  return db().goals.get(id);
}

const rules = { rules: { "color-contrast": { enabled: false } } };

describe("What matters to you, on Home", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    await seedDefaults(db());
  });
  afterEach(() => {
    vi.useRealTimers();
    setAmountsHidden(false);
    setViewportWidth(390);
    setSystemDark(false);
  });

  describe("where it sits", () => {
    it("leads the default order, and a layout saved before it gets it at the top too", async () => {
      expect(DEFAULT_ORDER[0]).toBe("priorities");
      // A saved layout from before, rearranged by the person (Your money moved down).
      const old = DEFAULT_ORDER.filter((id) => id !== "priorities" && id !== "worth");
      const healed = normalizeLayout({ order: [...old, "worth"], hidden: [] }).order;
      expect(healed[0]).toBe("priorities");
      expect(healed.at(-1)).toBe("worth");
      await db().settings.put({
        key: "home.layout",
        value: { order: [...old, "worth"], hidden: [] },
        updated_at: "2026-10-01",
      });
      await openHome();
      // First under its parent, Goals (December 14, 2026).
      await waitFor(() =>
        expect(document.querySelector("#home-group-goals h2")?.textContent).toBe(
          "What matters to you",
        ),
      );
    });

    it("Customize Home can move it and switch it off", async () => {
      const user = userEvent.setup();
      await openHome();
      await user.click(screen.getByRole("button", { name: "Customize Home" }));
      const sheet = await screen.findByRole("dialog", { name: "Customize Home" });
      await user.click(
        within(sheet).getByRole("button", { name: "Move What matters to you down" }),
      );
      await user.click(within(sheet).getByRole("switch", { name: /What matters to you/ }));
      await user.click(within(sheet).getByRole("button", { name: "Done" }));
      await waitFor(() =>
        expect(screen.queryByRole("region", { name: "What matters to you" })).toBeNull(),
      );
      const layout = (await db().settings.get("home.layout"))?.value as {
        order: string[];
        hidden: string[];
      };
      expect(layout.order.indexOf("priorities")).toBe(1);
      expect(layout.hidden).toContain("priorities");
    });

    it("?focus=priorities shows it even when switched off", async () => {
      await db().settings.put({
        key: "home.layout",
        value: { order: DEFAULT_ORDER, hidden: ["priorities"] },
        updated_at: "2026-10-01",
      });
      const { card } = await openHome("/?focus=priorities");
      expect(card).toHaveAttribute("id", "priorities");
    });
  });

  describe("first visit: the menu", () => {
    it("Start, the six kinds and + Your own; Save says what's missing; tap order kept", async () => {
      const user = userEvent.setup();
      const { card } = await openHome();
      expect(within(card).getByText("Start")).toHaveClass("word");
      expect(card).toHaveTextContent("Pick what matters. Drag to order.");
      for (const n of SIX) expect(chip(card, n)).toHaveAttribute("aria-pressed", "false");
      expect(within(card).getByRole("button", { name: "+ Your own" })).toBeInTheDocument();
      const saveBtn = within(card).getByRole("button", { name: "Save" });
      expect(saveBtn).toBeEnabled();
      await user.click(saveBtn);
      expect(await within(card).findByRole("alert")).toHaveTextContent("Pick one or more.");
      expect(chip(card, SIX[0] as string)).toHaveFocus();
      await user.click(chip(card, "Retire someday"));
      expect(within(card).queryByRole("alert")).toBeNull();
      await user.click(chip(card, "A habit"));
      await user.click(chip(card, "A cushion"));
      expect(chip(card, "Retire someday")).toHaveTextContent(/^1Retire/);
      expect(chip(card, "A habit")).toHaveTextContent(/^2A habit/);
      expect(chip(card, "A cushion")).toHaveTextContent(/^3A cushion/);
      // Taking one out renumbers the rest.
      await user.click(chip(card, "A habit"));
      expect(chip(card, "A cushion")).toHaveTextContent(/^2A cushion/);
      await user.click(chip(card, "A habit"));
      await user.click(within(card).getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(rowLabels(card)).toEqual([
          "Retire someday",
          "A cushion for surprises",
          "A habit to build",
        ]),
      );
      expect((await saved()).map((p) => p.kind)).toEqual(["retire", "cushion", "habit"]);
      expect(within(card).getByText("Yours")).toHaveClass("word");
    });

    it("as many own ones as they like, each checked as a name, by whole characters", async () => {
      const user = userEvent.setup();
      const { card } = await openHome();
      await user.click(within(card).getByRole("button", { name: "+ Your own" }));
      const box = within(card).getByLabelText("Name your own, up to 10 characters");
      await user.click(within(card).getByRole("button", { name: "Add" }));
      expect(await within(card).findByRole("alert")).toHaveTextContent("Type a name for your own.");
      await user.type(box, "x".repeat(200));
      await user.click(within(card).getByRole("button", { name: "Add" }));
      expect(await within(card).findByRole("alert")).toHaveTextContent(
        "Give it a name, up to 10 characters.",
      );
      await user.clear(box);
      // Nine whole characters, three of them emoji: accepted whole.
      await user.type(box, "  🐶🐱🐭 Fund!  ");
      await user.click(within(card).getByRole("button", { name: "Add" }));
      await waitFor(() =>
        expect(chip(card, "🐶🐱🐭 Fund!")).toHaveAttribute("aria-pressed", "true"),
      );
      await user.type(box, "🐶🐱🐭 Fund!");
      await user.click(within(card).getByRole("button", { name: "Add" }));
      expect(await within(card).findByRole("alert")).toHaveTextContent(
        "You have that one already.",
      );
      await user.clear(box);
      for (const name of ["Bike", "Wedding", "Boat"]) {
        await user.clear(box);
        await user.type(box, name);
        await user.click(within(card).getByRole("button", { name: "Add" }));
        await waitFor(() => expect(chip(card, name)).toHaveAttribute("aria-pressed", "true"));
      }
      await user.click(within(card).getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(rowLabels(card)).toEqual(["🐶🐱🐭 Fund!", "Bike", "Wedding", "Boat"]),
      );
      expect((await saved()).every((p) => p.kind === "own")).toBe(true);
      noBadNumbers();
    });
  });

  describe("every visit after: the list", () => {
    it("Make a jar (suggested) opens the shaping card and makes a linked jar", async () => {
      const user = userEvent.setup();
      const { card } = await openHome();
      await pickAndSave(user, card, ["Save for something", "A habit to build"]);
      const r = row(card, "Save for something");
      const make = within(r).getByRole("button", { name: "Make a jar (suggested)" });
      expect(make).not.toHaveClass("sk-btn--secondary");
      expect(within(r).getByRole("button", { name: "Use a jar I have" })).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: "No jar for now" })).toBeInTheDocument();
      await user.click(make);
      const sheet = await screen.findByRole("dialog", { name: "A jar for Save for something" });
      expect(
        (sheet.querySelector(".sk-sentence__text")?.textContent ?? "").replace(/\s+/g, " "),
      ).toBe("Save $2,000.00 for Travel by Apr 10, 2027");
      // A value picked inside the sheet: Escape closes only the value's sheet.
      await user.click(within(sheet).getByRole("button", { name: "Change amount" }));
      await screen.findByRole("dialog", { name: "How much?" });
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "How much?" })).toBeNull());
      expect(
        screen.getByRole("dialog", { name: "A jar for Save for something" }),
      ).toBeInTheDocument();
      await user.click(within(sheet).getByRole("button", { name: "Make it" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const [goal] = await db().goals.toArray();
      const id = (await saved())[0]?.id;
      expect(goal).toMatchObject({ title: "Travel", target_cents: 200000, priority_id: id });
      const jars = await within(row(card, "Save for something")).findByRole("list", {
        name: "Jars for Save for something",
      });
      const link = within(jars).getByRole("link", { name: /Travel/ });
      expect(link).toHaveAttribute("href", `/goals/${goal?.id}`);
      await waitFor(() => expect(link).toHaveTextContent("Start"));
      expect(
        within(row(card, "Save for something")).getByRole("button", { name: "+ Another jar" }),
      ).toBeInTheDocument();
      // The habit's sheet starts from its own kind.
      await user.click(
        within(row(card, "A habit to build")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      const habit = await screen.findByRole("dialog", { name: "A jar for A habit to build" });
      expect(habit.querySelector(".sk-sentence__text")?.textContent?.replace(/\s+/g, " ")).toBe(
        "Do 7 days of no eating out, from today",
      );
      await user.click(within(habit).getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await db().goals.count()).toBe(1);
    });

    it("+ Another jar: a second jar on the same priority", async () => {
      const user = userEvent.setup();
      const p = prio("save", "");
      await setPriorities([p]);
      const a = await jar("Travel", { priority_id: p.id });
      const b = await jar("Bike");
      const { card } = await openHome();
      await user.click(
        within(row(card, "Save for something")).getByRole("button", { name: "+ Another jar" }),
      );
      const sheet = await screen.findByRole("dialog", {
        name: "Another jar for Save for something",
      });
      await user.click(within(sheet).getByRole("button", { name: "Use a jar I have" }));
      const use = await screen.findByRole("dialog", { name: "Use a jar for Save for something" });
      expect(within(use).queryByRole("button", { name: /Travel/ })).toBeNull();
      await user.click(within(use).getByRole("button", { name: /Bike/ }));
      await waitFor(async () => expect((await goalById(b.id))?.priority_id).toBe(p.id));
      expect((await goalById(a.id))?.priority_id).toBe(p.id);
      const jars = within(row(card, "Save for something")).getByRole("list", {
        name: "Jars for Save for something",
      });
      await waitFor(() => expect(within(jars).getAllByRole("link")).toHaveLength(2));
    });

    it("Use a jar I have: an unlinked jar, or one moved from another priority with a confirm", async () => {
      const user = userEvent.setup();
      const save = prio("save");
      const cushion = prio("cushion");
      await setPriorities([save, cushion]);
      const car = await jar("Car");
      const rainy = await jar("Rainy", { priority_id: cushion.id });
      await jar("Group jar", { group_id: "grp-1" });
      const { card } = await openHome();
      await user.click(
        within(row(card, "Save for something")).getByRole("button", { name: "Use a jar I have" }),
      );
      let sheet = await screen.findByRole("dialog", { name: "Use a jar for Save for something" });
      // A challenge's jar is the challenge's: never offered.
      expect(within(sheet).queryByRole("button", { name: /Group jar/ })).toBeNull();
      expect(within(sheet).getByRole("button", { name: /Rainy/ })).toHaveTextContent(
        "In A cushion for surprises",
      );
      await user.click(within(sheet).getByRole("button", { name: /Car/ }));
      await waitFor(async () => expect((await goalById(car.id))?.priority_id).toBe(save.id));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // Move one from the cushion: asked first, Keep it there changes nothing.
      await user.click(
        within(row(card, "Save for something")).getByRole("button", { name: "+ Another jar" }),
      );
      await user.click(
        within(await screen.findByRole("dialog", { name: /Another jar/ })).getByRole("button", {
          name: "Use a jar I have",
        }),
      );
      sheet = await screen.findByRole("dialog", { name: "Use a jar for Save for something" });
      await user.click(within(sheet).getByRole("button", { name: /Rainy/ }));
      let confirm = await screen.findByRole("dialog", { name: "Move Rainy?" });
      expect(confirm).toHaveTextContent("It leaves A cushion for surprises.");
      await user.click(within(confirm).getByRole("button", { name: "Keep it there" }));
      expect((await goalById(rainy.id))?.priority_id).toBe(cushion.id);
      await user.click(within(sheet).getByRole("button", { name: /Rainy/ }));
      confirm = await screen.findByRole("dialog", { name: "Move Rainy?" });
      await user.click(within(confirm).getByRole("button", { name: "Move it" }));
      await waitFor(async () => expect((await goalById(rainy.id))?.priority_id).toBe(save.id));
      // The cushion has no jar now: its three choices come back.
      await waitFor(() =>
        expect(
          within(row(card, "A cushion for surprises")).getByRole("button", {
            name: "Make a jar (suggested)",
          }),
        ).toBeInTheDocument(),
      );
    });

    it("No jar for now is remembered, and Make a jar stays there", async () => {
      const user = userEvent.setup();
      await setPriorities([prio("retire")]);
      const { view, card } = await openHome();
      await user.click(
        within(row(card, "Retire someday")).getByRole("button", { name: "No jar for now" }),
      );
      await waitFor(() => expect(row(card, "Retire someday")).toHaveTextContent("No jar"));
      expect((await saved())[0]?.no_jar).toBe(true);
      view.unmount();
      const again = (await openHome()).card;
      const r = row(again, "Retire someday");
      expect(r).toHaveTextContent("No jar");
      expect(within(r).queryByRole("button", { name: "No jar for now" })).toBeNull();
      await user.click(within(r).getByRole("button", { name: "Make a jar" }));
      const sheet = await screen.findByRole("dialog", { name: "A jar for Retire someday" });
      expect(sheet.querySelector(".sk-sentence__text")?.textContent?.replace(/\s+/g, " ")).toBe(
        "Save $2,000.00 for Retirement by no date",
      );
      await user.click(within(sheet).getByRole("button", { name: "Make it" }));
      await waitFor(async () => expect(await db().goals.count()).toBe(1));
      // A jar joined it: No jar no longer applies.
      await waitFor(async () => expect((await saved())[0]?.no_jar).toBeUndefined());
    });

    it("Not linked yet: Link to a priority (suggested), or Leave as is, remembered", async () => {
      const user = userEvent.setup();
      const save = prio("save");
      const own = prio("own", "Bike");
      await setPriorities([save, own]);
      const car = await jar("Car");
      const boat = await jar("Boat");
      const { view, card } = await openHome();
      const loose = within(card).getByRole("list", { name: "Not linked yet" });
      expect(within(loose).getAllByRole("listitem")).toHaveLength(2);
      await user.click(
        within(loose).getByRole("button", { name: "Link Car to a priority (suggested)" }),
      );
      const sheet = await screen.findByRole("dialog", { name: "Link Car" });
      await user.click(within(sheet).getByRole("button", { name: "Bike" }));
      await waitFor(async () => expect((await goalById(car.id))?.priority_id).toBe(own.id));
      await user.click(within(card).getByRole("button", { name: "Leave Boat as is" }));
      await waitFor(() =>
        expect(within(card).queryByRole("list", { name: "Not linked yet" })).toBeNull(),
      );
      expect((await goalById(boat.id))?.priority_left_as_is).toBe(true);
      // Every jar shows here now (December 10, 2026): Boat under Other jars, opening its jar.
      const other = within(card).getByRole("list", { name: "Other jars" });
      expect(within(other).getByRole("link", { name: /Boat/ })).toHaveAttribute(
        "href",
        `/goals/${boat.id}`,
      );
      expect(within(card).getByRole("link", { name: "Open Goals" })).toHaveAttribute(
        "href",
        "/goals",
      );
      view.unmount();
      const again = (await openHome()).card;
      expect(within(again).queryByRole("list", { name: "Not linked yet" })).toBeNull();
      expect(within(again).getByRole("list", { name: "Other jars" })).toHaveTextContent("Boat");
      // Still offered under Use a jar I have.
      await user.click(
        within(row(again, "Save for something")).getByRole("button", { name: "Use a jar I have" }),
      );
      const use = await screen.findByRole("dialog", { name: "Use a jar for Save for something" });
      await user.click(within(use).getByRole("button", { name: /Boat/ }));
      await waitFor(async () =>
        expect(await goalById(boat.id)).toMatchObject({
          priority_id: save.id,
          priority_left_as_is: false,
        }),
      );
    });

    it("Remove asks first, keeps the jars, and Undo brings it all back", async () => {
      const user = userEvent.setup();
      const save = prio("save");
      const habit = prio("habit");
      await setPriorities([save, habit]);
      const travel = await jar("Travel", { priority_id: save.id });
      const { card } = await openHome();
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "More for Save for something",
        }),
      );
      const menu = await screen.findByRole("dialog", { name: "Save for something" });
      // Rename is for own ones only.
      expect(within(menu).queryByRole("button", { name: "Rename" })).toBeNull();
      await user.click(within(menu).getByRole("button", { name: "Remove" }));
      let confirm = await screen.findByRole("dialog", { name: "Remove Save for something?" });
      expect(confirm).toHaveTextContent("Its jars stay.");
      await user.click(within(confirm).getByRole("button", { name: "Keep it" }));
      expect((await saved()).length).toBe(2);
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "More for Save for something",
        }),
      );
      await user.click(
        within(await screen.findByRole("dialog", { name: "Save for something" })).getByRole(
          "button",
          { name: "Remove" },
        ),
      );
      confirm = await screen.findByRole("dialog", { name: "Remove Save for something?" });
      await user.click(within(confirm).getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(rowLabels(card)).toEqual(["A habit to build"]));
      expect(await goalById(travel.id)).toMatchObject({ status: "active", priority_id: null });
      expect(within(card).getByRole("list", { name: "Not linked yet" })).toHaveTextContent(
        "Travel",
      );
      expect(screen.getByText("Save for something removed. Its jars stay.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(rowLabels(card)).toEqual(["Save for something", "A habit to build"]),
      );
      await waitFor(async () => expect((await goalById(travel.id))?.priority_id).toBe(save.id));
    });

    it("Rename an own one, checked like a name", async () => {
      const user = userEvent.setup();
      await setPriorities([prio("own", "Bike"), prio("own", "Boat")]);
      const { card } = await openHome();
      await user.click(within(row(card, "Bike")).getByRole("button", { name: "More for Bike" }));
      await user.click(
        within(await screen.findByRole("dialog", { name: "Bike" })).getByRole("button", {
          name: "Rename",
        }),
      );
      const sheet = await screen.findByRole("dialog", { name: "Rename Bike" });
      const box = within(sheet).getByLabelText("Name, up to 10 characters");
      await user.clear(box);
      await user.click(within(sheet).getByRole("button", { name: "Save" }));
      expect(await within(sheet).findByRole("alert")).toHaveTextContent("Type a name.");
      await user.type(box, "Boat");
      await user.click(within(sheet).getByRole("button", { name: "Save" }));
      expect(await within(sheet).findByRole("alert")).toHaveTextContent(
        "You have that one already.",
      );
      await user.clear(box);
      await user.type(box, "E-bike");
      await user.click(within(sheet).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(rowLabels(card)).toEqual(["E-bike", "Boat"]));
    });

    it("Edit adds and removes in the menu; a removed one's jars stay, with Undo", async () => {
      const user = userEvent.setup();
      const save = prio("save");
      const habit = prio("habit", "", { no_jar: true });
      await setPriorities([save, habit]);
      const travel = await jar("Travel", { priority_id: save.id });
      const { card } = await openHome();
      await user.click(within(card).getByRole("button", { name: "Edit" }));
      expect(chip(card, "Save for something")).toHaveTextContent(/^1Save/);
      expect(chip(card, "A habit")).toHaveTextContent(/^2A habit/);
      await user.click(chip(card, "Save for something"));
      await user.click(chip(card, "Retire someday"));
      await user.click(within(card).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(rowLabels(card)).toEqual(["A habit to build", "Retire someday"]));
      // Kept ones keep what they had.
      expect((await saved())[0]?.no_jar).toBe(true);
      expect((await goalById(travel.id))?.priority_id).toBeNull();
      expect(screen.getByText("Save for something removed. Its jars stay.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(rowLabels(card)).toEqual(["Save for something", "A habit to build"]),
      );
      await waitFor(async () => expect((await goalById(travel.id))?.priority_id).toBe(save.id));
      // Cancel changes nothing.
      await user.click(within(card).getByRole("button", { name: "Edit" }));
      await user.click(chip(card, "A habit"));
      await user.click(within(card).getByRole("button", { name: "Cancel" }));
      expect(rowLabels(card)).toEqual(["Save for something", "A habit to build"]);
    });

    it("drag and Move up / down save at once and hold after a reload", async () => {
      const user = userEvent.setup();
      await setPriorities([prio("save"), prio("habit"), prio("own", "Bike")]);
      const { view, card } = await openHome();
      await user.click(within(card).getByRole("button", { name: "Move Bike up" }));
      await waitFor(async () =>
        expect((await saved()).map((p) => p.label)).toEqual([
          "Save for something",
          "Bike",
          "A habit to build",
        ]),
      );
      expect(
        within(card).getByRole("button", { name: "Move Save for something up" }),
      ).toBeDisabled();
      const handle = within(card).getByRole("button", { name: "Drag A habit to build" });
      fireEvent.pointerDown(handle, { pointerId: 1, clientY: 0 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientY: 0 });
      fireEvent.pointerUp(handle, { pointerId: 1, clientY: 0 });
      await waitFor(async () =>
        expect((await saved()).map((p) => p.label)).toEqual([
          "A habit to build",
          "Save for something",
          "Bike",
        ]),
      );
      view.unmount();
      const again = (await openHome()).card;
      await waitFor(() =>
        expect(rowLabels(again)).toEqual(["A habit to build", "Save for something", "Bike"]),
      );
    });

    it("the jar order on Goals stays its own", async () => {
      const user = userEvent.setup();
      const a = prio("own", "A");
      const b = prio("own", "B");
      await setPriorities([a, b]);
      const ja = await jar("Jar A", { priority_id: a.id, priority: 0 });
      const jb = await jar("Jar B", { priority_id: b.id, priority: 1 });
      const { card } = await openHome();
      await user.click(within(card).getByRole("button", { name: "Move B up" }));
      await waitFor(async () => expect((await saved()).map((p) => p.label)).toEqual(["B", "A"]));
      expect((await goalById(ja.id))?.priority).toBe(0);
      expect((await goalById(jb.id))?.priority).toBe(1);
    });

    it("a full plan: the sheet says so with See plans, and nothing is made", async () => {
      const user = userEvent.setup();
      await setPriorities([prio("save")]);
      await jar("One");
      await jar("Two");
      const { card } = await openHome("/", freeBilling());
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      const sheet = await screen.findByRole("dialog", { name: "A jar for Save for something" });
      const limit = await within(sheet).findByRole("status", { name: "Plan limit" });
      expect(limit).toHaveTextContent("Your plan holds 2 jars.");
      expect(within(limit).getByRole("link", { name: "See plans" })).toHaveAttribute(
        "href",
        "/me/plan",
      );
      expect(await db().goals.count()).toBe(2);
    });

    it("the cap reached while the sheet is open: Make it shows the limit", async () => {
      const user = userEvent.setup();
      await setPriorities([prio("save")]);
      await jar("One");
      const { card } = await openHome("/", freeBilling());
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      const sheet = await screen.findByRole("dialog", { name: "A jar for Save for something" });
      const make = within(sheet).getByRole("button", { name: "Make it" });
      await jar("Two");
      await user.click(make).catch(() => undefined);
      expect(await within(sheet).findByRole("status", { name: "Plan limit" })).toBeInTheDocument();
      expect(await db().goals.count()).toBe(2);
    });
  });

  describe("ways in", () => {
    it("Goals with no goals: What matters to you? and Pick my priorities, + New kept", async () => {
      const user = userEvent.setup();
      installFakeApi({ session: readySession() });
      renderApp("/goals");
      const link = await screen.findByRole("link", { name: "Pick my priorities" });
      expect(
        screen.getByRole("heading", { level: 2, name: "What matters to you?" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "+ New" })).toHaveAttribute("href", "/goals/new");
      await user.click(link);
      expect(await theCard()).toHaveAttribute("id", "priorities");
    });

    it("Make Qash yours opens the card, and the step is done once a priority exists", async () => {
      const user = userEvent.setup();
      installFakeApi({ session: readySession() });
      renderApp("/setup");
      const list = await screen.findByRole("list", { name: "Things to set up" });
      const first = (await within(list).findAllByRole("link"))[0] as HTMLElement;
      expect(first).toHaveTextContent("What matters to you?");
      expect(first).toHaveAttribute("href", "/?focus=priorities");
      expect(first).not.toHaveTextContent("Done");
      // A jar alone does not finish it: a priority does.
      await jar("Bike");
      await new Promise((r) => setTimeout(r, 100));
      expect(first).not.toHaveTextContent("Done");
      await setPriorities([prio("save")]);
      await waitFor(() => expect(first).toHaveTextContent("Done"));
      await user.click(first);
      expect(await theCard()).toBeInTheDocument();
    });

    it("/setup/goals goes to the card", async () => {
      const { card } = await openHome("/setup/goals");
      expect(card).toHaveAttribute("id", "priorities");
      expect(screen.getByRole("heading", { level: 1 })).not.toHaveTextContent("What matters");
    });

    it("is found by search, and opens the card", () => {
      const ctx = {
        entitlements: {
          ...FREE_ENTITLEMENTS,
          ...(fakeEntitlements("private") as Partial<typeof FREE_ENTITLEMENTS>),
        },
        installed: false,
      } as SearchContext;
      const hit = search("what matters", ctx).find((r) => r.entry.id === "priorities");
      expect(hit?.entry).toMatchObject({ path: "/?focus=priorities", target: "priorities" });
      expect(search("my priorities", ctx).some((r) => r.entry.id === "priorities")).toBe(true);
    });
  });

  describe("words, looks and sizes", () => {
    it("no copy ranks or suggests an order", async () => {
      const user = userEvent.setup();
      const { card } = await openHome();
      expect(card.textContent).not.toMatch(RANKING);
      await user.click(within(card).getByRole("button", { name: "+ Your own" }));
      expect(card.textContent).not.toMatch(RANKING);
      await pickAndSave(user, card, SIX);
      await jar("Car");
      await waitFor(() =>
        expect(within(card).getByRole("list", { name: "Not linked yet" })).toBeInTheDocument(),
      );
      expect(card.textContent).not.toMatch(RANKING);
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      const sheet = await screen.findByRole("dialog");
      expect(sheet.textContent).not.toMatch(RANKING);
    });

    it.each([
      [390, false],
      [1440, true],
    ])("passes axe at %ipx (dark %s), menu and list", async (width, dark) => {
      const user = userEvent.setup();
      setViewportWidth(width);
      setSystemDark(dark);
      const { card } = await openHome();
      expect((await axe.run(card, rules)).violations).toEqual([]);
      await pickAndSave(user, card, ["Save for something", "A habit to build"]);
      await jar("Car");
      const p = (await saved())[0] as Priority;
      await jar("Travel", { priority_id: p.id });
      await waitFor(() =>
        expect(within(card).getByRole("list", { name: "Not linked yet" })).toBeInTheDocument(),
      );
      expect((await axe.run(card, rules)).violations).toEqual([]);
      await user.click(
        within(row(card, "A habit to build")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      const sheet = await screen.findByRole("dialog");
      expect((await axe.run(sheet, rules)).violations).toEqual([]);
    });

    it.each([320, 390, 1024, 1440, 1920])("one list, under Goals, at %ipx", async (width) => {
      setViewportWidth(width);
      await setPriorities([prio("save"), prio("own", "🐶🐱🐭 Fund!")]);
      const { card } = await openHome();
      // Under its parent (December 14, 2026), in its short-card wrapper.
      expect(card.closest("#home-group-goals")).not.toBeNull();
      expect(card.closest(".short-card")).not.toBeNull();
      expect(card).toHaveClass("prio");
      expect(card.querySelectorAll(".prio__list")).toHaveLength(1);
      noBadNumbers();
    });

    it("Hide amounts: the shaping sheet reads $•••", async () => {
      const user = userEvent.setup();
      setAmountsHidden(true);
      await setPriorities([prio("save")]);
      const { card } = await openHome();
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      const sheet = await screen.findByRole("dialog", { name: "A jar for Save for something" });
      expect(sheet.querySelector(".sk-sentence__text")?.textContent?.replace(/\s+/g, " ")).toBe(
        "Save $••• for Travel by Apr 10, 2027",
      );
      expect(card.textContent).not.toMatch(/\$[0-9]/);
    });
  });

  describe("when things go wrong", () => {
    it("junk settings heal: unknown kinds and repeats dropped, own names checked", async () => {
      const junk = [
        null,
        5,
        "x",
        [],
        { id: "a", kind: "bogus", label: "Nope" },
        { id: "b", kind: "save", label: "Hacked", created_at: 7, no_jar: "yes" },
        { id: "b", kind: "habit" },
        { id: "c", kind: "save" },
        { id: "", kind: "habit" },
        { id: "d", kind: "own", label: "   " },
        { id: "e", kind: "own", label: "x".repeat(50) },
        { id: "f", kind: "own", label: "  Bike  " },
        { id: "g", kind: "own" },
        { id: "h", kind: "retire", no_jar: true },
      ];
      expect(await readPriorities(junk)).toEqual([
        { id: "b", kind: "save", label: "Save for something", created_at: "" },
        { id: "f", kind: "own", label: "Bike", created_at: "" },
        { id: "h", kind: "retire", label: "Retire someday", created_at: "", no_jar: true },
      ]);
      expect(await readPriorities({ not: "a list" })).toEqual([]);
      expect(await readPriorities(undefined)).toEqual([]);
      await db().settings.put({ key: PRIORITIES_SETTING, value: junk, updated_at: "2026-10-01" });
      const { card } = await openHome();
      await waitFor(() =>
        expect(rowLabels(card)).toEqual(["Save for something", "Bike", "Retire someday"]),
      );
      noBadNumbers();
    });

    it("twenty priorities: all listed, the last one moves", async () => {
      const user = userEvent.setup();
      const many = [
        ...(["cushion", "payoff", "save", "spend_less", "retire", "habit"] as const).map((k) =>
          prio(k),
        ),
        ...Array.from({ length: 14 }, (_, i) => prio("own", `Own ${i + 1}`)),
      ];
      await setPriorities(many);
      const { card } = await openHome();
      await waitFor(() => expect(rowLabels(card)).toHaveLength(20));
      await user.click(within(card).getByRole("button", { name: "Move Own 14 up" }));
      await waitFor(async () => expect((await saved())[18]?.label).toBe("Own 14"));
      expect(card).toHaveTextContent("20 priorities · 0 with a jar");
      noBadNumbers();
    });

    it("a linked jar deleted or removed: the priority asks again, nothing breaks", async () => {
      const p = prio("save");
      await setPriorities([p]);
      const a = await jar("Travel", { priority_id: p.id });
      const { card } = await openHome();
      await within(row(card, "Save for something")).findByRole("link", { name: /Travel/ });
      await db().goals.update(a.id, { status: "archived" });
      await waitFor(() =>
        expect(
          within(row(card, "Save for something")).getByRole("button", {
            name: "Make a jar (suggested)",
          }),
        ).toBeInTheDocument(),
      );
      const b = await jar("Bike", { priority_id: p.id });
      await within(row(card, "Save for something")).findByRole("link", { name: /Bike/ });
      await db().goals.delete(b.id);
      await waitFor(() =>
        expect(within(row(card, "Save for something")).queryByRole("link")).toBeNull(),
      );
      // A jar pointing at a priority that is gone reads as not linked yet.
      await jar("Orphan", { priority_id: "p-gone" });
      await waitFor(() =>
        expect(within(card).getByRole("list", { name: "Not linked yet" })).toHaveTextContent(
          "Orphan",
        ),
      );
      noBadNumbers();
    });

    it("a priority removed while its Make a jar sheet is open: the sheet closes, nothing made", async () => {
      const user = userEvent.setup();
      const p = prio("save");
      await setPriorities([p, prio("habit")]);
      const { card } = await openHome();
      await user.click(
        within(row(card, "Save for something")).getByRole("button", {
          name: "Make a jar (suggested)",
        }),
      );
      await screen.findByRole("dialog", { name: "A jar for Save for something" });
      // Removed elsewhere (another device's sync).
      await changePriorities(db(), (now) => now.filter((x) => x.id !== p.id));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await db().goals.count()).toBe(0);
      expect(rowLabels(card)).toEqual(["A habit to build"]);
    });
  });
});

// The old Jars and Rainy day funds cards folded in (owner, December 10, 2026: "fold both in").
describe("every jar on Home lives in What matters to you", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    await seedDefaults(db());
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a linked jar shows saved of target with a bar; no Jars or Rainy day cards of their own", async () => {
    const save = prio("save");
    await setPriorities([save]);
    const car = await jar("Car", { priority_id: save.id });
    await addGoalEvent(db(), car.id, "deposit", "2026-10-02", 25000);
    const { card } = await openHome();
    const line = within(row(card, "Save for something")).getByRole("link", { name: /Car/ });
    await waitFor(() => expect(line).toHaveTextContent("$250.00 of $1,000.00"));
    expect(line.querySelector(".goal-row__fill")).toHaveStyle({ width: "25%" });
    expect(screen.queryByRole("region", { name: /^Jars · / })).toBeNull();
    expect(screen.queryByRole("region", { name: "Rainy day funds" })).toBeNull();
    expect(within(card).getByRole("link", { name: "Open Goals" })).toHaveAttribute(
      "href",
      "/goals",
    );
  });

  it("rainy day funds group at the end: a started one with its bar, the rest to start, Not now", async () => {
    const user = userEvent.setup();
    await setPriorities([prio("save")]);
    await jar("Car repair");
    const { card } = await openHome();
    const rainy = within(card).getByRole("list", { name: "Rainy day funds" });
    // Started: a jar line, never under Not linked yet.
    expect(within(rainy).getByRole("link", { name: /Car repair/ })).toBeInTheDocument();
    expect(within(card).queryByRole("list", { name: "Not linked yet" })).toBeNull();
    // Still to start: Home fix and Medical, each opening the same sheet as on Goals.
    await user.click(within(rainy).getByRole("button", { name: "Start Home fix" }));
    expect(await screen.findByRole("dialog", { name: "Start Home fix" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(within(card).getByRole("button", { name: "Not now" }));
    await waitFor(() =>
      expect(within(rainy).queryByRole("button", { name: "Start Medical" })).toBeNull(),
    );
    // The started jar stays.
    expect(within(card).getByRole("link", { name: /Car repair/ })).toBeInTheDocument();
  });
});
