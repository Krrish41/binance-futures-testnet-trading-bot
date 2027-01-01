/** The live market of the test exchange: the order book and the trades of one contract. No key is needed for that. */

export const REST = "https://testnet.binancefuture.com";
export const STREAMS = "wss://fstream.binancefuture.com";
const LEVELS = 500;
const SILENCE_MS = 20_000;
const LONGEST_PAUSE_MS = 30_000;
/** So long the exchange has time to answer itself. After that the server of the page is asked as well. */
const PATIENCE_MS = 2000;
const RELAY_MS = 1000;

export interface MarketTrade {
  price: number;
  quantity: number;
  /** Milliseconds since 1970, by the clock of the exchange. */
  time: number;
  /** Whether the buyer took the offer of a seller. */
  isBuy: boolean;
}

export type FeedState = "waiting" | "live" | "lost";

type Level = [price: string, quantity: string];

interface DepthUpdate {
  /** First and last change in this message, and the last one in the message before. */
  U: number;
  u: number;
  pu: number;
  b: Level[];
  a: Level[];
}

interface RestTrade {
  /** Its number. */
  a: number;
  p: string;
  q: string;
  T: number;
  m: boolean;
}

const read = ({ p, q, T, m }: RestTrade): MarketTrade => ({ price: Number(p), quantity: Number(q), time: T, isBuy: !m });

/** What is offered at each price. */
export class Book {
  readonly bids = new Map<number, number>();
  readonly asks = new Map<number, number>();

  take(bids: readonly Level[], asks: readonly Level[]): void {
    for (const [side, levels] of [[this.bids, bids], [this.asks, asks]] as const) {
      for (const [price, quantity] of levels) {
        if (Number(quantity) === 0) side.delete(Number(price));
        else side.set(Number(price), Number(quantity));
      }
    }
  }

  get bid(): number {
    return Math.max(...this.bids.keys());
  }

  get ask(): number {
    return Math.min(...this.asks.keys());
  }

  get isWhole(): boolean {
    return this.bids.size > 0 && this.asks.size > 0 && this.bid < this.ask;
  }
}

export class Feed {
  onTrade: (trade: MarketTrade) => void = () => {};
  /** The latest trades from before the connection, once for each contract and before its first order book counts as live. */
  onHistory: (trades: MarketTrade[]) => void = () => {};
  onState: (state: FeedState) => void = () => {};
  book = new Book();
  state: FeedState = "waiting";

  #symbol: string;
  #socket: WebSocket | null = null;
  #early: DepthUpdate[] = [];
  #last = 0;
  #pause = 1000;
  #hasHistory = false;
  #isDirect = false;
  #isRelayed = false;
  #latestTrade = 0;
  #relay: ReturnType<typeof setTimeout> | undefined;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #silence: ReturnType<typeof setTimeout> | undefined;

  constructor(symbol: string) {
    this.#symbol = symbol;
  }

  start(): void {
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
    this.#hasHistory = false;
    this.#latestTrade = 0;
    this.#say("waiting");
    if (!document.hidden) this.#connect();
  }

