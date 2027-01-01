/** What both pages have in common: the live market, its scene, and the choice between three contracts. */
import { Choice, calm, day, find, number } from "./dom.ts";
import { type Book, Feed, type MarketTrade } from "./exchange/feed.ts";
import { MARKETS, type Market, STEPS, momentOf, sizeOf } from "./market.ts";
import type { MarketScene } from "./scene/market-scene.ts";
import type { Hit } from "./scene/plates.ts";

const TOUCH_STAYS_MS = 2500;
/** As much room the words about buyers and sellers need, from the edge of the window in CSS pixels. */
const SIDE_WIDTH = 380;

export class Stage {
  market: Market = MARKETS[0]!;
  scene: MarketScene | null = null;
  onMarket: () => void = () => {};
  onScene: () => void = () => {};
  /** Called a few times a second. */
  onPrice: () => void = () => {};
  readonly #feed = new Feed(this.market.symbol);
  readonly #canvas = find("scene") as unknown as HTMLCanvasElement;
  readonly #sides = document.querySelectorAll<HTMLElement>(".side");
  #recordedOn = "";
  #past: { trades: MarketTrade[]; since: number } | null = null;

  /** The order book of now, or null if there is no connection. */
  get book(): Book | null {
    return this.#feed.state === "live" && this.#feed.book.isWhole ? this.#feed.book : null;
  }

  start(): void {
    const choice = new Choice(
      find("markets"),
      MARKETS,
      (button, market) => (button.textContent = market.name),
      (market) => this.choose(market),
    );
    choice.show(this.market);
    this.#feed.onTrade = (trade) =>
      this.scene?.trade({ place: trade.price / this.market.step, size: sizeOf(trade), isBuy: trade.isBuy });
    this.#feed.onHistory = (trades) => {
      this.#past = { trades, since: performance.now() };
      this.#showPast();
    };
    this.#feed.onState = () => this.#show();
    this.#feed.start();
    setInterval(() => this.#show(), 200);
    this.#show();
    void this.#build();
  }

  choose(market: Market): void {
    this.market = market;
    this.scene?.setPrices(market);
    this.#feed.choose(market.symbol);
    this.onMarket();
  }

  /** The trades from before the page was opened. The scene may come later than they do. */
  #showPast(): void {
    if (!this.scene || !this.#past) return;
    const { trades, since } = this.#past;
    const { step } = this.market;
    const { book } = this.#feed;
    this.#past = null;
    const last = trades.at(-1)?.time ?? 0;
    const passed = (performance.now() - since) / 1000 + 0.01;
    const ago = ({ time }: MarketTrade) => (last - time) / 1000 + passed;
    // Buyers pay the upper edge of the gap and sellers get the lower one, so the middle lies between the last two.
    let upper = trades.find(({ isBuy }) => isBuy)?.price ?? book.ask;
    let lower = trades.find(({ isBuy }) => !isBuy)?.price ?? book.bid;
    const path = trades.map((trade) => {
      if (trade.isBuy) upper = trade.price;
      else lower = trade.price;
      return { place: (upper + lower) / 2 / step, secondsAgo: ago(trade) };
    });
    this.scene.follow([...path, { place: (book.bid + book.ask) / 2 / step, secondsAgo: 0 }]);
    for (const trade of trades) this.scene.trade({ place: trade.price / step, size: sizeOf(trade), isBuy: trade.isBuy }, ago(trade));
  }

