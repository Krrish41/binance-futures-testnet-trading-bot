import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { type Book, PracticeExchange } from "../src/exchange/practice.ts";
import { type RawOrder, type SymbolRules, readOrder, toPayload } from "../src/order/check.ts";
import { signedRequest, textToSign } from "../src/order/sign.ts";

const KEY = { apiKey: "practice-key", secret: "practice-secret" };
const NOW = 1_798_777_200_000;
const rules: SymbolRules[] = JSON.parse(readFileSync(new URL("../../tests/shared/rules.json", import.meta.url), "utf-8"));
const bitcoin: SymbolRules = {
  ...rules[0]!,
  filters: [...rules[0]!.filters, { filterType: "PERCENT_PRICE", multiplierUp: "1.0500", multiplierDown: "0.9500" }],
};

function setUp() {
  const book: Book = { bid: "50000.0", ask: "50000.1", mark: "50000.0" };
  const exchange = new PracticeExchange({ key: KEY, rules: () => bitcoin, book: () => book, now: () => NOW });
  return { exchange, book };
}

async function request(changes: Partial<RawOrder> = {}, key = KEY, timestamp = NOW) {
  const order = readOrder({ symbol: "BTCUSDT", side: "BUY", orderType: "LIMIT", quantity: "0.002", price: "50100", ...changes });
  return signedRequest(order.orderType === "STOP" ? "algoOrder.place" : "order.place", toPayload(order, "web-1"), key, timestamp, "1");
}

test("the text to sign is sorted by name and leaves the signature out", () => {
  assert.equal(textToSign({ timestamp: 1, signature: "x", apiKey: "k", symbol: "BTCUSDT" }), "apiKey=k&symbol=BTCUSDT&timestamp=1");
});

test("a market order is filled at the best price of the other side", async () => {
  for (const [side, price] of [["BUY", "50000.1"], ["SELL", "50000"]] as const) {
    const answer = await setUp().exchange.send(await request({ side, orderType: "MARKET", price: null }));
    assert.deepEqual([answer.status, answer.result?.["status"], answer.result?.["avgPrice"]], [200, "FILLED", price]);
  }
});

test("one changed digit makes the signature worthless", async () => {
  const signed = await request();
  const answer = await setUp().exchange.send({ ...signed, params: { ...signed.params, quantity: "0.003" } });

  assert.deepEqual(answer.error, { code: -1022, msg: "Signature for this request is not valid." });
});

test("another key and an old request are refused", async () => {
  const { exchange } = setUp();
  assert.equal((await exchange.send(await request({}, { ...KEY, apiKey: "other" }))).error?.code, -2015);
  assert.equal((await exchange.send(await request({}, { ...KEY, secret: "other" }))).error?.code, -1022);
  assert.equal((await exchange.send(await request({}, KEY, NOW - 5001))).error?.code, -1021);
  assert.equal((await exchange.send(await request({}, KEY, NOW + 1001))).error?.code, -1021);
  assert.equal(exchange.orders.length, 0);
});

test("a limit order waits until the price reaches it and gets its own price", async () => {
  const { exchange, book } = setUp();
  const filled: string[] = [];
  exchange.onFill = (order) => filled.push(order.averagePrice!);
  const answer = await exchange.send(await request({ price: "49900" }));
  assert.equal(answer.result?.["status"], "NEW");

  Object.assign(book, { bid: "49900.0", ask: "49900.1" });
  exchange.update("BTCUSDT");
  assert.deepEqual(filled, []);

  Object.assign(book, { bid: "49899.9", ask: "49900.0" });
  exchange.update("BTCUSDT");
  exchange.update("BTCUSDT");
  assert.deepEqual(filled, ["49900"]);
});

test("a stop order sleeps until its price, then becomes a limit order", async () => {
  const { exchange, book } = setUp();
  const answer = await exchange.send(await request({ orderType: "STOP", stopPrice: "50200", price: "50300" }));
  assert.equal(answer.result?.["algoStatus"], "NEW");

  exchange.update("BTCUSDT");
  assert.equal(exchange.orders[0]?.status, "NEW");

  Object.assign(book, { bid: "50200.0", ask: "50200.1", mark: "50200.0" });
  exchange.update("BTCUSDT");
  assert.equal(exchange.orders[0]?.status, "FILLED");
});

test("the time in force decides what happens when nothing can be filled at once", async () => {
  const send = async (timeInForce: string, price: string) => {
    const answer = await setUp().exchange.send(await request({ timeInForce, price }));
    return answer.error?.code ?? answer.result?.["status"];
  };
  assert.deepEqual([await send("IOC", "49900"), await send("FOK", "49900"), await send("GTX", "49900")], ["EXPIRED", -5021, "NEW"]);
  assert.deepEqual([await send("IOC", "50100"), await send("FOK", "50100"), await send("GTX", "50100")], ["FILLED", "FILLED", -5022]);
});

test("prices far away from the market, late stops and small market orders are refused", async () => {
  const code = async (changes: Partial<RawOrder>) => (await setUp().exchange.send(await request(changes))).error?.code;

  assert.equal(await code({ price: "52500.1" }), -4016);
  assert.equal(await code({ price: "52500" }), undefined);
  assert.equal(await code({ side: "SELL", price: "47499.9" }), -4024);
  assert.equal(await code({ orderType: "STOP", stopPrice: "49999", price: "50000" }), -2021);
  assert.equal(await code({ orderType: "MARKET", price: null, quantity: "0.0009" }), -4164);
});