  #say(state: FeedState): void {
    if (state === this.state) return;
    this.state = state;
    this.onState(state);
  }

  #connect(): void {
    this.#disconnect();
    const symbol = this.#symbol;
    const name = symbol.toLowerCase();
    const socket = new WebSocket(`${STREAMS}/stream?streams=${name}@depth@100ms/${name}@aggTrade`);
    this.#socket = socket;
    this.#early = [];
    this.#last = 0;
    this.#watchSilence();
    this.#askServer(PATIENCE_MS);
    socket.onopen = () => void this.#load(socket, symbol);
    socket.onmessage = (event) => {
      this.#watchSilence();
      const { data } = JSON.parse(event.data);
      if (data.e === "aggTrade") {
        this.onTrade({ price: Number(data.p), quantity: Number(data.q), time: data.T, isBuy: !data.m });
      } else if (data.e === "depthUpdate") {
        if (this.#last === 0) this.#early.push(data);
        else this.#follow(data);
      }
    };
    socket.onclose = () => {
      if (this.#socket === socket) this.#tryAgain();
    };
  }

  /** The stream tells only what changes, so the whole book is asked for once. */
  async #load(socket: WebSocket, symbol: string): Promise<void> {
    try {
      const signal = AbortSignal.timeout(10_000);
      const [whole, trades] = await Promise.all([
        ask<{ lastUpdateId: number; bids: Level[]; asks: Level[] }>(`depth?symbol=${symbol}&limit=${LEVELS}`, signal),
        // Without the old trades the new ones come all the same.
        this.#hasHistory ? [] : ask<RestTrade[]>(`aggTrades?symbol=${symbol}&limit=200`, signal).catch(() => []),
      ]);
      if (this.#socket !== socket) return;
      const book = new Book();
      book.take(whole.bids, whole.asks);
      this.book = book;
      this.#last = whole.lastUpdateId;
      this.#pause = 1000;
      for (const update of this.#early.splice(0)) this.#follow(update, true);
      this.#isDirect = true;
      this.#isRelayed = false;
      clearTimeout(this.#relay);
      if (!this.#hasHistory) this.onHistory(trades.map(read));
      this.#hasHistory = true;
      this.#say("live");
    } catch {
      if (this.#socket === socket) this.#tryAgain();
    }
  }

  /** For browsers that can't reach the exchange: the server of the page asks it once a second for everybody. */
  #askServer(pause: number): void {
    clearTimeout(this.#relay);
    this.#relay = setTimeout(async () => {
      const symbol = this.#symbol;
      const isAsked = () => symbol === this.#symbol && !this.#isDirect && !document.hidden;
      try {
        const response = await fetch(`/api/market?symbol=${symbol}`, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const answer: { depth: { bids: Level[]; asks: Level[] }; trades: RestTrade[] } = await response.json();
        if (!isAsked()) return;
        const book = new Book();
        book.take(answer.depth.bids, answer.depth.asks);
        if (!book.isWhole) throw new Error("There is nothing in the order book.");
        this.book = book;
        const trades = answer.trades.filter(({ a }) => a > this.#latestTrade);
        if (this.#latestTrade === 0) this.onHistory(trades.map(read));
        else for (const trade of trades) this.onTrade(read(trade));
        this.#latestTrade = trades.at(-1)?.a ?? this.#latestTrade;
        this.#isRelayed = true;
        this.#say("live");
      } catch {
        if (isAsked() && this.#isRelayed) this.#say("lost");
        this.#isRelayed = false;
      }
      if (isAsked()) this.#askServer(this.#isRelayed ? RELAY_MS : LONGEST_PAUSE_MS / 6);
    }, pause);
  }

  #follow(update: DepthUpdate, isFirst = false): void {
    if (update.u < this.#last) return;
    // A message is missing. Then the book is asked for again.
    if (!isFirst && update.pu !== this.#last && update.U > this.#last + 1 && update.pu > this.#last) {
      this.#last = 0;
      if (this.#socket) void this.#load(this.#socket, this.#symbol);
      return;
    }
    this.#last = update.u;
    this.book.take(update.b, update.a);
  }

  #watchSilence(): void {
    clearTimeout(this.#silence);
    this.#silence = setTimeout(() => this.#tryAgain(), SILENCE_MS);
  }

  #tryAgain(): void {
    this.#disconnect();
    if (!this.#isRelayed) this.#say("lost");
    this.#askServer(this.#isRelayed ? RELAY_MS : 0);
    this.#retry = setTimeout(() => this.#connect(), this.#pause);
    this.#pause = Math.min(this.#pause * 2, LONGEST_PAUSE_MS);
  }

  #disconnect(): void {
    clearTimeout(this.#retry);
    clearTimeout(this.#silence);
    clearTimeout(this.#relay);
    this.#isDirect = false;
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
  }
}

async function ask<Answer>(path: string, signal: AbortSignal): Promise<Answer> {
  const response = await fetch(`${REST}/fapi/v1/${path}`, { signal });
  if (!response.ok) throw new Error(`The test exchange answered with HTTP ${response.status}.`);
  return response.json();
}