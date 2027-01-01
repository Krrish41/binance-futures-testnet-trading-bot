/** Stands in for the test exchange, so that the browser tests need neither internet nor a key. */
import { createHmac } from "node:crypto";
import type { Page, WebSocketRoute } from "@playwright/test";
import recorded from "../../src/exchange/recorded-rules.json" with { type: "json" };

interface Asked {
  id: string;
  method: string;
  params?: Record<string, string | number>;
}

type Reply = { status: number; result?: object; error?: { code: number; msg: string } } | "hang up";

export const KEY = "k".repeat(40) + "0123456789abcdefghijklmn";
export const SECRET = "s".repeat(40) + "0123456789abcdefghijklmn";
export const CLOCK = 1_798_800_000_000;

export class FakeExchange {
  /** Everything that came over the connection for orders. */
  readonly asked: Asked[] = [];
  /** What it says to an order, and to the search for one. */
  order: Reply = { status: 200, result: { orderId: 77, status: "NEW", avgPrice: "0.00" } };
  search: Reply = { status: 400, error: { code: -2013, msg: "Order does not exist." } };

  /** The best prices of contracts that somebody may ask for, bid and ask. */
  readonly quotes: Record<string, [string, string]> = {};

  #stream: WebSocketRoute | null = null;

  static async on(page: Page, { reachable = true } = {}): Promise<FakeExchange> {
    const exchange = new FakeExchange();
    await page.route("**/fapi/v1/exchangeInfo", (route) =>
      reachable
        ? route.fulfill({ json: { symbols: recorded.symbols }, headers: { "access-control-allow-origin": "*" } })
        : route.abort(),
    );
    await page.route("**/fapi/v1/ticker/bookTicker?*", (route) => {
      const symbol = new URL(route.request().url()).searchParams.get("symbol");
      const quote = exchange.quotes[symbol!];
      return reachable && quote
        ? route.fulfill({ json: { symbol, bidPrice: quote[0], askPrice: quote[1] }, headers: { "access-control-allow-origin": "*" } })
        : route.abort();
    });
    await page.routeWebSocket(/fstream\.binancefuture\.com/, (socket) => {
      if (!reachable) void socket.close();
      else exchange.#stream = socket;
    });
    await page.routeWebSocket(/testnet\.binancefuture\.com\/ws-fapi/, (socket) => {
      if (!reachable) {
        void socket.close();
        return;
      }
      socket.onMessage((text) => exchange.#answer(socket, JSON.parse(String(text))));
    });
    return exchange;
  }

  price(bid: string, ask: string): void {
    if (!this.#stream) throw new Error("The page hasn't asked for prices yet.");
    this.#stream.send(JSON.stringify({ data: { e: "bookTicker", b: bid, a: ask } }));
    this.mark(bid);
  }

  /** Comes every second, also when the best prices stay the same. */
  mark(price: string): void {
    this.#stream?.send(JSON.stringify({ data: { e: "markPriceUpdate", p: price } }));
  }

  /** The prices stop, and nobody answers a new connection with one. */
  async hangUp(): Promise<void> {
    await this.#stream?.close();
  }

  get isWatched(): boolean {
    return this.#stream !== null;
  }

  #answer(socket: WebSocketRoute, request: Asked): void {
    this.asked.push(request);
    const reply: Reply =
      request.method === "time"
        ? { status: 200, result: { serverTime: CLOCK } }
        : request.method.endsWith(".place")
          ? this.order
          : this.search;
    if (reply === "hang up") void socket.close();
    else socket.send(JSON.stringify({ id: request.id, ...reply }));
  }
}

/** The signature as the exchange calculates it, written a second time and without the code of the page. */
export function expectedSignature(text: string, secret: string): string {
  return createHmac("sha256", secret).update(text).digest("hex");
}

export function signedText(params: Record<string, string | number>): string {
  return Object.entries(params)
    .filter(([name]) => name !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
}
