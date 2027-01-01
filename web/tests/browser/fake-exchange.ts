/** Stands in for the test exchange, so that the browser tests need neither internet nor a key. */
import { createHmac } from "node:crypto";
import type { Page, Route, WebSocketRoute } from "@playwright/test";
import rules from "../../../tests/shared/rules.json" with { type: "json" };

interface Asked {
  id: string;
  method: string;
  params?: Record<string, string | number>;
}

type Reply = { status: number; result?: object; error?: { code: number; msg: string } } | "hang up";

export const KEY = "k".repeat(40) + "0123456789abcdefghijklmn";
export const SECRET = "s".repeat(40) + "0123456789abcdefghijklmn";
export const CLOCK = 1_798_800_000_000;
const LEVELS = 40;
const OPEN = { "access-control-allow-origin": "*" };

type Levels = [price: string, quantity: string][];

export class FakeExchange {
  /** Everything that came over the connection for orders. */
  readonly asked: Asked[] = [];
  /** What it says to an order, and to the search for one. */
  order: Reply = { status: 200, result: { orderId: 77, status: "NEW", avgPrice: "0.00" } };
  search: Reply = { status: 400, error: { code: -2013, msg: "Order does not exist." } };

  /** The best prices of the three markets, bid and ask. */
  readonly quotes: Record<string, [bid: number, ask: number]> = {
    BTCUSDT: [61230.1, 61230.2],
    ETHUSDT: [1603.15, 1603.21],
    SOLUSDT: [74.15, 74.16],
  };

  /** What is offered at each price, from the next change of the price on. */
  amount = "3";

  #stream: WebSocketRoute | null = null;
  #symbol = "";
  #last = 100;

  static async on(page: Page, { reachable = true } = {}): Promise<FakeExchange> {
    const exchange = new FakeExchange();
    await page.route("**/fapi/v1/exchangeInfo", (route) =>
      reachable
        ? route.fulfill({ json: { symbols: rules }, headers: OPEN })
        : route.abort(),
    );
    const forSymbol = (answer: (symbol: string) => object) => (route: Route) =>
      reachable ? route.fulfill({ json: answer(new URL(route.request().url()).searchParams.get("symbol")!), headers: OPEN }) : route.abort();
    await page.route("**/fapi/v1/depth?*", forSymbol((symbol) => ({ lastUpdateId: exchange.#last, ...bookAround(...exchange.quotes[symbol]!) })));
    await page.route("**/fapi/v1/aggTrades?*", forSymbol(() => []));
    await page.routeWebSocket(/fstream\.binancefuture\.com/, (socket) => {
      if (!reachable) {
        void socket.close();
        return;
      }
      exchange.#stream = socket;
      exchange.#symbol = socket.url().match(/streams=(\w+)@/)![1]!.toUpperCase();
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

  /** The market of the page moves there. Like the exchange it tells only what changed: old prices have no amount any more. */
  price(bid: number, ask: number): void {
    const before = bookAround(...this.quotes[this.#symbol]!);
    const after = bookAround(bid, ask, this.amount);
    const change = (old: Levels, now: Levels) => [...old.map(([price]) => [price, "0"]), ...now];
    const update = { e: "depthUpdate", pu: this.#last, U: this.#last + 1, u: this.#last + 1 };
    this.#last += 1;
    this.quotes[this.#symbol] = [bid, ask];
    this.#stream!.send(JSON.stringify({ data: { ...update, b: change(before.bids, after.bids), a: change(before.asks, after.asks) } }));
  }

  /** The connection ends, and every new one as well. */
  async hangUp(page: Page): Promise<void> {
    await page.routeWebSocket(/fstream\.binancefuture\.com/, (socket) => void socket.close());
    await this.#stream?.close();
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

/** An order book with the same amount at every price. */
export function bookAround(bid: number, ask: number, amount = "3"): { bids: Levels; asks: Levels } {
  const levels = (best: number, way: number): Levels =>
    Array.from({ length: LEVELS }, (_, index) => [(best + way * index * best * 2e-5).toFixed(4), amount]);
  return { bids: levels(bid, -1), asks: levels(ask, 1) };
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
