/** Orders with the visitor's own key. The browser signs them and sends them straight to the test exchange. */
import { Choice, find, number } from "./dom.ts";
import { NoConnection, OutcomeUnknown, fetchSymbols, placeOnTestnet } from "./exchange/testnet.ts";
import { type Order, OrderError, type OrderType, type Side, type SymbolRules, checkRules, readOrder, toPayload } from "./order/check.ts";
import { format } from "./order/decimal.ts";
import { newClientOrderId } from "./order/sign.ts";
import { Stage } from "./stage.ts";

const KINDS: readonly { type: OrderType; name: string }[] = [
  { type: "MARKET", name: "Market" },
  { type: "LIMIT", name: "Limit" },
  { type: "STOP", name: "Stop" },
];
const UNKNOWN_KEY = [-2014, -2015, -1022];

const stage = new Stage();
const quantity = find<HTMLInputElement>("quantity");
const price = find<HTMLInputElement>("price-field");
const stopPrice = find<HTMLInputElement>("stop-price");
const buttons: Record<Side, HTMLButtonElement> = { BUY: find("buy"), SELL: find("sell") };
let kind: OrderType = "MARKET";
let rules: Promise<SymbolRules[]> | null = null;

function say(text: string): void {
  find("word").hidden = text === "";
  find("word").textContent = text;
}

function suggestPrice(): void {
  const { book, market } = stage;
  price.value = stopPrice.value = book ? book.bid.toFixed(market.places) : "";
}

function showKind(next: OrderType): void {
  kind = next;
  find("price-part").hidden = next === "MARKET";
  find("stop-part").hidden = next !== "STOP";
  if (!price.value) suggestPrice();
}

/** The rules of the exchange, asked for once. */
async function rulesOf(symbol: string): Promise<SymbolRules> {
  rules ??= fetchSymbols(AbortSignal.timeout(20_000));
  const all = await rules.catch(() => {
    rules = null;
    throw new NoConnection("The test exchange doesn't answer, so the order can't be checked. Please try it again.");
  });
  return all.find((item) => item.symbol === symbol)!;
}

function read(side: Side): Order {
  return readOrder({
    symbol: stage.market.symbol,
    side,
    orderType: kind,
    quantity: quantity.value,
    price: kind === "MARKET" ? null : price.value,
    stopPrice: kind === "STOP" ? stopPrice.value : null,
  });
}

async function send(side: Side): Promise<void> {
  const key = { apiKey: find<HTMLInputElement>("api-key").value.trim(), secret: find<HTMLInputElement>("secret").value.trim() };
  if (!key.apiKey || !key.secret) {
    say("Enter the key and its secret first.");
    find(key.apiKey ? "secret" : "api-key").focus();
    return;
  }
  const { market, scene } = stage;
  say("Your order is on its way to the test exchange.");
  buttons.BUY.disabled = buttons.SELL.disabled = true;
  try {
    const order = read(side);
    checkRules(order, await rulesOf(market.symbol));
    const amount = format(order.quantity);
    const limit = order.price ? number(Number(format(order.price)), market.places) : "AT MARKET";
    scene?.throwCoin({ verb: side, quantity: amount, unit: market.name, price: limit });
    const { answer } = await placeOnTestnet(toPayload(order, newClientOrderId()), key);
    if (!answer.result) {
      scene?.takeCoin();
      const isUnknown = UNKNOWN_KEY.includes(answer.error!.code);
      say(isUnknown ? "The test exchange doesn't accept this key or its secret." : `The test exchange refused the order: ${answer.error!.msg}`);
      return;
    }
    const { avgPrice, executedQty, orderId, algoId } = answer.result as Record<string, string | undefined>;
    const filled = Number(executedQty ?? 0);
    if (filled > 0) {
      const verb = side === "BUY" ? "Bought" : "Sold";
      const at = avgPrice ? number(Number(avgPrice), market.places) : "a price that the exchange didn't name";
      say(`${verb} ${filled} ${market.name} at ${at}, order ${orderId}. ${side === "BUY" ? "Sell" : "Buy"} the same amount to close the position.`);
      if (avgPrice) scene?.landCoin({ verb: verb.toUpperCase(), quantity: String(filled), unit: market.name, price: at }, Number(avgPrice) / market.step);
      else scene?.takeCoin();
    } else {
      scene?.takeCoin();
      say(`Accepted as order ${orderId ?? algoId}. It waits on the test exchange until the price reaches ${kind === "STOP" ? number(Number(format(order.stopPrice!)), market.places) : limit}.`);
    }
  } catch (error) {
    scene?.takeCoin();
    if (error instanceof OrderError || error instanceof NoConnection || error instanceof OutcomeUnknown) {
      say(error.message.charAt(0).toUpperCase() + error.message.slice(1));
    } else {
      throw error;
    }
  } finally {
    buttons.BUY.disabled = buttons.SELL.disabled = false;
  }
}

const kinds = new Choice(
  find("kinds"),
  KINDS,
  (button, { name }) => (button.textContent = name),
  ({ type }) => showKind(type),
);
kinds.show(KINDS[0]!);
stage.onMarket = () => {
  buttons.BUY.textContent = `Buy ${stage.market.name}`;
  buttons.SELL.textContent = `Sell ${stage.market.name}`;
  quantity.value = stage.market.quantity;
  price.value = stopPrice.value = "";
};
// The suggested price is the one of the moment when the market arrives. After that it belongs to the visitor.
stage.onPrice = () => {
  if (!price.value && stage.book && document.activeElement !== price) suggestPrice();
};
buttons.BUY.addEventListener("click", () => void send("BUY"));
buttons.SELL.addEventListener("click", () => void send("SELL"));
stage.onMarket();
stage.start();
