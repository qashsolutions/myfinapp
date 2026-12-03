/**
 * Wires the debt calculator (src/components/DebtCalculator.astro) wherever it is on a page.
 * Nothing here sends or stores anything.
 */
import type { PlanSummary } from "./debtCalc.ts";
import { compare, MAX_DEBTS, money, monthName, todayIso } from "./debtCalc.ts";

export function initDebtCalculator(): void {
  const form = document.getElementById("calc") as HTMLFormElement | null;
  const rowsEl = document.getElementById("calc-rows");
  const addBtn = document.getElementById("calc-add") as HTMLButtonElement | null;
  const errorEl = document.getElementById("calc-error");
  const result = document.getElementById("calc-result");

  const value = (id: string) =>
    (document.getElementById(id) as HTMLInputElement | null)?.value ?? "";
  const rowCount = () => rowsEl?.children.length ?? 0;
  const out = (key: string) => result?.querySelector<HTMLElement>(`[data-out="${key}"]`) ?? null;

  function say(message: string, field: string) {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = false;
    (document.getElementById(field) as HTMLInputElement | null)?.focus();
  }

  addBtn?.addEventListener("click", () => {
    const n = rowCount();
    if (!rowsEl || n >= MAX_DEBTS) {
      // Never a dead button: say why instead of greying it out
      say(`Up to ${MAX_DEBTS} debts.`, "balance-0");
      return;
    }
    const first = rowsEl.firstElementChild;
    if (!first) return;
    const row = first.cloneNode(true) as HTMLElement;
    for (const legend of row.querySelectorAll("legend")) legend.textContent = `Debt ${n + 1}`;
    for (const input of row.querySelectorAll("input")) {
      const key = input.id.replace(/-\d+$/, "");
      input.id = `${key}-${n}`;
      input.value = "";
    }
    for (const label of row.querySelectorAll("label")) {
      const key = (label.getAttribute("for") ?? "").replace(/-\d+$/, "");
      label.setAttribute("for", `${key}-${n}`);
    }
    rowsEl.appendChild(row);
    (document.getElementById(`balance-${n}`) as HTMLInputElement | null)?.focus();
  });

  form?.addEventListener("input", () => {
    if (errorEl) errorEl.hidden = true;
  });

  function fill(key: "avalanche" | "snowball", plan: PlanSummary) {
    const month = out(`${key}-month`);
    const interest = out(`${key}-interest`);
    const list = out(`${key}-list`);
    if (!month || !interest || !list) return;
    if (plan.stalled || !plan.debtFreeMonth) {
      month.textContent = "Stuck";
      interest.textContent = "A minimum doesn't cover its interest. Pay more each month.";
      list.replaceChildren();
      return;
    }
    month.textContent = monthName(plan.debtFreeMonth);
    interest.textContent = `${money(plan.interestCents ?? 0)} interest`;
    list.replaceChildren(
      ...plan.order.map((d) => {
        const li = document.createElement("li");
        li.textContent = d.payoffMonth
          ? `${d.label}: paid by ${monthName(d.payoffMonth)}`
          : d.label;
        return li;
      }),
    );
  }

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const rows = Array.from({ length: rowCount() }, (_, i) => ({
      name: value(`name-${i}`),
      balance: value(`balance-${i}`),
      apr: value(`apr-${i}`),
      minimum: value(`minimum-${i}`),
    }));
    const answer = compare(rows, value("extra"), todayIso());
    if ("problem" in answer) {
      say(answer.problem.message, answer.problem.field);
      return;
    }
    if (errorEl) errorEl.hidden = true;
    const r = answer.result;
    fill("avalanche", r.avalanche);
    fill("snowball", r.snowball);
    const extra = out("extra");
    if (extra) {
      const base = r.minimumsOnly;
      const best = r.avalanche;
      if (r.extraCents === 0) extra.textContent = "Add an extra amount to see what it saves.";
      else if (base.stalled || base.months === null)
        extra.textContent = `With ${money(r.extraCents)} extra, you get there. Minimums alone never do.`;
      else if (best.months !== null && best.interestCents !== null && base.interestCents !== null)
        extra.textContent = `${money(r.extraCents)} extra saves ${money(base.interestCents - best.interestCents)} and ${base.months - best.months} months.`;
    }
    if (result) {
      result.hidden = false;
      result.querySelector("h2")?.focus();
    }
  });
}
