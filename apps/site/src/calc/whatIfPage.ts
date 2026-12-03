/**
 * Wires the What if page (src/pages/what-if.astro): one scenario shown at a time by the link
 * the visitor picked, live answers as they type, and Build your own's drag-and-drop plan. Only
 * the plan is kept, in this browser's localStorage; nothing is ever sent.
 */
import { todayIso } from "./debtCalc.ts";
import { type Result, SCENARIOS } from "./whatIf.ts";
import {
  BLOCKS,
  type Block,
  type BlockKind,
  type Line,
  MAX_BLOCKS,
  MAX_DEBT_ROWS,
  type PlanResult,
  type PlanState,
  parseStored,
  runPlan,
  START,
  STORE_KEY,
} from "./whatIfBuilder.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

function initTabs(): void {
  const panels = Array.from(document.querySelectorAll<HTMLElement>(".wi-panel"));
  const tabs = Array.from(document.querySelectorAll<HTMLAnchorElement>(".wi-tab"));
  const keys = new Set(panels.map((p) => p.id));
  const show = (key: string, focus: boolean) => {
    const pick = keys.has(key) ? key : "build";
    for (const p of panels) p.hidden = p.id !== pick;
    for (const t of tabs) {
      if (t.dataset.tab === pick) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    }
    if (focus) byId(`${pick}-h`)?.focus();
  };
  for (const p of panels) p.querySelector("h2")?.setAttribute("tabindex", "-1");
  show(location.hash.slice(1), false);
  window.addEventListener("hashchange", () => show(location.hash.slice(1), true));
}

function fillAnswer(
  box: HTMLElement,
  r: { word: string; tone: string; line: string; details: string[] },
) {
  const word = box.querySelector<HTMLElement>('[data-out="word"]');
  const line = box.querySelector<HTMLElement>('[data-out="line"]');
  const details = box.querySelector<HTMLElement>('[data-out="details"]');
  if (word) {
    word.textContent = r.word;
    word.dataset.tone = r.tone;
  }
  if (line) line.textContent = r.line;
  details?.replaceChildren(
    ...r.details.map((d) => {
      const li = document.createElement("li");
      li.textContent = d;
      return li;
    }),
  );
}

function bars(result: Result): HTMLElement[] {
  const top = Math.max(1, ...result.bars.map((b) => b.value));
  return result.bars.map((b) => {
    const row = document.createElement("div");
    row.className = "wi-bar";
    const label = document.createElement("span");
    label.className = "wi-bar__label";
    label.textContent = b.label;
    const track = document.createElement("span");
    track.className = "wi-bar__track";
    const fill = document.createElement("span");
    fill.className = `wi-bar__fill wi-bar__fill--${b.tone}`;
    fill.style.width = `${Math.max(2, Math.round((b.value / top) * 100))}%`;
    track.append(fill);
    const text = document.createElement("span");
    text.className = "wi-bar__text";
    text.textContent = b.text;
    row.append(label, track, text);
    return row;
  });
}

function initScenarios(asOf: string): void {
  for (const s of SCENARIOS) {
    const form = document.querySelector<HTMLFormElement>(`form[data-scenario="${s.key}"]`);
    const box = document.querySelector<HTMLElement>(`[data-result="${s.key}"]`);
    const error = form?.querySelector<HTMLElement>('[data-out="error"]');
    if (!form || !box) continue;
    const update = (focus: boolean) => {
      const v: Record<string, string> = {};
      for (const f of s.fields) v[f.id] = byId<HTMLInputElement>(`${s.key}-${f.id}`)?.value ?? "";
      const answer = s.run(v, asOf);
      if ("problem" in answer) {
        if (error) {
          error.textContent = answer.problem.message;
          error.hidden = false;
        }
        box.hidden = true;
        if (focus) byId(`${s.key}-${answer.problem.field}`)?.focus();
        return;
      }
      if (error) error.hidden = true;
      box.hidden = false;
      fillAnswer(box, answer.result);
      box.querySelector('[data-out="bars"]')?.replaceChildren(...bars(answer.result));
    };
    form.addEventListener("input", () => update(false));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      update(true);
    });
    update(false);
  }
}

function load(): PlanState {
  try {
    return parseStored(window.localStorage.getItem(STORE_KEY)) ?? structuredClone(START);
  } catch {
    return structuredClone(START);
  }
}

function keep(state: PlanState): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // Private windows and blocked storage: the plan still works, it just isn't kept.
  }
}

const SVG = "http://www.w3.org/2000/svg";

