/** A number in the sentence: typed, stepped with the arrow keys or the two buttons, or pulled sideways with the mouse. */
import { type Decimal, add, compare, decimal, format, readPositive, remainder, subtract, toNumber } from "../order/decimal.ts";

const PULL_PIXELS = 14;
const FIRST_REPEAT_MS = 380;
const REPEAT_MS = 75;

export interface NumberField {
  show: (text: string) => void;
  mark: (wrong: boolean) => void;
}

/** A step that changes the value by a few percent and has one digit: 1, 2 or 5 times a power of ten. */
function handyStep(value: Decimal, smallest: Decimal, share: number): Decimal {
  const wanted = toNumber(value) * share;
  let step = smallest;
  for (const factor of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6]) {
    const next = { digits: smallest.digits * BigInt(factor), places: smallest.places };
    if (toNumber(next) > wanted) break;
    step = next;
  }
  return step;
}

export function numberField(
  input: HTMLInputElement,
  steps: HTMLElement,
  options: { name: string; share: number; smallest: () => string; changed: (text: string) => void },
): NumberField {
  // The line goes on right behind the last digit, so the field is as wide as its text. The ruler has the same typeface.
  const ruler = document.createElement("span");
  ruler.className = "ruler";
  ruler.setAttribute("aria-hidden", "true");
  input.after(ruler);
  const fit = () => {
    ruler.textContent = input.value || "0";
    const width = ruler.getBoundingClientRect().width / Number.parseFloat(getComputedStyle(ruler).fontSize);
    if (width > 0) input.style.width = `${width + 0.06}em`;
  };
  void document.fonts.ready.then(fit);

  function move(direction: 1 | -1, fine = false): void {
    const value = readPositive(input.value);
    const smallest = decimal(options.smallest());
    if (typeof value === "string") return;
    const step = fine ? smallest : handyStep(value, smallest, options.share);
    const rest = remainder(value, step);
    const below = subtract(value, rest);
    let next = direction > 0 ? add(below, step) : rest.digits === 0n ? subtract(value, step) : below;
    if (compare(next, smallest) < 0) next = smallest;
    input.value = format(next);
    fit();
    options.changed(input.value);
  }

  input.addEventListener("input", () => {
    fit();
    options.changed(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    move(event.key === "ArrowUp" ? 1 : -1, !event.shiftKey);
  });
  input.addEventListener("focus", () => input.select());

  input.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0 || document.activeElement === input) return;
    event.preventDefault();
    input.setPointerCapture(event.pointerId);
    let from = event.clientX;
    let pulled = false;
    const pull = (next: PointerEvent) => {
      while (Math.abs(next.clientX - from) >= PULL_PIXELS) {
        const direction = next.clientX > from ? 1 : -1;
        from += direction * PULL_PIXELS;
        pulled = true;
        move(direction);
      }
    };
    const end = () => {
      input.removeEventListener("pointermove", pull);
      input.removeEventListener("pointerup", end);
      input.removeEventListener("pointercancel", end);
      if (!pulled) input.focus();
    };
    input.addEventListener("pointermove", pull);
    input.addEventListener("pointerup", end);
    input.addEventListener("pointercancel", end);
  });

  for (const [direction, sign, verb] of [[-1, "\u2212", "Lower"], [1, "+", "Raise"]] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = sign;
    button.setAttribute("aria-label", `${verb} the ${options.name}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let repeated = false;
    const stop = () => clearTimeout(timer);
    const repeat = () => {
      repeated = true;
      move(direction);
      timer = setTimeout(repeat, REPEAT_MS);
    };
    button.addEventListener("pointerdown", (event) => {
      repeated = false;
      if (event.button === 0) timer = setTimeout(repeat, FIRST_REPEAT_MS);
    });
    for (const name of ["pointerup", "pointerleave", "pointercancel"]) button.addEventListener(name, stop);
    button.addEventListener("click", (event) => {
      // A click by keyboard has no detail. It never follows a button that was held.
      if (!repeated || event.detail === 0) move(direction);
      repeated = false;
    });
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    steps.append(button);
  }

  fit();
  return {
    show(text) {
      if (input.value !== text) input.value = text;
      fit();
    },
    mark(wrong) {
      input.setAttribute("aria-invalid", String(wrong));
    },
  };
}
