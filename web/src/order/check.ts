/**
 * The checks of the command line, in the same order and with the same words.
 * The originals are trading_bot/bot/validators.py and orders.py. Both sides are tested with tests/shared/order-cases.json.
 */
import { type Decimal, add, compare, decimal, format, multiply, readPositive, remainder, subtract, unitsToReach } from "./decimal.ts";

export const SIDES = ["BUY", "SELL"] as const;
export const ORDER_TYPES = ["MARKET", "LIMIT", "STOP"] as const;
export const TIMES_IN_FORCE = ["GTC", "IOC", "FOK", "GTX"] as const;
const SYMBOL_PATTERN = /^[A-Z0-9]{3,20}(_[0-9]{6})?$/;

export type Side = (typeof SIDES)[number];
export type OrderType = (typeof ORDER_TYPES)[number];
export type TimeInForce = (typeof TIMES_IN_FORCE)[number];
export type Field = "symbol" | "side" | "orderType" | "quantity" | "price" | "stopPrice" | "timeInForce";

export interface RawOrder {
  symbol: string;
  side: string;
  orderType: string;
  quantity: string;
  price?: string | null;
  stopPrice?: string | null;
  timeInForce?: string | null;
}

export interface Order {
  symbol: string;
  side: Side;
  orderType: OrderType;
  quantity: Decimal;
  price: Decimal | null;
  stopPrice: Decimal | null;
  timeInForce: TimeInForce | null;
}

export type Filter = { filterType: string } & Record<string, string>;

export interface SymbolRules {
  symbol: string;
  status: string;
  filters: Filter[];
}

/** What is wrong with the order. The coin shows the fault, the page offers the nearest values. */
export type Fault = "input" | "too small" | "too large" | "between steps" | "worth too little";

export class OrderError extends Error {
  readonly field: Field;
  readonly fault: Fault;
  readonly nearest: string[];

  constructor(message: string, field: Field, fault: Fault = "input", nearest: string[] = []) {
    super(message);
    this.field = field;
    this.fault = fault;
    this.nearest = nearest;
  }
}

/** Text in quotes as Python's repr writes it. */
function quoted(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  const inner = text
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t")
    .replaceAll("\u00a0", "\\xa0");
  return quote + (quote === "'" ? inner.replaceAll("'", "\\'") : inner) + quote;
}

function oneOf<T extends string>(allowed: readonly T[], text: string, name: string, field: Field): T {
  const value = text.trim().toUpperCase();
  const match = allowed.find((item) => item === value);
  if (!match) throw new OrderError(`${name} ${quoted(text)} is not one of ${allowed.join(", ")}.`, field);
  return match;
}

function positive(text: string, name: string, field: Field): Decimal {
  const value = readPositive(text);
  if (value === "not a number") throw new OrderError(`${name} ${quoted(text)} is not a number.`, field);
  if (value === "not greater than 0") throw new OrderError(`${name} ${quoted(text)} is not greater than 0.`, field);
  if (value === "too many digits") throw new OrderError(`${name} ${quoted(text)} has more than 28 digits.`, field);
  return value;
}

export function readOrder(raw: RawOrder): Order {
  const symbol = raw.symbol.trim().toUpperCase();
  if (!SYMBOL_PATTERN.test(symbol)) throw new OrderError(`symbol ${quoted(symbol)} does not look like BTCUSDT.`, "symbol");
  const side = oneOf(SIDES, raw.side, "side", "side");
  const orderType = oneOf(ORDER_TYPES, raw.orderType, "order type", "orderType");

  const needsPrice = orderType !== "MARKET";
  const needsStopPrice = orderType === "STOP";
  const prices = [
    { name: "price", field: "price", text: raw.price ?? null, needed: needsPrice },
    { name: "stop price", field: "stopPrice", text: raw.stopPrice ?? null, needed: needsStopPrice },
  ] as const;
  for (const { name, field, text, needed } of prices) {
    if (needed && text === null) throw new OrderError(`${orderType} orders need a ${name}.`, field);
    if (!needed && text !== null) throw new OrderError(`${orderType} orders take no ${name}.`, field);
  }
  const timeInForce = raw.timeInForce ?? null;
  if (orderType === "MARKET" && timeInForce !== null) {
    throw new OrderError("MARKET orders take no time in force.", "timeInForce");
  }

  return {
    symbol,
    side,
    orderType,
    quantity: positive(raw.quantity, "quantity", "quantity"),
    price: needsPrice ? positive(raw.price!, "price", "price") : null,
    stopPrice: needsStopPrice ? positive(raw.stopPrice!, "stop price", "stopPrice") : null,
    timeInForce: needsPrice ? oneOf(TIMES_IN_FORCE, timeInForce || "GTC", "time in force", "timeInForce") : null,
  };
}

