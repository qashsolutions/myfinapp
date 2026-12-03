/**
 * Wires the What if page (src/pages/what-if.astro; redesigned December 3, 2026): the question
 * menu (a sticky list on a computer, a list that opens on a phone), live answers with a chart
 * you can read point by point, suggested-value chips, the answer dock on a phone, and Build my
 * own plan's drag and drop. Only the plan is kept, in this browser's localStorage; nothing is
 * ever sent.
 */
import { money, todayIso } from "./debtCalc.ts";
import { type Chart, type Result, SCENARIOS, shortMoney } from "./whatIf.ts";
import {
  BLOCKS,
  type Block,
  type BlockKind,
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
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

/* ---------- the answer dock (phone): the open tool's answer stays in sight ---------- */

const dock = {
  el: document.querySelector<HTMLElement>(".wi-dock"),
  word: document.querySelector<HTMLElement>('[data-dock="word"]'),
  text: document.querySelector<HTMLElement>('[data-dock="text"]'),
  answers: new Map<string, { word: string; tone: string; text: string }>(),
  current: "build",
  inView: false,
  set(key: string, word: string, tone: string, text: string) {
    this.answers.set(key, { word, tone, text });
    if (key === this.current) this.show();
  },
  show() {
    const a = this.answers.get(this.current);
    if (!this.el || !this.word || !this.text) return;
    this.el.hidden = !a || this.inView;
    if (!a) return;
    this.word.textContent = a.word;
    this.word.dataset.tone = a.tone;
    this.text.textContent = a.text;
  },
};

/* ---------- the menu ---------- */

function initNav(): void {
  const panels = Array.from(document.querySelectorAll<HTMLElement>(".wi-panel"));
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-tab]"));
  const toggle = document.querySelector<HTMLButtonElement>(".wi-nav__toggle");
  const current = document.querySelector<HTMLElement>("[data-current]");
  const nav = document.querySelector<HTMLElement>(".wi-nav");
  const keys = new Set(panels.map((p) => p.id));
  const setOpen = (open: boolean) => {
    toggle?.setAttribute("aria-expanded", String(open));
    nav?.classList.toggle("wi-nav--open", open);
  };
  const show = (key: string, focus: boolean) => {
    const pick = keys.has(key) ? key : "build";
    for (const p of panels) p.hidden = p.id !== pick;
    for (const l of links) {
      if (l.dataset.tab === pick) l.setAttribute("aria-current", "page");
      else l.removeAttribute("aria-current");
    }
    const picked = links.find((l) => l.dataset.tab === pick);
    if (current)
      current.textContent =
        picked?.querySelector("strong")?.textContent ?? picked?.textContent ?? "";
    dock.current = pick;
    dock.show();
    setOpen(false);
    // A chart drawn while its tool was hidden had no width: draw it again now it shows.
    panels
      .find((p) => p.id === pick)
      ?.querySelector("form")
      ?.dispatchEvent(new Event("input", { bubbles: true }));
    if (focus) byId(`${pick}-h`)?.focus();
  };
  for (const p of panels) p.querySelector("h2")?.setAttribute("tabindex", "-1");
  toggle?.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && toggle?.getAttribute("aria-expanded") === "true") {
      setOpen(false);
      toggle.focus();
    }
  });
  show(location.hash.slice(1), false);
  window.addEventListener("hashchange", () => show(location.hash.slice(1), true));
}

/* ---------- the chart: lines over the years, read point by point ---------- */

const SVG = "http://www.w3.org/2000/svg";
const svgEl = (tag: string, attrs: Record<string, string | number>) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