/** Debt and savings over time, now (dashed) and with the plan (solid). */
function chart(before: Line[], after: Line[], words: string): SVGSVGElement {
  const w = 600;
  const h = 220;
  const pad = 8;
  const all = [...before, ...after];
  const top = Math.max(1, ...all.map((p) => Math.max(p.debt ?? 0, p.savings)));
  const last = Math.max(1, after.length - 1);
  const x = (m: number) => pad + ((w - 2 * pad) * m) / last;
  const y = (v: number) => h - pad - ((h - 2 * pad) * v) / top;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", words);
  const path = (pts: Line[], pick: (p: Line) => number | null, cls: string) => {
    const d = pts
      .filter((p) => pick(p) !== null)
      .map((p, i) => `${i ? "L" : "M"}${x(p.month).toFixed(1)},${y(pick(p) as number).toFixed(1)}`)
      .join("");
    const el = document.createElementNS(SVG, "path");
    el.setAttribute("d", d);
    el.setAttribute("class", cls);
    svg.append(el);
  };
  path(before, (p) => p.debt, "wi-line wi-line--debt wi-line--now");
  path(before, (p) => p.savings, "wi-line wi-line--save wi-line--now");
  path(after, (p) => p.debt, "wi-line wi-line--debt");
  path(after, (p) => p.savings, "wi-line wi-line--save");
  return svg;
}

function legend(): HTMLElement {
  const p = document.createElement("p");
  p.className = "wi-legend";
  p.setAttribute("aria-hidden", "true");
  const keys: [string, string][] = [
    ["wi-key wi-key--debt", "Debt"],
    ["wi-key wi-key--save", "Savings"],
    ["wi-key wi-key--now", "Today's plan"],
  ];
  for (const [cls, text] of keys) {
    const span = document.createElement("span");
    const key = document.createElement("i");
    key.className = cls;
    span.append(key, ` ${text}`);
    p.append(span);
  }
  return p;
}

