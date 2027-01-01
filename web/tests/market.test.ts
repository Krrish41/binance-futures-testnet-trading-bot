import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Book } from "../src/exchange/feed.ts";
import { MARKETS, STEPS, depthOf, gainNow, matchOrder } from "../src/market.ts";
import { profileOf } from "../src/scene/ground.ts";
import recorded from "../src/recorded-commands.json" with { type: "json" };

const book = new Book();
book.take(
  [["99", "1"], ["98.5", "2"], ["90", "4"]],
  [["101", "3"], ["103", "5"]],
);

test("the relief shows what lies in the book up to each step away from the middle", () => {
  const depth = depthOf(book, 0.5)!;
  const buyers = (step: number) => depth[step];
  const sellers = (step: number) => depth[STEPS + step];
  assert.deepEqual([buyers(1), buyers(2), buyers(3), buyers(19), buyers(20), buyers(STEPS - 1)], [0, 1, 3, 3, 7, 7]);
  assert.deepEqual([sellers(1), sellers(2), sellers(5), sellers(6), sellers(STEPS - 1)], [0, 3, 3, 8, 8]);
});

test("the relief falls softly from both sides to the price, and stays between 0 and 1", () => {
  const profile = profileOf(depthOf(book, 0.5)!);
  assert.equal(profile.length, STEPS * 2);
  assert.ok(Math.abs(profile[0]! - 7 / 8) < 1e-6 && Math.abs(profile.at(-1)! - 1) < 1e-6);
  for (let column = 1; column < profile.length; column += 1) {
    const rise = profile[column]! - profile[column - 1]!;
    assert.ok(Math.abs(rise) < 0.08, `no step is left at ${column}`);
    if (column < STEPS - 20) assert.ok(rise < 1e-6, `the buyers fall to the price at ${column}`);
    if (column > STEPS + 20) assert.ok(rise > -1e-6, `the sellers rise from the price at ${column}`);
  }
  assert.ok(Math.min(...profile) >= 0 && Math.max(...profile) <= 1 + 1e-6);
});

test("an amount of zero takes a price out of the book", () => {
  const changed = new Book();
  changed.take([["99", "1"], ["98", "1"]], [["101", "1"]]);
  changed.take([["99", "0"]], []);

  assert.deepEqual([changed.bid, changed.ask], [98, 101]);
  changed.take([["98", "0"]], []);
  assert.equal(depthOf(changed, 1), null);
});

test("a book whose sides cross each other is not shown", () => {
  const crossed = new Book();
  crossed.take([["102", "1"]], [["101", "1"]]);
  assert.equal(depthOf(crossed, 1), null);
});

test("an order takes the best offers of the other side until it is filled", () => {
  assert.deepEqual(matchOrder(book, "BUY", 3), { price: 101, offers: 1 });
  assert.deepEqual(matchOrder(book, "BUY", 4), { price: (3 * 101 + 103) / 4, offers: 2 });
  assert.deepEqual(matchOrder(book, "SELL", 1), { price: 99, offers: 1 });
  assert.deepEqual(matchOrder(book, "SELL", 7), { price: (99 + 2 * 98.5 + 4 * 90) / 7, offers: 3 });
  assert.equal(matchOrder(book, "BUY", 8.01), null);
});

test("an offer that arrives later but is better is taken first", () => {
  const changed = new Book();
  changed.take([["90", "1"]], [["103", "1"]]);
  changed.take([["99", "1"]], [["101", "1"]]);
  assert.equal(matchOrder(changed, "BUY", 1)!.price, 101);
  assert.equal(matchOrder(changed, "SELL", 1)!.price, 99);
});

test("a position is worth what closing it would bring", () => {
  assert.equal(gainNow({ side: "BUY", quantity: 1, price: 101 }, book), -2);
  assert.equal(gainNow({ side: "SELL", quantity: 2, price: 103 }, book), 4);
  assert.equal(gainNow({ side: "BUY", quantity: 100, price: 101 }, book), null);
});

test("the server knows the same markets as the page", () => {
  const server = readFileSync(new URL("../../trading_bot/server/web.py", import.meta.url), "utf-8");
  const symbols = server.match(/^SYMBOLS = \((.+)\)/m)![1]!.split(", ").map((name) => JSON.parse(name));
  assert.deepEqual(MARKETS.map(({ symbol }) => symbol), symbols);
});

test("there is a recorded command for every button", () => {
  for (const { symbol, quantity } of MARKETS) {
    for (const side of ["BUY", "SELL"]) {
      const run = recorded.runs.find((item) => item.symbol === symbol && item.side === side)!;
      assert.equal(run.command, `python cli.py --symbol ${symbol} --side ${side} --order-type MARKET --quantity ${quantity} --dry-run`);
      assert.match(run.output, /was not sent/);
    }
  }
});
