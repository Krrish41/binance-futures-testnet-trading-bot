/**
 * Records 38 seconds of the test exchange. The page starts with them, until the live plates have pushed them out.
 * Run it in web: node scripts/record-market.ts
 */
import { writeFileSync } from "node:fs";
import { Feed, type MarketTrade } from "../src/exchange/feed.ts";
import { MARKETS, momentOf, sizeOf } from "../src/market.ts";
import { PLATES, PLATE_SECONDS } from "../src/scene/plates.ts";

Object.assign(globalThis, { document: { hidden: false, addEventListener() {} }, addEventListener() {} });
const { symbol, step } = MARKETS[0]!;
const feed = new Feed(symbol);
const moments: { middle: number; gap: number; amounts: number[] }[] = [];
const trades: { place: number; second: number; size: number; isBuy: boolean }[] = [];
let begun = 0;

const short = (value: number, places: number) => Number(value.toFixed(places));
feed.onTrade = (trade: MarketTrade) => {
  if (!begun) return;
  const second = short((performance.now() - begun) / 1000, 2);
  trades.push({ place: short(trade.price / step, 2), second, size: short(sizeOf(trade), 2), isBuy: trade.isBuy });
};
feed.start();

const timer = setInterval(() => {
  const moment = feed.state === "live" ? momentOf(feed.book, step) : null;
  if (!moment) return;
  begun ||= performance.now();
  const { middle, gap, amounts } = moment;
  moments.push({ middle: short(middle, 2), gap: short(gap, 2), amounts: Array.from(amounts, (amount) => short(amount, 1)) });
  if (moments.length < PLATES) return;
  clearInterval(timer);
  const target = new URL("../src/exchange/recorded-market.json", import.meta.url);
  const recorded = new Date().toISOString().slice(0, 10);
  writeFileSync(target, `${JSON.stringify({ recorded, symbol, step, seconds: PLATE_SECONDS, moments, trades })}\n`);
  console.log(`${moments.length} moments and ${trades.length} trades of ${symbol}, price ${short(middle * step, 1)}`);
  process.exit();
}, PLATE_SECONDS * 1000);
