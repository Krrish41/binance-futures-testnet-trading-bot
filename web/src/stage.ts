/** What both pages have in common: the live market, the coin, the relief, and the choice between three contracts. */
import { Choice, calm, day, find, number } from "./dom.ts";
import { type Book, Feed } from "./exchange/feed.ts";
import { MARKETS, type Market, depthOf } from "./market.ts";
import type { MarketScene } from "./scene/market-scene.ts";
import { turnAt } from "./scene/motion.ts";

/** The relief is gone before the next part of the page arrives, in heights of the window. */
const GROUND_GONE = 0.16;

export class Stage {
  market: Market = MARKETS[0]!;
  scene: MarketScene | null = null;
  onMarket: () => void = () => {};
  onScene: () => void = () => {};
  /** Called a few times a second. */
  onPrice: () => void = () => {};
  readonly #feed = new Feed(this.market.symbol);
  readonly #canvas = find("scene") as unknown as HTMLCanvasElement;
  readonly #parts = [...document.querySelectorAll<HTMLElement>("[data-half-turns]")];
  #recordedOn = "";
  /** Which market the relief shows, and nothing as long as it is the recorded one. */
  #drawn = "";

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
    this.#feed.onState = () => this.#show();
    this.#feed.start();
    setInterval(() => this.#show(), 200);
    this.#show();
    addEventListener("scroll", () => this.#look(), { passive: true });
    addEventListener("resize", () => this.#look());
    this.#look();
    void this.#build();
  }

  choose(market: Market): void {
    this.market = market;
    this.#feed.choose(market.symbol);
    this.onMarket();
  }

  #show(): void {
    const { market, book } = this;
    const note = find("price-note");
    if (book) {
      find("price-now").textContent = number((book.bid + book.ask) / 2, market.places);
      note.textContent = `USDT for one ${market.name}, live`;
      const depth = this.scene && depthOf(book, market.step);
      if (depth) {
        this.scene!.follow(depth, this.#drawn !== market.symbol);
        this.#drawn = market.symbol;
      }
    } else if (this.#feed.state === "lost") {
      note.textContent = "USDT, connecting again";
    } else if (this.#recordedOn) {
      note.textContent = `USDT on ${this.#recordedOn}`;
    }
    this.onPrice();
  }

  /** On a wide window coin and relief stand still while the words move. On a narrow one they move along. */
  #look(): void {
    const isFixed = getComputedStyle(this.#canvas).position === "fixed";
    const strength = isFixed ? Math.max(0, 1 - scrollY / (innerHeight * GROUND_GONE)) : 1;
    document.documentElement.style.setProperty("--ground", String(strength));
    const stops = this.#parts.map((part) => ({ at: part.offsetTop, halfTurns: Number(part.dataset["halfTurns"]) }));
    this.scene?.look(turnAt(scrollY, stops), strength);
  }

  async #build(): Promise<void> {
    const [{ MarketScene, NoGraphics }, { default: recorded }] = await Promise.all([
      import("./scene/market-scene.ts"),
      import("./exchange/recorded-market.json"),
    ]);
    this.#recordedOn = day(recorded.recorded);
    if (!this.book) find("price-now").textContent = number(recorded.price, this.market.places);
    let scene: MarketScene;
    try {
      scene = new MarketScene(this.#canvas, find("coin"), document.getElementById("ground"), recorded.depth, calm);
    } catch (error) {
      // The still pictures stay. Prices and orders don't need the scene.
      if (error instanceof NoGraphics) return;
      throw error;
    }
    await document.fonts.load("800 20px Besley");
    await scene.prepare();
    this.scene = scene;
    this.onScene();
    this.#look();
    this.#canvas.dataset["state"] = "live";
  }
}
