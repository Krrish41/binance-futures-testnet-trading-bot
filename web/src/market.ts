/** The three markets of the page, how an order is matched there, and how an order book becomes a plate of metal. */
import type { Book, MarketTrade } from "./exchange/feed.ts";
import type { Side } from "./order/check.ts";
import { type Moment, STEPS } from "./scene/plates.ts";

export { STEPS };

export interface Market {
  symbol: string;
  name: string;
  /** What one press of a button buys or sells. */
  quantity: string;
  /** One step of the picture in USDT. */
  step: number;
  places: number;
}

export const MARKETS: readonly Market[] = [
  { symbol: "BTCUSDT", name: "BTC", quantity: "0.002", step: 0.6, places: 1 },
  { symbol: "ETHUSDT", name: "ETH", quantity: "0.05", step: 0.02, places: 2 },
  { symbol: "SOLUSDT", name: "SOL", quantity: "1", step: 0.0008, places: 2 },
];

export interface Filled {
  side: Side;
  quantity: number;
  /** The average of all offers that it took. */
  price: number;
}

/** Takes the best offers of the other side until the amount is reached, as an exchange does. Null if there are too few. */
export function matchOrder(book: Book, side: Side, quantity: number): { price: number; offers: number } | null {
  const offered = side === "BUY" ? [...book.asks].sort(([a], [b]) => a - b) : [...book.bids].sort(([a], [b]) => b - a);
  let left = quantity;
  let paid = 0;
  for (const [index, [price, amount]] of offered.entries()) {
    const taken = Math.min(left, amount);
    paid += taken * price;
    left -= taken;
    if (left <= quantity * 1e-9) return { price: paid / quantity, offers: index + 1 };
  }
  return null;
}

/** What closing a position at this moment would bring, in USDT and before fees. */
export function gainNow({ side, quantity, price }: Filled, book: Book): number | null {
  const match = matchOrder(book, side === "BUY" ? "SELL" : "BUY", quantity);
  return match && (match.price - price) * quantity * (side === "BUY" ? 1 : -1);
}

/** Adds up what lies in the book from the gap outwards. */
export function momentOf(book: Book, step: number): Moment | null {
  if (!book.isWhole) return null;
  const { bid, ask } = book;
  const middle = (bid + ask) / 2;
  const amounts = new Float32Array(STEPS * 2);
  for (const [levels, first] of [[book.bids, 0], [book.asks, STEPS]] as const) {
    for (const [price, quantity] of levels) {
      const away = Math.floor(Math.abs(price - middle) / step);
      if (away < STEPS) amounts[first + away]! += quantity;
    }
    for (let i = first + 1; i < first + STEPS; i += 1) amounts[i]! += amounts[i - 1]!;
  }
  return { amounts, middle: middle / step, gap: (ask - bid) / 2 / step };
}

/** 0 for trades of about ten USDT, 1 for a hundred thousand. */
export const sizeOf = ({ price, quantity }: MarketTrade) => Math.min(1, Math.max(0, Math.log10((price * quantity) / 10) / 4));
