/** A selection list of our own. It works by touch and by keyboard, and closes with Esc or a click outside. */
export interface Choice {
  value: string;
  label: string;
  hint?: string;
}

const MOST_SHOWN = 60;

export function picker(
  button: HTMLButtonElement,
  options: {
    name: string;
    choices: () => Choice[];
    current: () => string;
    choose: (value: string) => void;
    search?: string;
  },
): void {
  const list = document.createElement("div");
  list.className = "choices";
  list.popover = "auto";
  list.id = `${button.id}-choices`;
  document.body.append(list);

  const items = document.createElement("div");
  items.setAttribute("role", "listbox");
  items.setAttribute("aria-label", options.name);
  let search: HTMLInputElement | null = null;
  if (options.search) {
    search = document.createElement("input");
    search.type = "text";
    search.placeholder = options.search;
    search.setAttribute("aria-label", options.search);
    search.autocomplete = "off";
    search.spellcheck = false;
    search.addEventListener("input", () => fill(search!.value));
    list.append(search);
  }
  list.append(items);
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", list.id);

  function fill(text: string): void {
    const wanted = text.trim().toUpperCase();
    const found = options.choices().filter(({ value, label }) => value.includes(wanted) || label.toUpperCase().includes(wanted));
    items.replaceChildren(
      ...found.slice(0, MOST_SHOWN).map(({ value, label, hint }) => {
        const option = document.createElement("button");
        option.type = "button";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(value === options.current()));
        option.dataset["value"] = value;
        const name = document.createElement("strong");
        name.textContent = label;
        option.append(name);
        if (hint) {
          const more = document.createElement("small");
          more.textContent = hint;
          option.append(more);
        }
        return option;
      }),
    );
    if (found.length === 0) {
      const nothing = document.createElement("p");
      nothing.textContent = `No contract is called ${text.trim()}.`;
      items.append(nothing);
    }
  }

  function put(): void {
    const at = button.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = list;
    const left = Math.min(Math.max(16, at.left), document.documentElement.clientWidth - width - 16);
    const below = at.bottom + 10;
    const top = below + height > innerHeight - 8 ? Math.max(8, at.top - height - 10) : below;
    list.style.left = `${left}px`;
    list.style.top = `${top}px`;
  }

  button.addEventListener("click", () => {
    if (list.matches(":popover-open")) {
      list.hidePopover();
      return;
    }
    fill("");
    if (search) search.value = "";
    list.showPopover();
    put();
    const current = items.querySelector<HTMLElement>("[aria-selected='true']");
    (search ?? current ?? (items.firstElementChild as HTMLElement | null))?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: "nearest" });
  });

  list.addEventListener("toggle", (event) => {
    const open = (event as ToggleEvent).newState === "open";
    button.setAttribute("aria-expanded", String(open));
  });

  items.addEventListener("click", (event) => {
    const option = (event.target as HTMLElement).closest<HTMLElement>("[role='option']");
    if (!option) return;
    list.hidePopover();
    button.focus({ preventScroll: true });
    options.choose(option.dataset["value"]!);
  });

  list.addEventListener("keydown", (event) => {
    const all = Array.from(items.querySelectorAll<HTMLElement>("[role='option']"));
    const now = all.indexOf(document.activeElement as HTMLElement);
    const goal = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: all.length - 1 }[event.key];
    if (event.key === "Enter" && document.activeElement === search) {
      event.preventDefault();
      all[0]?.click();
      return;
    }
    if (goal === undefined || (document.activeElement === search && (event.key === "Home" || event.key === "End"))) return;
    event.preventDefault();
    if (goal < 0 && search) search.focus();
    else all[Math.min(all.length - 1, Math.max(0, goal))]?.focus();
  });

  // The keyboard of a phone scrolls the page too, so the list goes along and closes only when its word is gone.
  const follow = () => {
    if (!list.matches(":popover-open")) return;
    const at = button.getBoundingClientRect();
    if (at.bottom < 0 || at.top > innerHeight) list.hidePopover();
    else put();
  };
  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow);
}
