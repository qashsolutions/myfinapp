/**
 * The blog index's search and topic chips (December 5, 2026): filters the cards already on the
 * page as you type. Every word must match; a topic narrows further. Nothing is sent or stored.
 */
export function initBlogSearch(): void {
  const root = document.querySelector<HTMLElement>("[data-blog-find]");
  if (!root) return;
  const input = root.querySelector<HTMLInputElement>("input[type=search]");
  const chips = [...root.querySelectorAll<HTMLButtonElement>("[data-topic]")];
  const count = root.querySelector<HTMLElement>("[data-count]");
  const none = document.querySelector<HTMLElement>("[data-none]");
  const posts = [...document.querySelectorAll<HTMLElement>("[data-post]")];
  const months = [...document.querySelectorAll<HTMLElement>("[data-month]")];
  let topic = "";

  const apply = () => {
    const words = (input?.value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const post of posts) {
      const text = post.dataset.text ?? "";
      const topics = (post.dataset.topics ?? "").split("|");
      const ok = words.every((w) => text.includes(w)) && (!topic || topics.includes(topic));
      post.hidden = !ok;
      if (ok) shown += 1;
    }
    for (const month of months) {
      month.hidden = !month.querySelector("[data-post]:not([hidden])");
    }
    if (none) none.hidden = shown > 0;
    if (count) {
      const filtered = words.length > 0 || topic !== "";
      count.textContent = filtered ? `${shown} ${shown === 1 ? "post" : "posts"}` : "";
    }
  };

  input?.addEventListener("input", apply);
  for (const chip of chips) {
    chip.addEventListener("click", () => {
      topic = chip.dataset.topic ?? "";
      for (const c of chips) c.setAttribute("aria-pressed", String(c === chip));
      apply();
    });
  }
}
