/** The visitor's order. It is matched here against the live order book and is sent nowhere. */
import { find, number, showWay, signed } from "./dom.ts";
import { type Filled, MARKETS, type Market, gainNow, matchOrder } from "./market.ts";
import type { Side } from "./order/check.ts";
import type { Stage } from "./stage.ts";

const KEPT = "trial-strike";
/** On a phone the result of a closed order covers the coin of the tool, so it doesn't stay for good. */
const RESULT_STAYS_MS = 10_000;
const NO_MARKET = "There is no live order book at the moment, so nothing can be matched. Please try it again shortly.";

export const wordFor = (side: Side) => (side === "BUY" ? "Bought" : "Sold");

interface Position extends Filled {
  symbol: string;
  offers: number;
}

export class OrderDesk {
  onOrder: (side: Side) => void = () => {};
  readonly #stage: Stage;
  readonly #buttons: Record<Side, HTMLButtonElement> = { BUY: find("buy"), SELL: find("sell") };
  readonly #close = find<HTMLButtonElement>("close");
  /** Stays while the tab is open, also after the page was loaded again. */
  #open: Position | null = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
  #leaving: ReturnType<typeof setTimeout> | undefined;

  constructor(stage: Stage) {
    this.#stage = stage;
  }

  start(): void {
    this.nameButtons();
    this.#buttons.BUY.addEventListener("click", () => this.#press("BUY"));
    this.#buttons.SELL.addEventListener("click", () => this.#press("SELL"));
    this.#close.addEventListener("click", () => this.#closeIt());
    if (!this.#open) return;
    this.#stage.choose(this.#market);
    this.#showReceipt();
  }

  nameButtons(): void {
    const { quantity, name } = this.#stage.market;
    this.#buttons.BUY.textContent = `Buy ${quantity} ${name}`;
    this.#buttons.SELL.textContent = `Sell ${quantity} ${name}`;
  }

  /** What closing now would bring, with the offers of this moment. */
  showGain(): void {
    const { book, market } = this.#stage;
    if (!this.#open || !book || this.#open.symbol !== market.symbol) return;
    const gain = gainNow(this.#open, book);
    if (gain === null) return;
    find("gain").textContent = signed(gain);
    showWay(find("gain"), gain);
  }

  /** After the page was loaded again, the coin of the open position lies there as before. */
  showCoin(): void {
    if (this.#open) this.#stage.scene?.landCoin(this.#face(this.#open), this.#open.price / this.#market.step);
  }

  get #market(): Market {
    return MARKETS.find(({ symbol }) => symbol === this.#open!.symbol)!;
  }

  #press(side: Side): void {
    const { market, book, scene } = this.#stage;
    const quantity = Number(market.quantity);
    const match = book && matchOrder(book, side, quantity);
    if (!match) {
      this.#say(NO_MARKET);
      return;
    }
    this.#say(null);
    this.#keep({ symbol: market.symbol, side, quantity, ...match });
    const face = this.#face(this.#open!);
    scene?.throwCoin(face);
    scene?.landCoin(face, match.price / market.step);
    this.onOrder(side);
    this.#showReceipt();
    this.#close.focus({ preventScroll: true });
  }

  #closeIt(): void {
    const open = this.#open!;
    const { book, scene } = this.#stage;
    const other = open.side === "BUY" ? "SELL" : "BUY";
    const match = book && matchOrder(book, other, open.quantity);
    if (!match) {
      this.#say(NO_MARKET);
      return;
    }
    const gain = gainNow(open, book)!;
    const price = number(match.price, this.#market.places);
    this.#say(`Closed at ${price}. That ${gain < 0 ? "cost" : "brought"} you ${number(Math.abs(gain), 3)} USDT of play money, before fees.`);
    this.#leaving = setTimeout(() => this.#say(null), RESULT_STAYS_MS);
    this.#keep(null);
    scene?.takeCoin();
    this.#show("press");
    this.#buttons[open.side].focus({ preventScroll: true });
  }

  #face({ side, quantity, price }: Position) {
    const { name, places } = this.#market;
    return { verb: wordFor(side).toUpperCase(), quantity: String(quantity), unit: name, price: number(price, places) };
  }

  #showReceipt(): void {
    const { side, quantity, price, offers } = this.#open!;
    const { name, places } = this.#market;
    find("filled").textContent = `${wordFor(side)} ${quantity} ${name} at ${number(price, places)}`;
    find("match").textContent = `Matched with the best ${offers === 1 ? "live offer" : `${offers} live offers`}`;
    find("gain").textContent = "";
    this.#show("receipt");
    this.showGain();
  }

  #keep(position: Position | null): void {
    this.#open = position;
    sessionStorage.setItem(KEPT, JSON.stringify(position));
  }

  #show(part: "press" | "receipt"): void {
    find("press").hidden = find("markets").hidden = part !== "press";
    find("receipt").hidden = part !== "receipt";
  }

  #say(text: string | null): void {
    clearTimeout(this.#leaving);
    find("word").hidden = text === null;
    find("word").textContent = text ?? "";
  }
}