export function drawChart(chart: Chart, summary: string, width = 640): HTMLElement {
  // Drawn one unit per pixel at the box's own width, so labels keep their size on a phone.
  const W = Math.max(280, Math.round(width));
  const H = W < 480 ? 210 : 260;
  const L = 56;
  const R = 12;
  const T = 12;
  const B = 30;
  const wrap = make("div", "wi-chart__wrap");
  const all = chart.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const top = Math.max(1, ...all);
  const bottom = Math.min(0, ...all);
  const n = Math.max(1, chart.x.length - 1);
  const x = (i: number) => L + ((W - L - R) * i) / n;
  const y = (v: number) => T + ((H - T - B) * (top - v)) / (top - bottom || 1);
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": summary });
  // Four gridlines with their amounts.
  for (let g = 0; g <= 3; g++) {
    const v = bottom + ((top - bottom) * g) / 3;
    const gy = y(v);
    svg.append(svgEl("line", { x1: L, x2: W - R, y1: gy, y2: gy, class: "wi-grid" }));
    const t = svgEl("text", { x: L - 8, y: gy + 4, class: "wi-tick", "text-anchor": "end" });
    t.textContent = shortMoney(Math.round(v));
    svg.append(t);
  }
  // Up to six labels along the bottom, always the first and the last.
  const every = Math.max(1, Math.ceil(chart.x.length / 6));
  chart.x.forEach((label, i) => {
    if (i % every !== 0 && i !== chart.x.length - 1) return;
    if (i !== chart.x.length - 1 && chart.x.length - 1 - i < every / 2) return;
    const t = svgEl("text", {
      x: x(i),
      y: H - 8,
      class: "wi-tick",
      "text-anchor": i === 0 ? "start" : i === chart.x.length - 1 ? "end" : "middle",
    });
    t.textContent = label;
    svg.append(t);
  });
  // The first line gets a soft fill under it and is drawn last, on top of the others.
  const order = chart.series.map((s, si) => [s, si] as const).reverse();
  order.forEach(([s, si]) => {
    const pts = s.values.map((v, i) => (v === null ? null : ([x(i), y(v)] as const)));
    const d = pts
      .map((p, i) =>
        p ? `${i && pts[i - 1] ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}` : "",
      )
      .join("");
    if (si === 0 && pts.every((p) => p)) {
      const base = y(Math.max(bottom, 0));
      svg.append(
        svgEl("path", {
          d: `${d}L${x(pts.length - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z`,
          class: `wi-area wi-area--${s.tone}`,
        }),
      );
    }
    svg.append(
      svgEl("path", {
        d,
        class: `wi-plot wi-plot--${s.tone}${s.dashed ? " wi-plot--dashed" : ""}`,
      }),
    );
  });
  // Reading a point: a line and a note follow the pointer.
  const cursor = svgEl("line", { y1: T, y2: H - B, class: "wi-cursor", visibility: "hidden" });
  svg.append(cursor);
  const tip = make("div", "wi-tip");
  tip.hidden = true;
  const read = (clientX: number) => {
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(chart.x.length - 1, Math.round(((px - L) / (W - L - R)) * n)));
    cursor.setAttribute("x1", String(x(i)));
    cursor.setAttribute("x2", String(x(i)));
    cursor.setAttribute("visibility", "visible");
    tip.replaceChildren(
      make("strong", undefined, chart.x[i] ?? ""),
      ...chart.series.map((s) => {
        const row = make("span", "wi-tip__row");
        row.append(
          make("i", `wi-key wi-key--${s.tone}${s.dashed ? " wi-key--dashed" : ""}`),
          `${s.label} `,
        );
        const v = s.values[i];
        row.append(make("b", undefined, v === null || v === undefined ? "–" : money(v)));
        return row;
      }),
    );
    tip.hidden = false;
    const left = (x(i) / W) * 100;
    tip.style.left = `${Math.min(70, Math.max(0, left - 15))}%`;
  };
  svg.addEventListener("pointermove", (e) => read(e.clientX));
  svg.addEventListener("pointerdown", (e) => read(e.clientX));
  svg.addEventListener("pointerleave", () => {
    tip.hidden = true;
    cursor.setAttribute("visibility", "hidden");
  });
  const legend = make("p", "wi-legend");
  legend.setAttribute("aria-hidden", "true");
  for (const s of chart.series) {
    const item = make("span");
    item.append(
      make("i", `wi-key wi-key--${s.tone}${s.dashed ? " wi-key--dashed" : ""}`),
      ` ${s.label}`,
    );
    legend.append(item);
  }
  wrap.append(svg, tip, legend);
  return wrap;
}

/* ---------- answers ---------- */