  #show(): void {
    const { market, book } = this;
    const note = find("price-note");
    if (book) {
      find("price-now").textContent = number((book.bid + book.ask) / 2, market.places);
      note.textContent = `USDT for one ${market.name}, live`;
      const range = STEPS * market.step;
      const within = (levels: ReadonlyMap<number, number>, best: number) => {
        let sum = 0;
        for (const [price, quantity] of levels) if (Math.abs(price - best) <= range) sum += quantity;
        return `${number(sum)} ${market.name} within ${number(range, range < 1 ? 2 : 0)} USDT`;
      };
      find("buyers").textContent = `want ${within(book.bids, book.bid)}`;
      find("sellers").textContent = `offer ${within(book.asks, book.ask)}`;
    } else if (this.#feed.state === "lost") {
      note.textContent = "USDT, connecting again";
    } else if (this.#recordedOn) {
      note.textContent = `USDT on ${this.#recordedOn}`;
    }
    this.onPrice();
  }

  async #build(): Promise<void> {
    const [{ MarketScene, NoGraphics }, { default: recorded }] = await Promise.all([
      import("./scene/market-scene.ts"),
      import("./exchange/recorded-market.json"),
    ]);
    const { moments, trades, seconds, step, recorded: recordedAt } = recorded;
    const last = moments.at(-1)!.middle * step;
    this.#recordedOn = day(recordedAt);
    if (!this.book) find("price-now").textContent = number(last, this.market.places);
    let scene: MarketScene;
    try {
      scene = new MarketScene(this.#canvas, calm);
    } catch (error) {
      // The still picture stays. Prices and orders don't need the scene.
      if (error instanceof NoGraphics) return;
      throw error;
    }
    scene.fill(moments.map(({ middle, gap, amounts }) => ({ middle, gap, amounts: new Float32Array(amounts) })));
    for (const { place, second, size, isBuy } of trades) scene.trade({ place, size, isBuy }, moments.length * seconds - second);
    scene.setPrices(this.market);
    scene.nextMoment = () => this.book && momentOf(this.book, this.market.step);
    scene.onPicture = () => this.#place(scene);
    scene.onLook = (hit) => this.#name(hit);
    this.#followPointer();
    await document.fonts.load("800 20px Besley");
    await scene.prepare();
    this.scene = scene;
    this.#showPast();
    this.onScene();
    this.#canvas.dataset["state"] = "live";
  }

  /** The words that stand on the metal move with it. */
  #place(scene: MarketScene): void {
    const { x, y } = scene.above;
    find("price").style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    const foot = scene.project(scene.middle, 5.6, 0).y;
    const ground = scene.project(scene.middle, 0, 0).y;
    for (const side of this.#sides) {
      side.style.setProperty("--foot", `${foot}px`);
      side.style.setProperty("--ground", `${ground}px`);
    }
    const coin = scene.coinSpan;
    const [buyers, sellers] = this.#sides;
    buyers!.style.visibility = coin && coin.from < SIDE_WIDTH ? "hidden" : "";
    sellers!.style.visibility = coin && coin.to > innerWidth - SIDE_WIDTH ? "hidden" : "";
  }

  #name(hit: (Hit & { x: number; y: number }) | null): void {
    const tip = find("tip");
    tip.hidden = hit === null;
    if (!hit) return;
    const age = Math.round(hit.age);
    find("tip-price").textContent = number((hit.isBuyer ? hit.from : hit.to) * this.market.step, this.market.places);
    find("tip-amount").textContent =
      `${number(hit.amount)} ${this.market.name} ${hit.isBuyer ? "wanted down to" : "offered up to"} here` +
      (age < 2 ? "" : `, ${age} seconds ago`);
    const half = tip.offsetWidth / 2 + 8;
    const x = Math.min(innerWidth - half, Math.max(half, hit.x));
    tip.style.transform = `translate(${x}px, ${hit.y - 12}px) translate(-50%, -100%)`;
  }

  #followPointer(): void {
    let letGo: ReturnType<typeof setTimeout> | undefined;
    const point = (event: PointerEvent): void => {
      clearTimeout(letGo);
      const { left, top } = this.#canvas.getBoundingClientRect();
      this.scene?.point({ x: event.clientX - left, y: event.clientY - top });
    };
    this.#canvas.addEventListener("pointermove", point);
    this.#canvas.addEventListener("pointerdown", point);
    // A finger covers what it points at, so the step stays lit for a moment after it has gone.
    this.#canvas.addEventListener("pointerleave", (event) => {
      letGo = setTimeout(() => this.scene?.point(null), event.pointerType === "touch" ? TOUCH_STAYS_MS : 0);
    });
  }
}
