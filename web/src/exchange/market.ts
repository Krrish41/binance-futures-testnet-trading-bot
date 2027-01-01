/** Rules and prices. The page starts with recorded ones and changes to the live ones as soon as they arrive. */
import type { Book } from "./practice.ts";
import recorded from "./recorded-rules.json" with { type: "json" };
import { STREAMS, type TestnetSymbol, fetchQuote, fetchSymbols } from "./testnet.ts";

export type Source = "recorded" | "live";

const LONGEST_PAUSE_MS = 30_000;
const SILENCE_MS = 20_000;

export class Market {
  readonly recordedOn: string = recorded.recorded;
  rulesFrom: Source = "recorded";
  pricesFrom: Source = "recorded";
  onRules: () => void = () => {};
  onPrice: (symbol: string) => void = () => {};

  #symbols = new Map<string, TestnetSymbol>();
  readonly #books = new Map<string, Book>();
  readonly #liveAt = new Map<string, number>();
  #symbol = "BTCUSDT";
  #socket: WebSocket | null = null;
  #pause = 1000;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #silence: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    for (const { bid, ask, ...rules } of recorded.symbols) {
      this.#symbols.set(rules.symbol, rules as unknown as TestnetSymbol);
      this.#books.set(rules.symbol, { bid, ask, mark: bid });
    }
  }

  get symbol(): string {
    return this.#symbol;
  }

  rules(symbol: string): TestnetSymbol | undefined {
    return this.#symbols.get(symbol);
  }

  book(symbol: string): Book | undefined {
    return this.#books.get(symbol);
  }

  /** When the last live price of this contract came, or nothing if there was none yet. */
  liveAt(symbol: string): Date | undefined {
    const time = this.#liveAt.get(symbol);
    return time === undefined ? undefined : new Date(time);
  }

  /** Contracts against USDT that are open, the recorded ones first. */
  choices(): TestnetSymbol[] {
    const first = recorded.symbols.map((item) => item.symbol);
    return [...this.#symbols.values()]
      .filter((item) => item.status === "TRADING" && item.quoteAsset === "USDT")
      .sort((a, b) => rank(first, a.symbol) - rank(first, b.symbol) || a.symbol.localeCompare(b.symbol));
  }

  start(): void {
    void this.#loadRules();
    this.#connect();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.#disconnect();
      else this.#connect();
    });
    addEventListener("online", () => {
      if (!document.hidden) this.#connect();
    });
  }

  choose(symbol: string): void {
    if (symbol === this.#symbol) return;
    this.#symbol = symbol;
    this.pricesFrom = "recorded";
    if (!document.hidden) this.#connect();
  }

  async #loadRules(attempt = 1): Promise<void> {
    try {
      const symbols = await fetchSymbols(AbortSignal.timeout(20_000));
      this.#symbols = new Map(symbols.map((item) => [item.symbol, item]));
      this.rulesFrom = "live";
      this.onRules();
    } catch {
      if (attempt < 5) setTimeout(() => void this.#loadRules(attempt + 1), 4000 * attempt);
    }
  }

  #connect(): void {
    this.#disconnect();
    const symbol = this.#symbol;
    const name = symbol.toLowerCase();
    const socket = new WebSocket(`${STREAMS}/stream?streams=${name}@bookTicker/${name}@markPrice@1s`);
    this.#socket = socket;
    this.#watchSilence();
    let quote: { bid: string; ask: string } | undefined;
    let mark: string | undefined;
    const take = () => {
      if (this.#socket !== socket || !quote) return;
      const book: Book = { ...quote, mark: mark ?? quote.bid };
      if (!(Number(book.bid) > 0 && Number(book.ask) > 0 && Number(book.mark) > 0)) return;
      this.#books.set(symbol, book);
      this.#liveAt.set(symbol, Date.now());
      this.pricesFrom = "live";
      this.onPrice(symbol);
    };
    socket.onmessage = (event) => {
      this.#pause = 1000;
      this.#watchSilence();
      const { data } = JSON.parse(event.data);
      if (data.e === "markPriceUpdate") mark = data.p;
      else quote = { bid: data.b, ask: data.a };
      take();
    };
    fetchQuote(symbol, AbortSignal.timeout(10_000)).then(
      (first) => {
        quote ??= first;
        take();
      },
      () => {}, // The stream brings the prices, too.
    );
    socket.onclose = () => {
      if (this.#socket === socket) this.#tryAgain();
    };
  }

  #watchSilence(): void {
    clearTimeout(this.#silence);
    this.#silence = setTimeout(() => this.#tryAgain(), SILENCE_MS);
  }

  #tryAgain(): void {
    this.#disconnect();
    this.pricesFrom = "recorded";
    this.onPrice(this.#symbol);
    this.#retry = setTimeout(() => this.#connect(), this.#pause);
    this.#pause = Math.min(this.#pause * 2, LONGEST_PAUSE_MS);
  }

  #disconnect(): void {
    clearTimeout(this.#retry);
    clearTimeout(this.#silence);
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
  }
}

function rank(first: string[], symbol: string): number {
  const place = first.indexOf(symbol);
  return place < 0 ? first.length : place;
}
