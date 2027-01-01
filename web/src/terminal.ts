/** The same order as one command of the Python tool, with the output that the tool really gave. */
import { day, element, find } from "./dom.ts";
import type { Side } from "./order/check.ts";
import recorded from "./recorded-commands.json" with { type: "json" };

const COPIED_MS = 2000;

export class Terminal {
  #command = "";

  constructor() {
    find("output-date").textContent = `Real output, ${day(recorded.recorded)}`;
    const copy = find("copy");
    copy.addEventListener("click", async () => {
      const isCopied = await navigator.clipboard.writeText(this.#command).then(() => true, () => false);
      if (!isCopied) getSelection()?.selectAllChildren(find("command"));
      copy.textContent = isCopied ? "Copied" : "Press Ctrl and C";
      setTimeout(() => (copy.textContent = "Copy"), COPIED_MS);
    });
  }

  show(symbol: string, side: Side): void {
    const { command, output } = recorded.runs.find((run) => run.symbol === symbol && run.side === side)!;
    this.#command = command;
    // A word of the command never breaks in the middle.
    find("command").replaceChildren(...command.split(" ").flatMap((word) => [element("span", word), " "]));
    find("output").textContent = output;
  }
}
