/**
 * Records one moment of the test exchange. The page starts with it until the live market arrives.
 * Run it in web: node scripts/record-market.ts
 */
import { writeFileSync } from "node:fs";
import { Feed } from "../src/exchange/feed.ts";
import { MARKETS, depthOf } from "../src/market.ts";

Object.assign(globalThis, { document: { hidden: false, addEventListener() {} }, addEventListener() {} });
const { symbol, step, places } = MARKETS[0]!;
const feed = new Feed(symbol);
feed.start();

const timer = setInterval(() => {
  const depth = feed.state === "live" ? depthOf(feed.book, step) : null;
  if (!depth) return;
  clearInterval(timer);
  const price = Number(((feed.book.bid + feed.book.ask) / 2).toFixed(places));
  const recorded = new Date().toISOString().slice(0, 10);
  const target = new URL("../src/exchange/recorded-market.json", import.meta.url);
  writeFileSync(target, `${JSON.stringify({ recorded, symbol, price, depth: Array.from(depth, (amount) => Number(amount.toFixed(1))) })}\n`);
  console.log(`${symbol} at ${price}`);
  process.exit();
}, 500);
