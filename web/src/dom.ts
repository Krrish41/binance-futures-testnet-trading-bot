export const find = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export function element<K extends keyof HTMLElementTagNameMap>(name: K, text = ""): HTMLElementTagNameMap[K] {
  const made = document.createElement(name);
  made.textContent = text;
  return made;
}

/** Lets the browser show a picture and answer the visitor before the next piece of work. A hidden page waits until it is seen. */
export const breathe = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));

export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

export const number = (value: number, places = 0) =>
  value.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Marks a gain or a loss for its colour, and nothing if only zeros stand there. */
export function showWay(target: HTMLElement, value: number | null, places = 3): void {
  const rounded = Number((value ?? 0).toFixed(places));
  target.dataset["way"] = rounded > 0 ? "up" : rounded < 0 ? "down" : "";
}

/** With its sign, and without one if only zeros would stand there. */
export function signed(value: number, places = 3): string {
  const rounded = Number(value.toFixed(places));
  return `${rounded < 0 ? "\u2212" : rounded > 0 ? "+" : ""}${number(Math.abs(rounded), places)}`;
}

export const clock = (time: number, isExact = false) => new Date(time).toISOString().slice(11, isExact ? 23 : 16);

export const day = (time: string | number) =>
  new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** A group of buttons of which one is chosen. The arrow keys move the choice, as for radio buttons and tabs. */
export class Choice<T> {
  readonly #items: readonly T[];
  readonly #buttons: HTMLButtonElement[];
  readonly #mark: "aria-checked" | "aria-selected";
  readonly #onChoose: (item: T) => void;

  constructor(group: HTMLElement, items: readonly T[], fill: (button: HTMLButtonElement, item: T) => void, onChoose: (item: T) => void) {
    const isTabs = group.getAttribute("role") === "tablist";
    this.#items = items;
    this.#mark = isTabs ? "aria-selected" : "aria-checked";
    this.#onChoose = onChoose;
    this.#buttons = items.map((item) => {
      const button = element("button");
      button.type = "button";
      button.setAttribute("role", isTabs ? "tab" : "radio");
      fill(button, item);
      button.addEventListener("click", () => this.#take(item));
      return button;
    });
    group.replaceChildren(...this.#buttons);
    group.addEventListener("keydown", (event) => {
      const now = this.#buttons.indexOf(document.activeElement as HTMLButtonElement);
      const last = items.length - 1;
      const next = { ArrowRight: now + 1, ArrowDown: now + 1, ArrowLeft: now - 1, ArrowUp: now - 1, Home: 0, End: last }[event.key];
      if (now < 0 || next === undefined) return;
      event.preventDefault();
      const place = (next + items.length) % items.length;
      this.#buttons[place]!.focus();
      this.#take(items[place]!);
    });
  }

  show(item: T): HTMLButtonElement {
    this.#buttons.forEach((button, index) => {
      const isChosen = this.#items[index] === item;
      button.setAttribute(this.#mark, String(isChosen));
      button.tabIndex = isChosen ? 0 : -1;
    });
    return this.#buttons[this.#items.indexOf(item)]!;
  }

  #take(item: T): void {
    this.show(item);
    this.#onChoose(item);
  }
}
