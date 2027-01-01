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
  onOrder: (order: ToolOrder, hasCoin: boolean) => void = () => {};
  /** In USDT, or null if the position is closed or another market is shown. */
  onGain: (gain: number | null) => void = () => {};
  readonly #stage: Stage;
  #last: ToolOrder | null = null;

  constructor(stage: Stage) {
    this.#stage = stage;
  }

  start(): void {
    void this.#load();
    setInterval(() => void this.#load(), NEW_EVERY_MS);
  }

  showGain(): void {
    if (!this.#last?.isOpen) return;
    const { order } = this.#last;
    const { book, market } = this.#stage;
    const filled = { side: order.side, price: Number(order.price), quantity: Number(order.quantity) };
    const gain = book && market.symbol === order.symbol ? gainNow(filled, book) : null;
    find("tool-gain").textContent = gain === null ? "" : `${signed(gain)} USDT now`;
    showWay(find("tool-gain"), gain);
    this.onGain(gain);
  }

  /** Its price belongs to the scale of one market, so the coin is there only while that one is shown. */
  showCoin(): void {
    if (!this.#last) return;
    const { order } = this.#last;
    const { market, scene } = this.#stage;
    const isItsMarket = order.symbol === market.symbol;
    const price = number(Number(order.price), market.places);
    scene?.standCoin(
      isItsMarket
        ? { verb: wordFor(order.side).toUpperCase(), quantity: String(Number(order.quantity)), unit: market.name, price }
        : null,
      Number(order.price) / market.step,
    );
    const hasCoin = isItsMarket && !!scene?.hasRoomForStanding;
    find("tool-title").textContent = hasCoin
      ? "The\u00a0coin\u00a0at\u00a0the\u00a0back is\u00a0a\u00a0real\u00a0order"
      : "The last real order of the tool";
    this.onOrder(this.#last, hasCoin);
  }

  async #load(): Promise<void> {
    if (document.hidden && this.#last) return;
    const answer: { last: ToolOrder | null } | null = await fetch("/api/position", { signal: AbortSignal.timeout(20_000) })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!answer?.last || answer.last.order.orderId === this.#last?.order.orderId) return;
    this.#last = answer.last;
    const { order, isOpen } = answer.last;
    const { name, places } = MARKETS.find(({ symbol }) => symbol === order.symbol)!;
    find("tool-filled").textContent = `${wordFor(order.side)} ${Number(order.quantity)} ${name} at ${number(Number(order.price), places)}`;
    find("tool-time").textContent = `${day(order.time)}, ${clock(order.time)} UTC`;
    find("tool-gain").textContent = isOpen ? "" : "Closed";
    find("tool").hidden = false;
    this.showCoin();
    this.showGain();
  }
}