export function findFilter(rules: SymbolRules, type: string): Filter {
  const filter = rules.filters.find((item) => item.filterType === type);
  if (!filter) throw new Error(`The exchange published no ${type} for ${rules.symbol}.`);
  return filter;
}

export function checkRules(order: Order, rules: SymbolRules): void {
  if (rules.status !== "TRADING") {
    throw new OrderError(`symbol ${rules.symbol} is not open for trading: ${rules.status}.`, "symbol");
  }

  const lot = findFilter(rules, order.orderType === "MARKET" ? "MARKET_LOT_SIZE" : "LOT_SIZE");
  checkRangeAndStep("quantity", "quantity", order.quantity, lot["minQty"]!, lot["maxQty"]!, lot["stepSize"]!);

  const limits = findFilter(rules, "PRICE_FILTER");
  for (const [name, field, value] of [
    ["price", "price", order.price],
    ["stop price", "stopPrice", order.stopPrice],
  ] as const) {
    if (value) checkRangeAndStep(name, field, value, limits["minPrice"]!, limits["maxPrice"]!, limits["tickSize"]!);
  }

  // A MARKET order has no price here, so only the exchange can check its value.
  if (order.price) {
    const least = decimal(findFilter(rules, "MIN_NOTIONAL")["notional"]!);
    const worth = multiply(order.quantity, order.price);
    if (compare(worth, least) < 0) {
      const step = decimal(findFilter(rules, "LOT_SIZE")["stepSize"]!);
      const enough = multiply(step, { digits: unitsToReach(least, multiply(order.price, step)), places: 0 });
      throw new OrderError(
        `quantity times price is ${format(worth)}, but ${rules.symbol} needs at least ${format(least)}.`,
        "quantity",
        "worth too little",
        [format(enough)],
      );
    }
  }
}

function checkRangeAndStep(name: string, field: Field, value: Decimal, least: string, most: string, stepText: string): void {
  if (compare(value, decimal(least)) < 0) {
    throw new OrderError(`${name} ${format(value)} is below the minimum of ${least}.`, field, "too small", [format(decimal(least))]);
  }
  if (compare(value, decimal(most)) > 0) {
    throw new OrderError(`${name} ${format(value)} is above the maximum of ${most}.`, field, "too large", [format(decimal(most))]);
  }

  const step = decimal(stepText);
  const rest = remainder(value, step);
  if (rest.digits !== 0n) {
    const below = subtract(value, rest);
    const nearest = [format(below), format(add(below, step))];
    throw new OrderError(
      `${name} ${format(value)} is not a multiple of ${format(step)}. The nearest are ${nearest[0]} and ${nearest[1]}.`,
      field,
      "between steps",
      nearest,
    );
  }
}

export type Payload = Record<string, string>;

/** The fields of the order as Binance names them. Stop orders go to the interface for conditional orders. */
export function toPayload(order: Order, clientOrderId: string): Payload {
  const payload: Payload = {
    symbol: order.symbol,
    side: order.side,
    type: order.orderType,
    quantity: format(order.quantity),
  };
  if (order.price && order.timeInForce) {
    payload["timeInForce"] = order.timeInForce;
    payload["price"] = format(order.price);
  }
  if (order.stopPrice) {
    payload["algoType"] = "CONDITIONAL";
    payload["triggerPrice"] = format(order.stopPrice);
    payload["clientAlgoId"] = clientOrderId;
  } else {
    payload["newClientOrderId"] = clientOrderId;
    payload["newOrderRespType"] = "RESULT";
  }
  return payload;
}

/** The same order for the command line of this project. */
export function toCommand(order: Order): string {
  const parts = [
    "python cli.py",
    `--symbol ${order.symbol}`,
    `--side ${order.side}`,
    `--order-type ${order.orderType}`,
    `--quantity ${format(order.quantity)}`,
  ];
  if (order.price) parts.push(`--price ${format(order.price)}`);
  if (order.stopPrice) parts.push(`--stop-price ${format(order.stopPrice)}`);
  if (order.timeInForce && order.timeInForce !== "GTC") parts.push(`--time-in-force ${order.timeInForce}`);
  return parts.join(" ");
}
