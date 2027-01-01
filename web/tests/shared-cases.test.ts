/** The page has to say the same as the command line, word for word and signature for signature. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { OrderError, type SymbolRules, checkRules, readOrder, toCommand, toPayload } from "../src/order/check.ts";
import { sign } from "../src/order/sign.ts";

interface Case {
  order: Record<"symbol" | "side" | "order_type" | "quantity" | "price" | "stop_price" | "time_in_force", string>;
  error?: string;
  unknownSymbol?: true;
  payload?: Record<string, string>;
  signature?: string;
}

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../tests/shared/${name}`, import.meta.url), "utf-8"));
const rules = new Map((read("rules.json") as SymbolRules[]).map((item) => [item.symbol, item]));
const shared: { clientOrderId: string; secret: string; timestamp: number; recvWindow: number; cases: Case[] } = read("order-cases.json");

async function answer({ order }: Case) {
  try {
    const request = readOrder({
      symbol: order.symbol,
      side: order.side,
      orderType: order.order_type,
      quantity: order.quantity,
      price: order.price,
      stopPrice: order.stop_price,
      timeInForce: order.time_in_force,
    });
    const symbolRules = rules.get(request.symbol);
    if (!symbolRules) return { unknownSymbol: true };
    checkRules(request, symbolRules);
    const payload = toPayload(request, shared.clientOrderId);
    const text = new URLSearchParams({ ...payload, recvWindow: String(shared.recvWindow), timestamp: String(shared.timestamp) });
    return {
      payload,
      path: request.orderType === "STOP" ? "/fapi/v1/algoOrder" : "/fapi/v1/order",
      signature: await sign(text.toString(), shared.secret),
    };
  } catch (error) {
    if (!(error instanceof OrderError)) throw error;
    return { error: error.message };
  }
}

test("every shared case gets the answer of the command line", async () => {
  assert.ok(shared.cases.length > 400);
  for (const item of shared.cases) {
    const { order, ...expected } = item;
    assert.deepEqual(await answer(item), expected, JSON.stringify(order));
  }
});

test("the signature is the one in the Binance documentation", async () => {
  // https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info, example for HMAC keys
  const text =
    "symbol=BTCUSDT&side=BUY&type=LIMIT&quantity=1&price=9000&timeInForce=GTC&recvWindow=5000&timestamp=1591702613943";
  const secret = "2b5eb11e18796d12d88f13dc27dbbd02c2cc51ff7059765ed9821957d82bb4d9";

  assert.equal(await sign(text, secret), "3c661234138461fcc7a7d8746c6558c9842d4e10870d2ecbedf7777cad694af9");
});

test("the command says the same as the order", () => {
  const order = readOrder({ symbol: "ethusdt", side: "SELL", orderType: "STOP", quantity: "0.100", price: "3000", stopPrice: "3010.5", timeInForce: "FOK" });

  assert.equal(
    toCommand(order),
    "python cli.py --symbol ETHUSDT --side SELL --order-type STOP --quantity 0.1 --price 3000 --stop-price 3010.5 --time-in-force FOK",
  );
});