function initBuilder(asOf: string): void {
  const money_ = byId<HTMLFormElement>("plan-money");
  const list = byId<HTMLOListElement>("plan-blocks");
  const empty = byId("plan-empty");
  const error = byId("plan-error");
  const result = byId("plan-result");
  if (!money_ || !list || !result) return;
  let state = load();
  let dragFrom: number | null = null;

  const input = (id: string) => byId<HTMLInputElement>(id);
  const labelOf = (kind: BlockKind) => BLOCKS.find((b) => b.kind === kind);

  const writeMoney = () => {
    for (let i = 0; i < MAX_DEBT_ROWS; i++) {
      const d = state.debts[i];
      for (const k of ["balance", "apr", "minimum"] as const) {
        const el = input(`plan-${k}-${i}`);
        if (el) el.value = d?.[k] ?? "";
      }
    }
    for (const k of ["savings", "save", "rate", "years"] as const) {
      const el = input(`plan-${k}`);
      if (el) el.value = state[k];
    }
    for (const r of money_.querySelectorAll<HTMLInputElement>('input[name="plan-route"]'))
      r.checked = r.value === state.freedTo;
  };

  const readMoney = () => {
    state.debts = Array.from({ length: MAX_DEBT_ROWS }, (_, i) => ({
      balance: input(`plan-balance-${i}`)?.value ?? "",
      apr: input(`plan-apr-${i}`)?.value ?? "",
      minimum: input(`plan-minimum-${i}`)?.value ?? "",
    }));
    state.savings = input("plan-savings")?.value ?? "";
    state.save = input("plan-save")?.value ?? "";
    state.rate = input("plan-rate")?.value ?? "";
    state.years = input("plan-years")?.value ?? "";
    const route = money_.querySelector<HTMLInputElement>('input[name="plan-route"]:checked');
    state.freedTo = route?.value === "savings" ? "savings" : "debts";
  };

  const say = (message: string, field: string | null, focus: boolean) => {
    if (!error) return;
    error.textContent = message;
    error.hidden = false;
    if (focus && field) byId(field)?.focus();
  };

  const run = (focusField: string | null = null) => {
    keep(state);
    const answer = runPlan(state, asOf);
    if ("problem" in answer) {
      say(answer.problem.message, answer.problem.field, focusField !== null);
      result.hidden = true;
      return;
    }
    if (error) error.hidden = true;
    result.hidden = false;
    show(answer.result);
  };

  const show = (r: PlanResult) => {
    fillAnswer(result, r);
    const words = `${r.word}. ${r.line}`;
    const axis = document.createElement("p");
    axis.className = "wi-axis";
    axis.setAttribute("aria-hidden", "true");
    const years = Math.round((r.after.length - 1) / 12);
    const start = document.createElement("span");
    start.textContent = "Today";
    const end = document.createElement("span");
    end.textContent = `In ${years} year${years === 1 ? "" : "s"}`;
    axis.append(start, end);
    result
      .querySelector('[data-out="chart"]')
      ?.replaceChildren(chart(r.before, r.after, words), axis, legend());
  };

  const add = (kind: BlockKind, at: number = state.blocks.length) => {
    if (state.blocks.length >= MAX_BLOCKS) {
      say(`Up to ${MAX_BLOCKS} changes.`, null, false);
      return;
    }
    const block: Block = { kind, amount: labelOf(kind)?.value ?? "" };
    state.blocks.splice(at, 0, block);
    drawBlocks();
    run();
    input(`block-${at}`)?.focus();
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= state.blocks.length || from === to) return;
    const [b] = state.blocks.splice(from, 1);
    if (b) state.blocks.splice(to, 0, b);
    drawBlocks();
    run();
  };

  const button = (text: string, label: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wi-mini";
    b.textContent = text;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  };

  const drawBlocks = () => {
    list.replaceChildren(
      ...state.blocks.map((b, i) => {
        const meta = labelOf(b.kind);
        const name = meta?.label ?? b.kind;
        const li = document.createElement("li");
        li.className = "wi-item";
        li.draggable = true;
        li.dataset.index = String(i);
        const grip = document.createElement("span");
        grip.className = "wi-item__grip";
        grip.setAttribute("aria-hidden", "true");
        grip.textContent = "⋮⋮";
        const text = document.createElement("label");
        text.className = "wi-item__label";
        text.htmlFor = `block-${i}`;
        text.textContent = `${name}, $`;
        const hint = document.createElement("span");
        hint.className = "wi-block__hint";
        hint.textContent = meta?.hint ?? "";
        const box = document.createElement("input");
        box.id = `block-${i}`;
        box.inputMode = "decimal";
        box.autocomplete = "off";
        box.value = b.amount;
        box.addEventListener("input", () => {
          const block = state.blocks[i];
          if (block) block.amount = box.value;
          run();
        });
        const tools = document.createElement("span");
        tools.className = "wi-item__tools";
        tools.append(
          button("↑", `Move ${name} up`, () => {
            if (i === 0) return say("It's already first.", null, false);
            move(i, i - 1);
            list
              .querySelectorAll<HTMLButtonElement>(".wi-item")
              [i - 1]?.querySelector("button")
              ?.focus();
          }),
          button("↓", `Move ${name} down`, () => {
            if (i === state.blocks.length - 1) return say("It's already last.", null, false);
            move(i, i + 1);
          }),
          button("✕", `Remove ${name}`, () => {
            state.blocks.splice(i, 1);
            drawBlocks();
            run();
          }),
        );
        const head = document.createElement("span");
        head.className = "wi-item__head";
        head.append(grip, text, hint);
        li.append(head, box, tools);
        li.addEventListener("dragstart", (e) => {
          dragFrom = i;
          e.dataTransfer?.setData("text/plain", `move:${i}`);
        });
        return li;
      }),
    );
    if (empty) empty.hidden = state.blocks.length > 0;
  };

  const dropIndex = (e: DragEvent) => {
    const items = Array.from(list.querySelectorAll<HTMLElement>(".wi-item"));
    const at = items.findIndex((li) => {
      const r = li.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    return at === -1 ? items.length : at;
  };

  for (const b of document.querySelectorAll<HTMLButtonElement>(".wi-block")) {
    const kind = b.dataset.kind as BlockKind;
    b.addEventListener("click", () => add(kind));
    b.addEventListener("dragstart", (e) => {
      dragFrom = null;
      e.dataTransfer?.setData("text/plain", `new:${kind}`);
    });
  }
  const zone = list.parentElement ?? list;
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("wi-plan--over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("wi-plan--over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("wi-plan--over");
    const data = e.dataTransfer?.getData("text/plain") ?? "";
    const at = dropIndex(e);
    if (data.startsWith("new:")) {
      const kind = data.slice(4) as BlockKind;
      if (BLOCKS.some((x) => x.kind === kind)) add(kind, at);
    } else if (data.startsWith("move:") && dragFrom !== null) {
      move(dragFrom, at > dragFrom ? at - 1 : at);
    }
    dragFrom = null;
  });

  money_.addEventListener("input", () => {
    readMoney();
    run();
  });
  money_.addEventListener("submit", (e) => {
    e.preventDefault();
    readMoney();
    run("focus");
  });
  byId("plan-reset")?.addEventListener("click", () => {
    state = structuredClone(START);
    writeMoney();
    drawBlocks();
    run();
  });

  writeMoney();
  drawBlocks();
  run();
}

export function initWhatIf(): void {
  const asOf = todayIso();
  initTabs();
  initScenarios(asOf);
  initBuilder(asOf);
}
