/**
 * An exchange inside the page. It takes the same signed requests as the test exchange and answers in the same form,
 * but the orders exist only here. Unlike a real exchange it fills every size at the best price.
 */
import { OrderError, type Payload, type Side, type SymbolRules, checkRules, findFilter, readOrder } from "../order/check.ts";
import { type Decimal, compare, decimal, format, multiply } from "../order/decimal.ts";
import { type Key, type Request, sign, textToSign } from "../order/sign.ts";

export interface Answer {
  id: string;
  status: number;
  result?: Record<string, unknown>;
  error?: { code: number; msg: string };
}

export interface Book {
  bid: string;
  ask: string;
  mark: string;
}

export interface PlacedOrder {
  clientOrderId: string;
  orderId: number;
  symbol: string;
  side: Side;
  type: string;
  quantity: string;
  price: string | null;
  stopPrice: string | null;
  status: "NEW" | "FILLED" | "EXPIRED";
  averagePrice: string | null;
}

class Rejection extends Error {
  readonly status: number;
  readonly code: number;

  constructor(code: number, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// Codes and texts from the list of errors in the Binance documentation.
const CODE_BY_FAULT = { "between steps": -1111, "too small": -4004, "too large": -4005, "worth too little": -4164, input: -1102 };

export class PracticeExchange {
  readonly orders: PlacedOrder[] = [];
  onFill: (order: PlacedOrder) => void = () => {};

  readonly #key: Key;
  readonly #rules: (symbol: string) => SymbolRules | undefined;
  readonly #book: (symbol: string) => Book | undefined;
  readonly #now: () => number;
  #nextId = 1;

  constructor(options: {
    key: Key;
    rules: (symbol: string) => SymbolRules | undefined;
    book: (symbol: string) => Book | undefined;
    now?: () => number;
  }) {
    this.#key = options.key;
    this.#rules = options.rules;
    this.#book = options.book;
    this.#now = options.now ?? Date.now;
  }

  async send(request: Request): Promise<Answer> {
    try {
      return { id: request.id, status: 200, result: await this.#handle(request) };
    } catch (error) {
      if (error instanceof Rejection) {
        return { id: request.id, status: error.status, error: { code: error.code, msg: error.message } };
      }
      if (error instanceof OrderError) {
        return { id: request.id, status: 400, error: { code: CODE_BY_FAULT[error.fault], msg: error.message } };
      }
      throw error;
    }
  }

  async #handle({ method, params }: Request): Promise<Record<string, unknown>> {
    if (params["apiKey"] !== this.#key.apiKey) {
      throw new Rejection(-2015, "Invalid API-key, IP, or permissions for action", 401);
    }
    const age = this.#now() - Number(params["timestamp"]);
    if (age < -1000 || age > Number(params["recvWindow"])) {
      throw new Rejection(-1021, "Timestamp for this request is outside of the recvWindow.");
    }
    // The exchange knows the secret as well and signs the text again. One changed digit gives another signature.
    if ((await sign(textToSign(params), this.#key.secret)) !== params["signature"]) {
      throw new Rejection(-1022, "Signature for this request is not valid.");
    }
    if (method !== "order.place" && method !== "algoOrder.place") throw new Rejection(-2013, "Order does not exist.");
    return this.#place(params as Payload, method === "algoOrder.place");
  }

  #place(fields: Payload, conditional: boolean): Record<string, unknown> {
    if (fields["type"] === "STOP" && !conditional) {
      throw new Rejection(-4120, "Order type not supported for this endpoint. Please use the Algo Order API endpoints instead.");
    }
    const rules = this.#rules(fields["symbol"]!);
    const book = this.#book(fields["symbol"]!);
    if (!rules || !book) throw new Rejection(-1121, "Invalid symbol.");

    const order = readOrder({
      symbol: fields["symbol"]!,
      side: fields["side"]!,
      orderType: fields["type"]!,
      quantity: fields["quantity"]!,
      price: fields["price"] ?? null,
      stopPrice: fields["triggerPrice"] ?? null,
      timeInForce: fields["timeInForce"] ?? null,
    });
    checkRules(order, rules);

    const buys = order.side === "BUY";
    const offer = decimal(buys ? book.ask : book.bid);
    if (!order.price) {
      const least = decimal(findFilter(rules, "MIN_NOTIONAL")["notional"]!);
      if (compare(multiply(order.quantity, offer), least) < 0) {
        throw new Rejection(-4164, `Order's notional must be no smaller than ${format(least)} (unless you choose reduce only)`);
      }
    }

    const placed: PlacedOrder = {
      clientOrderId: fields["newClientOrderId"] ?? fields["clientAlgoId"]!,
      orderId: this.#nextId,
      symbol: order.symbol,
      side: order.side,
      type: order.orderType,
      quantity: format(order.quantity),
      price: order.price && format(order.price),
      stopPrice: order.stopPrice && format(order.stopPrice),
      status: "NEW",
      averagePrice: null,
    };

    if (order.stopPrice) {
      const last = decimal(book.mark);
      if (reached(order.side, last, order.stopPrice)) throw new Rejection(-2021, "Order would immediately trigger.");
    } else if (!order.price) {
      fill(placed, offer);
    } else {
      this.#checkDistance(order.price, buys, book, rules);
      const fillsNow = crosses(order.side, offer, order.price);
      if (fillsNow && order.timeInForce === "GTX") {
        throw new Rejection(-5022, "Due to the order could not be executed as maker, the Post Only order will be rejected.");
      }
      if (!fillsNow && order.timeInForce === "FOK") {
        throw new Rejection(-5021, "Due to the order could not be filled immediately, the FOK order has been rejected.");
      }
      if (fillsNow) fill(placed, offer);
      else if (order.timeInForce === "IOC") placed.status = "EXPIRED";
    }

    this.#nextId += 1;
    this.orders.push(placed);
    return describe(placed);
  }

  /** A limit price may lie only a few percent away from the mark price, and only in the worse direction. */
  #checkDistance(price: Decimal, buys: boolean, book: Book, rules: SymbolRules): void {
    const limits = rules.filters.find((item) => item.filterType === "PERCENT_PRICE");
    if (!limits) return;
    const bound = multiply(decimal(book.mark), decimal((buys ? limits["multiplierUp"] : limits["multiplierDown"])!));
    if (buys && compare(price, bound) > 0) throw new Rejection(-4016, `Limit price can't be higher than ${format(bound)}.`);
    if (!buys && compare(price, bound) < 0) throw new Rejection(-4024, `Limit price can't be lower than ${format(bound)}.`);
  }

  /** New prices: waiting orders are filled when the price reaches them, stop orders wake up. */
  update(symbol: string): void {
    const book = this.#book(symbol);
    if (!book) return;
    for (const order of this.orders) {
      if (order.symbol !== symbol || order.status !== "NEW") continue;
      if (order.stopPrice) {
        if (!reached(order.side, decimal(book.mark), decimal(order.stopPrice))) continue;
        order.stopPrice = null;
      }
      const offer = decimal(order.side === "BUY" ? book.ask : book.bid);
      if (order.price && crosses(order.side, offer, decimal(order.price))) {
        // A waiting order gets its own price, not a better one.
        fill(order, decimal(order.price));
        this.onFill(order);
      }
    }
  }
}

function crosses(side: Side, offer: Decimal, price: Decimal): boolean {
  return side === "BUY" ? compare(offer, price) <= 0 : compare(offer, price) >= 0;
}

function reached(side: Side, last: Decimal, stopPrice: Decimal): boolean {
  return side === "BUY" ? compare(last, stopPrice) >= 0 : compare(last, stopPrice) <= 0;
}

function fill(order: PlacedOrder, price: Decimal): void {
  order.status = "FILLED";
  order.averagePrice = format(price);
}

function describe(order: PlacedOrder): Record<string, unknown> {
  if (order.type === "STOP") {
    return { algoId: order.orderId, clientAlgoId: order.clientOrderId, algoStatus: order.status, symbol: order.symbol };
  }
  return {
    orderId: order.orderId,
    clientOrderId: order.clientOrderId,
    symbol: order.symbol,
    status: order.status,
    executedQty: order.status === "FILLED" ? order.quantity : "0",
    avgPrice: order.averagePrice ?? "0.00",
  };
}


