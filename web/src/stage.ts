/** What both pages have in common: the live market, the coin, the relief, and the choice between three contracts. */
import { Choice, breathe, calm, day, find, number } from "./dom.ts";
import { type Book, Feed } from "./exchange/feed.ts";
import { MARKETS, type Market, depthOf } from "./market.ts";
import type { MarketScene } from "./scene/market-scene.ts";
import { viewAt } from "./scene/motion.ts";

/** The two words on the relief are gone before the next part of the page arrives, in heights of the window. */
const SIDES_GONE = 0.08;

export class Stage {
  market: Market = MARKETS[0]!;
  scene: MarketScene | null = null;
  onMarket: () => void = () => {};
  onScene: () => void = () => {};
  /** Called a few times a second. */
  onPrice: () => void = () => {};
  readonly #feed = new Feed(this.market.symbol);
  readonly #coin = find("coin");
  readonly #ground = document.getElementById("ground");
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

  /** The relief stays at the lower edge of the window along the whole page, and each part shows another piece of it. */
  #look(scene = this.scene): void {
    this.#ground?.style.setProperty("--sides", String(Math.max(0, 1 - scrollY / (innerHeight * SIDES_GONE))));
    const { left, width } = this.#coin.getBoundingClientRect();
    const belowTheCoin = (left + width / 2) / document.documentElement.clientWidth;
    const stops = this.#parts.map(({ offsetTop, dataset }) => ({
      at: offsetTop,
      halfTurns: Number(dataset["halfTurns"]),
      priceAt: Number(dataset["priceAt"] ?? belowTheCoin),
    }));
    scene?.look(viewAt(scrollY, stops));
  }

  /** The page is there with its still pictures first, and the scene takes their place when it is ready. */
  async #build(): Promise<void> {
    await breathe();
    const [{ MarketScene, NoGraphics }, { default: recorded }] = await Promise.all([
      import("./scene/market-scene.ts"),
      import("./exchange/recorded-market.json"),
    ]);
    this.#recordedOn = day(recorded.recorded);
    if (!this.book) find("price-now").textContent = number(recorded.price, this.market.places);
    let scene: MarketScene;
    try {
      scene = new MarketScene(this.#coin, this.#ground, recorded.depth, calm);
    } catch (error) {
      // The still pictures stay. Prices and orders don't need the scene.
      if (error instanceof NoGraphics) return;
      throw error;
    }
    await document.fonts.load("800 20px Besley");
    this.#look(scene);
    await scene.prepare();
    this.scene = scene;
    this.onScene();
    this.#look();
    for (const canvas of document.querySelectorAll("canvas")) canvas.dataset["state"] = "live";
  }
}
