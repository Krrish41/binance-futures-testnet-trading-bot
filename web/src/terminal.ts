/** The same order as one command of the Python tool, with the output that the tool really gave. */
import { calm, day, element, find } from "./dom.ts";
import type { Side } from "./order/check.ts";
import recorded from "./recorded-commands.json" with { type: "json" };

const LETTERS_A_SECOND = 55;
const COPIED_MS = 2000;

export class Terminal {
  #command = "";
  #output = "";
  #isSeen = false;
  #round = 0;

  constructor() {
    find("output-date").textContent = `Real output, ${day(recorded.recorded)}`;
    const copy = find("copy");
    copy.addEventListener("click", async () => {
      const isCopied = await navigator.clipboard.writeText(this.#command).then(() => true, () => false);
      if (!isCopied) getSelection()?.selectAllChildren(find("command"));
      copy.textContent = isCopied ? "Copied" : "Press Ctrl and C";
      setTimeout(() => (copy.textContent = "Copy"), COPIED_MS);
    });
    new IntersectionObserver(([entry]) => {
      const wasSeen = this.#isSeen;
      this.#isSeen ||= entry!.isIntersecting;
      if (!wasSeen && this.#isSeen) this.#type();
    }, { threshold: 0.4 }).observe(find("shell"));
  }

  show(symbol: string, side: Side): void {
    const { command, output } = recorded.runs.find((run) => run.symbol === symbol && run.side === side)!;
    if (command === this.#command) return;
    this.#command = command;
    this.#output = output;
    if (this.#isSeen) this.#type();
    else this.#write(command.length);
  }

  /** The letters come by the time that has passed, so they are equally fast on every screen. */
  #type(): void {
    this.#round += 1;
    const round = this.#round;
    const started = performance.now();
    const step = (now: number) => {
      if (round !== this.#round) return;
      const letters = calm ? Infinity : Math.floor(((now - started) / 1000) * LETTERS_A_SECOND);
      this.#write(letters);
      if (letters < this.#command.length + 20) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** The rest is there from the beginning but invisible, so that nothing jumps and a screen reader gets all of it. */
  #write(letters: number): void {
    let before = 0;
    find("command").replaceChildren(
      ...this.#command.split(" ").flatMap((word) => {
        const typed = Math.max(0, letters - before);
        before += word.length + 1;
        const rest = element("i", word.slice(typed));
        rest.className = "rest";
        const made = element("span", word.slice(0, typed));
        made.append(rest);
        return [made, " "];
      }),
    );
    find("output").textContent = this.#output;
    find("output").style.visibility = letters > this.#command.length + 15 || !this.#isSeen ? "visible" : "hidden";
  }
}