function fill(
  box: HTMLElement,
  r: { word: string; tone: string; headline?: string; line: string; details: string[] },
) {
  const set = (key: string, text: string) => {
    const el = box.querySelector<HTMLElement>(`[data-out="${key}"]`);
    if (el) {
      el.textContent = text;
      el.hidden = text === "";
    }
  };
  set("word", r.word);
  const word = box.querySelector<HTMLElement>('[data-out="word"]');
  if (word) word.dataset.tone = r.tone;
  set("headline", r.headline ?? "");
  set("line", r.line);
  box
    .querySelector('[data-out="details"]')
    ?.replaceChildren(...r.details.map((d) => make("li", undefined, d)));
}

function bars(result: Result): HTMLElement[] {
  const top = Math.max(1, ...result.bars.map((b) => b.value));
  return result.bars.map((b) => {
    const row = make("div", "wi-bar");
    const head = make("p", "wi-bar__head");
    head.append(make("span", "wi-bar__label", b.label), make("span", "wi-bar__text", b.text));
    const track = make("span", "wi-bar__track");
    const fillEl = make("span", `wi-bar__fill wi-bar__fill--${b.tone}`);
    fillEl.style.width = `${Math.max(3, Math.round((b.value / top) * 100))}%`;
    track.append(fillEl);
    row.append(head, track);
    return row;
  });
}

function table(box: HTMLElement, t: Result["table"]) {
  const holder = box.querySelector<HTMLDetailsElement>('[data-out="table"]');
  if (!holder) return;
  holder.hidden = !t;
  if (!t) return;
  holder.querySelector("thead tr")?.replaceChildren(
    ...t.head.map((h) => {
      const th = make("th", undefined, h);
      th.scope = "col";
      return th;
    }),
  );
  holder.querySelector("tbody")?.replaceChildren(
    ...t.rows.map((r) => {
      const tr = make("tr");
      r.forEach((cell, i) => {
        if (i === 0) {
          const th = make("th", undefined, cell);
          th.scope = "row";
          tr.append(th);
        } else tr.append(make("td", undefined, cell));
      });
      return tr;
    }),
  );
}

function initChips(): void {
  for (const chip of document.querySelectorAll<HTMLButtonElement>(".wi-chip")) {
    const input = byId<HTMLInputElement>(chip.dataset.for ?? "");
    const mark = () => {
      for (const c of chip.parentElement?.querySelectorAll<HTMLButtonElement>(".wi-chip") ?? [])
        c.setAttribute("aria-pressed", String(input?.value.trim() === c.dataset.chip));
    };
    chip.addEventListener("click", () => {
      if (!input) return;
      input.value = chip.dataset.chip ?? "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    input?.addEventListener("input", mark);
    mark();
  }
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
        box.classList.add("wi-answer--stale");
        if (focus) byId(`${s.key}-${answer.problem.field}`)?.focus();
        return;
      }
      if (error) error.hidden = true;
      box.classList.remove("wi-answer--stale");
      const r = answer.result;
      fill(box, r);
      const words = `${r.word}. ${r.headline ?? ""} ${r.line}`.trim();
      const holder = box.querySelector<HTMLElement>('[data-out="chart"]');
      holder?.replaceChildren(
        ...(r.chart ? [drawChart(r.chart, words, holder.clientWidth || 640)] : []),
      );
      box.querySelector('[data-out="bars"]')?.replaceChildren(...bars(r));
      table(box, r.table);
      dock.set(s.key, r.word, r.tone, r.headline ? `${r.headline} ${r.line}` : r.line);
    };
    form.addEventListener("input", () => update(false));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      update(true);
    });
    update(false);
  }
}

/* ---------- Build my own plan ---------- */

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

function planChart(r: PlanResult): Chart {
  const years = (r.after.length - 1) / 12;
  const step = years > 10 ? 12 : years > 3 ? 6 : 3;
  const idx = r.after.map((_, i) => i).filter((i) => i % step === 0 || i === r.after.length - 1);
  const label = (m: number) => (m === 0 ? "Today" : m % 12 === 0 ? `Year ${m / 12}` : `${m} mo`);
  return {
    x: idx.map((i) => label(r.after[i]?.month ?? i)),
    series: [
      {
        label: "Savings, with changes",
        tone: "a",
        values: idx.map((i) => r.after[i]?.savings ?? null),
      },
      {
        label: "Debt, with changes",
        tone: "debt",
        values: idx.map((i) => r.after[i]?.debt ?? null),
      },
      {
        label: "Savings, as is",
        tone: "b",
        dashed: true,
        values: idx.map((i) => r.before[i]?.savings ?? null),
      },
      {
        label: "Debt, as is",
        tone: "debt",
        dashed: true,
        values: idx.map((i) => r.before[i]?.debt ?? null),
      },
    ],
  };
}

