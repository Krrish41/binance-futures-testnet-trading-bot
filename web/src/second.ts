/** The way of the tool's real order in five steps, with what was really sent. A coin rolls to the step that is open. */
import { Choice, calm, clock, day, element, find, number, signed } from "./dom.ts";
import { RECORDED, type ToolOrder } from "./tool-order.ts";

interface Station {
  name: string;
  note: HTMLElement;
  text: string;
  data: (shown: ToolOrder) => unknown;
  noteOf: (shown: ToolOrder) => string;
}

const STAY_MS = 1500;
const waited = ({ order, written }: ToolOrder) => `${number(order.time - written)} ms`;

const STATIONS: readonly Station[] = ([
  {
    name: "Check",
    text: "Is the amount allowed, does it fit the step size, is the market open? The tool compares the order with the rules that the exchange publishes before it sends anything.",
    data: ({ payload }) => payload,
    noteOf: () => "passed",
  },
  {
    name: "Clock",
    text: "The tool asks the exchange for the time and writes the answer into the ID of the order. So this page can show the moment later and needs no database.",
    data: ({ written }) => ({ serverTime: written }),
    noteOf: ({ written }) => clock(written, true),
  },
  {
    name: "Signature",
    text: "From this text and a secret, HMAC-SHA256 makes 64 characters. Only somebody who knows the secret gets the same ones. The first twelve are shown here.",
    data: (shown) => shown.signed,
    noteOf: () => "64 characters",
  },
  {
    name: "Exchange",
    text: "The order reaches Binance's test exchange and is filled at the best price there. This is how the exchange has kept it, word for word.",
    data: ({ record }) => record,
    noteOf: ({ order }) => clock(order.time, true),
  },
  {
    name: "Position",
    text: "It stays open until the next day, and what it is worth moves with the market. Then the tool closes it and opens a new one.",
    data: ({ order: { side, quantity, price } }) => ({ side, quantity, price }),
    noteOf: ({ isOpen }) => (isOpen ? "open" : "closed"),
  },
] satisfies Omit<Station, "note">[]).map((station) => ({ ...station, note: element("span") }));

export class Second {
  readonly #runner = find<HTMLImageElement>("runner");
  #choice!: Choice<Station>;
  #shown = RECORDED;
  #open: Station = STATIONS[0]!;
  #round: ReturnType<typeof setTimeout> | undefined;
  #isNew = true;

  start(): void {
    this.#choice = new Choice(
      find("stations"),
      STATIONS,
      (button, station) => {
        button.append(element("strong", station.name), station.note);
        button.setAttribute("aria-controls", "evidence");
      },
      (station) => {
        clearTimeout(this.#round);
        this.#isNew = false;
        this.#go(station);
      },
    );
    this.show(RECORDED);
    addEventListener("resize", () => this.#go(this.#open));
    new IntersectionObserver(([entry]) => entry!.isIntersecting && this.#play(), { threshold: 0.55 }).observe(find("second"));
  }

  show(shown: ToolOrder, hasCoin = false): void {
    this.#shown = shown;
    for (const station of STATIONS) station.note.textContent = station.noteOf(shown);
    find("clock").textContent = waited(shown);
    find("second-lead").textContent =
      "Once a day the Python tool sends a real order to the test exchange. It buys on even days and sells on odd ones, whatever the market does. " +
      `${hasCoin ? "This one is the coin at the back of the market. It" : "This one"} went out on ${day(shown.order.time)} and was filled ${waited(shown)} after the exchange had told the tool the time.`;
    this.#go(this.#open);
  }

  /** The last step moves with the market. */
  showGain(gain: number | null): void {
    const position = STATIONS.at(-1)!;
    position.note.textContent = gain === null ? "open" : `${signed(gain)} USDT`;
    if (this.#open === position) find("evidence-note").textContent = position.note.textContent;
  }

  /** The coin rolls the whole way once, as soon as somebody sees it. */
  #play(): void {
    if (!this.#isNew || calm) return;
    this.#isNew = false;
    const roll = (place: number) => {
      this.#go(STATIONS[place]!);
      if (place < STATIONS.length - 1) this.#round = setTimeout(() => roll(place + 1), STAY_MS);
    };
    roll(0);
  }

  #go(station: Station): void {
    this.#open = station;
    const button = this.#choice.show(station);
    const middle = button.offsetLeft + button.offsetWidth / 2;
    const around = Math.PI * (this.#runner.offsetWidth || 1);
    this.#runner.style.transform = `translateX(${middle}px) translateX(-50%) rotate(${(middle / around) * 360}deg)`;
    find("evidence-name").textContent = station.name;
    find("evidence-note").textContent = station.note.textContent;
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
