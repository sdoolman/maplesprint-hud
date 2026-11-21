import type { FeedCategory } from "./types.js";

/** Owns the filterable Live Feed list and category filter chip bar. */
export class FeedView {
  private readonly listEl: HTMLElement;
  private readonly filtersEl: HTMLElement;
  private readonly maxItems: number;
  private activeCategory: FeedCategory = "all";

  constructor(listEl: HTMLElement, filtersEl: HTMLElement, maxItems = 60) {
    this.listEl = listEl;
    this.filtersEl = filtersEl;
    this.maxItems = maxItems;

    this.filtersEl.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const btn = target?.closest("[data-feed-cat]");
      if (!btn) return;
      const cat = (btn.getAttribute("data-feed-cat") || "all") as FeedCategory;
      this.setCategory(cat);
    });
  }

  public setCategory(cat: FeedCategory): void {
    this.activeCategory = cat || "all";
    for (const btn of this.filtersEl.querySelectorAll("[data-feed-cat]")) {
      btn.classList.toggle("active", btn.getAttribute("data-feed-cat") === this.activeCategory);
    }
    for (const li of this.listEl.children) {
      const itemCat = li.getAttribute("data-cat") || "general";
      li.classList.toggle("hidden", this.activeCategory !== "all" && itemCat !== this.activeCategory);
    }
  }

  public add(text: string, category: Exclude<FeedCategory, "all"> = "general", major = false): void {
    const li = document.createElement("li");
    li.dataset.cat = category;
    if (major) li.classList.add("major");
    if (this.activeCategory !== "all" && category !== this.activeCategory) {
      li.classList.add("hidden");
    }
    const msgSpan = document.createElement("span");
    msgSpan.textContent = text;
    const tsSpan = document.createElement("span");
    tsSpan.className = "ts";
    tsSpan.textContent = new Date().toLocaleTimeString();
    li.append(msgSpan, tsSpan);
    this.listEl.prepend(li);
    while (this.listEl.children.length > this.maxItems && this.listEl.lastChild) {
      this.listEl.lastChild.remove();
    }
  }

  public clear(): void {
    this.listEl.replaceChildren();
  }
}

/** Owns non-intrusive toast notifications for sprint & challenge milestones. */
export class ToastView {
  private readonly containerEl: HTMLElement;

  constructor(containerEl: HTMLElement) {
    this.containerEl = containerEl;
  }

  public show(title: string, body: string, durationMs = 4500): void {
    const el = document.createElement("div");
    el.className = "toast";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const span = document.createElement("span");
    span.textContent = body;
    el.append(strong, span);
    this.containerEl.append(el);
    window.setTimeout(() => {
      el.remove();
    }, durationMs);
  }
}
