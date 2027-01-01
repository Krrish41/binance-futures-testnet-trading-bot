/** The order that the Python tool sends to the test exchange once a day, with a real key that lies on the server. */
import { clock, day, find, number, showWay, signed } from "./dom.ts";
import { MARKETS, gainNow } from "./market.ts";
import type { Side } from "./order/check.ts";
import { wordFor } from "./order-desk.ts";
import recorded from "./recorded-order.json" with { type: "json" };
import type { Stage } from "./stage.ts";

const NEW_EVERY_MS = 300_000;

export interface ToolOrder {
  order: { side: Side; symbol: string; quantity: string; price: string; orderId: number; time: number };
  /** The time that the exchange named right before the order was written. */
  written: number;
  isOpen: boolean;
  payload: Record<string, string>;
  /** The text that was signed, with the beginning of the signature. */
  signed: string;
  /** The order as the exchange has kept it. */
  record: Record<string, unknown>;
}

/** A real order of an earlier day, for the time when the server doesn't answer. */
export const RECORDED = { ...recorded.last, isOpen: false } as ToolOrder;

export class ToolDesk {
  onOrder: (order: ToolOrder) => void = () => {};
  /** In USDT, or null if the position is closed or another market is shown. */
  onGain: (gain: number | null) => void = () => {};
  readonly #stage: Stage;
  #last = RECORDED;

  constructor(stage: Stage) {
    this.#stage = stage;
  }

  start(): void {
    this.#show();
    void this.#load();
    setInterval(() => void this.#load(), NEW_EVERY_MS);
  }

  /** The one number of the order: what it would bring now, and the price it got if nobody can say that. */
  showGain(): void {
    const { order, isOpen } = this.#last;
    const { book, market } = this.#stage;
    const filled = { side: order.side, price: Number(order.price), quantity: Number(order.quantity) };
    const gain = isOpen && book && market.symbol === order.symbol ? gainNow(filled, book) : null;
    find("tool-number").textContent = gain === null ? this.#price : signed(gain);
    find("tool-note").textContent =
      gain === null ? `USDT for one ${this.#market.name}, the price it got` : "USDT of play money if it were closed now, before fees";
    showWay(find("tool-number"), gain);
    this.onGain(gain);
  }

  /** It stands on the back of the coin. */
  showCoin(): void {
    const { side, quantity } = this.#last.order;
    this.#stage.scene?.strikeBack({
      verb: wordFor(side).toUpperCase(),
      quantity: String(Number(quantity)),
      unit: this.#market.name,
      price: this.#price,
    });
  }

  get #market() {
    return MARKETS.find(({ symbol }) => symbol === this.#last.order.symbol)!;
  }

  get #price(): string {
    return number(Number(this.#last.order.price), this.#market.places);
  }

  #show(): void {
    const { side, quantity, time } = this.#last.order;
    find("tool-filled").textContent = `${wordFor(side)} ${Number(quantity)} ${this.#market.name} at ${this.#price}`;
    find("tool-time").textContent = `${day(time)}, ${clock(time)} UTC`;
    this.showCoin();
    this.onOrder(this.#last);
    this.showGain();
  }

  async #load(): Promise<void> {
    if (document.hidden && this.#last !== RECORDED) return;
    const answer: { last: ToolOrder | null } | null = await fetch("/api/position", { signal: AbortSignal.timeout(20_000) })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!answer?.last) return;
    this.#last = answer.last;
    this.#show();
  }
}
