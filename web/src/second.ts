/** The way of the tool's real order in five steps, with what was really sent. */
import { Choice, clock, element, find, number, signed } from "./dom.ts";
import { RECORDED, type ToolOrder } from "./tool-order.ts";

interface Station {
  name: string;
  text: string;
  data: (shown: ToolOrder) => unknown;
  noteOf: (shown: ToolOrder) => string;
}

const STATIONS: readonly Station[] = [
  {
    name: "Check",
    text: "Before it sends anything, the tool compares the amount with the rules that the exchange publishes.",
    data: ({ payload }) => payload,
    noteOf: () => "Passed",
  },
  {
    name: "Clock",
    text: "The tool asks the exchange for the time and writes the answer into the ID of the order. So this page can show the moment later and needs no database.",
    data: ({ written }) => ({ serverTime: written }),
    noteOf: ({ written }) => `${clock(written, true)} UTC`,
  },
  {
    name: "Signature",
    text: "From this text and a secret, HMAC-SHA256 makes 64 characters. Only somebody who knows the secret gets the same ones. The first twelve are shown here.",
    data: (shown) => shown.signed,
    noteOf: () => "64 characters",
  },
  {
    name: "Exchange",
    text: "The test exchange fills the order at the best price there. This is how it has kept it, word for word.",
    data: ({ record }) => record,
    noteOf: ({ order }) => `${clock(order.time, true)} UTC`,
  },
  {
    name: "Position",
    text: "It stays open until the next day. Then the tool closes it and opens a new one.",
    data: ({ order: { side, quantity, price } }) => ({ side, quantity, price }),
    noteOf: ({ isOpen }) => (isOpen ? "Open" : "Closed"),
  },
];
const POSITION = STATIONS.at(-1)!;

export class Second {
  #choice!: Choice<Station>;
  #shown = RECORDED;
  #open: Station = STATIONS[0]!;

  start(): void {
    this.#choice = new Choice(
      find("stations"),
      STATIONS,
      (button, { name }) => {
        button.textContent = name;
        button.setAttribute("aria-controls", "evidence");
      },
      (station) => this.#go(station),
    );
    this.show(RECORDED);
  }

  show(shown: ToolOrder): void {
    this.#shown = shown;
    find("clock").textContent = number(shown.order.time - shown.written);
    this.#go(this.#open);
  }

  /** The last step moves with the market. */
  showGain(gain: number | null): void {
    if (this.#open === POSITION && gain !== null) find("evidence-note").textContent = `${signed(gain)} USDT now`;
  }

  #go(station: Station): void {
    this.#open = station;
    this.#choice.show(station);
    find("evidence").setAttribute("aria-label", station.name);
    find("evidence-note").textContent = station.noteOf(this.#shown);
    find("evidence-text").textContent = station.text;
    const lines = linesOf(station.data(this.#shown));
    find("evidence-data").classList.toggle("long", lines.length > 12);
    find("evidence-data").replaceChildren(...lines.flatMap(([name, value, end]) => [name, element("b", value), `${end}\n`]));
  }
}

/** Each line in three parts, because the values stand in gold: what comes before, the value, and the comma. */
function linesOf(data: unknown): [string, string, string][] {
  const text = typeof data === "string" ? data.replaceAll("&", "\n&") : JSON.stringify(data, null, 2);
  return text.split("\n").map((line) => {
    const [, name, value, end] = line.match(/^(\s*"[^"]*": |&?\w+=)(.*?)(,?)$/) ?? [];
    return name === undefined ? [line, "", ""] : [name, value!, end!];
  });
}