function initBuilder(asOf: string): void {
  const form = byId<HTMLFormElement>("plan-money");
  const list = byId<HTMLOListElement>("plan-blocks");
  const empty = byId("plan-empty");
  const error = byId("plan-error");
  const result = byId("plan-result");
  const addDebt = byId<HTMLButtonElement>("plan-add-debt");
  if (!form || !list || !result) return;
  let state = load();
  let dragFrom: number | null = null;
  const input = (id: string) => byId<HTMLInputElement>(id);
  const info = (kind: BlockKind) => BLOCKS.find((b) => b.kind === kind);
  const rows = Array.from(form.querySelectorAll<HTMLElement>("[data-debt-row]"));

  // Debt rows past the first show once they hold something or are asked for.
  const shown = () => rows.filter((r) => !r.hidden).length;
  const showRows = (n: number) => {
    rows.forEach((r, i) => {
      r.hidden = i >= n;
    });
    if (addDebt) addDebt.hidden = n >= MAX_DEBT_ROWS;
  };

  const writeMoney = () => {
    for (let i = 0; i < MAX_DEBT_ROWS; i++) {
      const d = state.debts[i];
      for (const k of ["balance", "apr", "minimum"] as const) {
        const el = input(`plan-${k}-${i}`);
        if (el) el.value = d?.[k] ?? "";
      }
    }
    const used = state.debts.reduce(
      (n, d, i) => (d.balance.trim() || d.apr.trim() || d.minimum.trim() ? i + 1 : n),
      0,
    );
    showRows(Math.max(1, used));
    for (const k of ["savings", "save", "rate", "years"] as const) {
      const el = input(`plan-${k}`);
      if (el) el.value = state[k];
    }
    for (const r of form.querySelectorAll<HTMLInputElement>('input[name="plan-route"]'))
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
    const route = form.querySelector<HTMLInputElement>('input[name="plan-route"]:checked');
    state.freedTo = route?.value === "savings" ? "savings" : "debts";
  };

  const say = (message: string, field: string | null, focus: boolean) => {
    if (!error) return;
    error.textContent = message;
    error.hidden = false;
    if (focus && field) byId(field)?.focus();
  };

  const run = (focus = false) => {
    keep(state);
    const answer = runPlan(state, asOf);
    if ("problem" in answer) {
      say(answer.problem.message, answer.problem.field, focus);
      result.classList.add("wi-answer--stale");
      return;
    }
    if (error) error.hidden = true;
    result.classList.remove("wi-answer--stale");
    const r = answer.result;
    const [head, ...rest] = r.line.split(" · ");
    fill(result, {
      word: r.word,
      tone: r.tone,
      headline: undefined,
      line: [head, ...rest].join(" · "),
      details: r.details,
    });
    const holder = result.querySelector<HTMLElement>('[data-out="chart"]');
    holder?.replaceChildren(
      drawChart(planChart(r), `${r.word}. ${r.line}`, holder.clientWidth || 640),
    );
    dock.set("build", r.word, r.tone, r.line);
  };

  const mini = (text: string, label: string, onClick: () => void) => {
    const b = make("button", "wi-mini", text);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= state.blocks.length || from === to) return;
    const [b] = state.blocks.splice(from, 1);
    if (b) state.blocks.splice(to, 0, b);
    draw();
    run();
  };

  const add = (kind: BlockKind, at: number = state.blocks.length) => {
    if (state.blocks.length >= MAX_BLOCKS) return say(`Up to ${MAX_BLOCKS} changes.`, null, false);
    const block: Block = { kind, amount: info(kind)?.value ?? "" };
    state.blocks.splice(at, 0, block);
    draw();
    run();
    input(`block-${at}`)?.focus();
  };

  const draw = () => {
    list.replaceChildren(
      ...state.blocks.map((b, i) => {
        const meta = info(b.kind);
        const name = meta?.label ?? b.kind;
        const li = make("li", "wi-item");
        li.draggable = true;
        const head = make("div", "wi-item__head");
        head.append(make("span", "wi-item__grip", "⋮⋮"));
        const lab = make("label", "wi-item__label", name);
        lab.htmlFor = `block-${i}`;
        head.append(lab, make("span", "wi-block__hint", meta?.hint ?? ""));
        const box = make("div", "wi-input wi-input--sm");
        box.append(make("span", "wi-adorn", "$"));
        const amount = make("input");
        amount.id = `block-${i}`;
        amount.inputMode = "decimal";
        amount.autocomplete = "off";
        amount.value = b.amount;
        amount.addEventListener("input", () => {
          const block = state.blocks[i];
          if (block) block.amount = amount.value;
          run();
        });
        box.append(amount);
        const tools = make("span", "wi-item__tools");
        tools.append(
          mini("↑", `Move ${name} up`, () =>
            i === 0 ? say("It's already first.", null, false) : move(i, i - 1),
          ),
          mini("↓", `Move ${name} down`, () =>
            i === state.blocks.length - 1 ? say("It's already last.", null, false) : move(i, i + 1),
          ),
          mini("✕", `Remove ${name}`, () => {
            state.blocks.splice(i, 1);
            draw();
            run();
          }),
        );
        const body = make("div", "wi-item__body");
        body.append(box, tools);
        li.append(head, body);
        li.addEventListener("dragstart", (e) => {
          dragFrom = i;
          e.dataTransfer?.setData("text/plain", `move:${i}`);
        });
        return li;
      }),
    );
    if (empty) empty.hidden = state.blocks.length > 0;
  };

  const dropAt = (e: DragEvent) => {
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
  const zone = list.closest(".wi-plan") ?? list;
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("wi-plan--over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("wi-plan--over"));
  zone.addEventListener("drop", (e) => {
    const ev = e as DragEvent;
    ev.preventDefault();
    zone.classList.remove("wi-plan--over");
    const data = ev.dataTransfer?.getData("text/plain") ?? "";
    const at = dropAt(ev);
    if (data.startsWith("new:")) {
      const kind = data.slice(4) as BlockKind;
      if (BLOCKS.some((x) => x.kind === kind)) add(kind, at);
    } else if (data.startsWith("move:") && dragFrom !== null) {
      move(dragFrom, at > dragFrom ? at - 1 : at);
    }
    dragFrom = null;
  });

  addDebt?.addEventListener("click", () => {
    const n = shown();
    if (n >= MAX_DEBT_ROWS) return say(`Up to ${MAX_DEBT_ROWS} debts here.`, null, false);
    showRows(n + 1);
    input(`plan-balance-${n}`)?.focus();
  });
  form.addEventListener("input", () => {
    readMoney();
    run();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    readMoney();
    run(true);
  });
  byId("plan-reset")?.addEventListener("click", () => {
    state = structuredClone(START);
    writeMoney();
    draw();
    run();
  });

  writeMoney();
  draw();
  run();
}

/** The dock hides while the open tool's own answer card is on screen. */
function watchAnswers(): void {
  if (!("IntersectionObserver" in window)) return;
  const seen = new Set<Element>();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) seen.add(e.target);
      else seen.delete(e.target);
    }
    const open = document.querySelector(".wi-panel:not([hidden]) .wi-answer");
    dock.inView = !!open && seen.has(open);
    dock.show();
  });
  for (const a of document.querySelectorAll(".wi-answer")) io.observe(a);
}

/** Charts redraw at the new width when the window is resized. */
function redrawOnResize(): void {
  let last = window.innerWidth;
  let timer = 0;
  window.addEventListener("resize", () => {
    if (window.innerWidth === last) return;
    last = window.innerWidth;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const f of document.querySelectorAll<HTMLFormElement>(".wi-panel form"))
        f.dispatchEvent(new Event("input", { bubbles: true }));
    }, 200);
  });
}

export function initWhatIf(): void {
  const asOf = todayIso();
  watchAnswers();
  redrawOnResize();
  initNav();
  initChips();
  initScenarios(asOf);
  initBuilder(asOf);
}
