/** The order on the desk: what is written in the sentence, what the checks say, and its signature. */
import { Market } from "./exchange/market.ts";
import { type Answer, PracticeExchange } from "./exchange/practice.ts";
import {
  type Order,
  OrderError,
  type OrderType,
  type Payload,
  type Side,
  type SymbolRules,
  type TimeInForce,
  checkRules,
  findFilter,
  readOrder,
  toPayload,
} from "./order/check.ts";
import { type Decimal, add, compare, decimal, format, multiply, remainder, subtract, toNumber } from "./order/decimal.ts";
import { type Key, type Params, type Request, newClientOrderId, signedRequest } from "./order/sign.ts";

/** Everybody may know this key. It opens nothing but the exchange inside this page. */
export const PRACTICE_KEY: Key = { apiKey: "practice-key", secret: "practice-secret" };

export interface Draft {
  symbol: string;
  side: Side;
  orderType: OrderType;
  quantity: string;
  price: string;
  stopPrice: string;
  timeInForce: TimeInForce;
}

export type Misprint = "askew" | "clipped" | "small";

export interface Verdict {
  order: Order | null;
  error: OrderError | null;
  misprint: Misprint | null;
  /** In USDT, at the limit price or at the best price of now. */
  worth: number | null;
  least: number;
  request: Request | null;
}

export class Desk {
  readonly market = new Market();
  readonly practice = new PracticeExchange({
    key: PRACTICE_KEY,
    rules: (symbol) => this.market.rules(symbol),
    book: (symbol) => this.market.book(symbol),
  });
  draft: Draft = {
    symbol: "BTCUSDT",
    side: "BUY",
    orderType: "LIMIT",
    quantity: "0.002",
    price: "",
    stopPrice: "",
    timeInForce: "GTC",
  };
  verdict!: Verdict;
  onVerdict: (verdict: Verdict) => void = () => {};
  /** Whether the visitor has changed anything yet. */
  touched = false;

  // Both stay the same while the order is edited. So every notch that moves was moved by the visitor.
  #clientOrderId = newClientOrderId();
  #timestamp = Date.now();
  #round = 0;
  #pricesTouched = false;
  #followsMarket = true;

  constructor() {
    this.#suggestPrices();
  }

  get rules(): SymbolRules & { baseAsset: string } {
    return this.market.rules(this.draft.symbol)!;
  }

  change(part: Partial<Draft>): void {
    this.touched = true;
    if (part.price !== undefined || part.stopPrice !== undefined) this.#pricesTouched = true;
    if (this.#pricesTouched || this.market.pricesFrom === "live") this.#followsMarket = false;
    const newSymbol = part.symbol !== undefined && part.symbol !== this.draft.symbol;
    const newKind = part.orderType !== undefined && part.orderType !== this.draft.orderType;
    Object.assign(this.draft, part);
    if (newSymbol) {
      this.market.choose(this.draft.symbol);
      this.#pricesTouched = false;
      this.#followsMarket = true;
      this.#suggestPrices();
      this.#suggestQuantity();
    } else if (newKind || (part.side && !this.#pricesTouched)) {
      this.#suggestPrices();
    }
    void this.check();
  }

  /**
   * The suggested price moves on when the market has passed it, until the visitor changes something. From then on
   * it changes only once more, from the recorded price to the live one.
   */
  followMarket(): void {
    if (!this.#followsMarket) return;
    if (this.touched) this.#followsMarket = false;
    const before = this.draft.price;
    const book = this.market.book(this.draft.symbol);
    const offer = book && decimal(this.draft.side === "BUY" ? book.ask : book.bid);
    const distance = offer ? compare(decimal(before), offer) : 0;
    const isFilled = this.draft.side === "BUY" ? distance >= 0 : distance <= 0;
    const isNear = offer !== undefined && Math.abs(toNumber(decimal(before)) / toNumber(offer) - 1) < 0.005;
    if (isFilled && isNear) return;
    this.#suggestPrices();
    if (this.draft.price !== before) void this.check();
  }

  /** A limit a little on the safe side, so that the first order is filled at once. */
  #suggestPrices(): void {
    const { side, symbol, orderType } = this.draft;
    const book = this.market.book(symbol);
    const tick = decimal(findFilter(this.rules, "PRICE_FILTER")["tickSize"]!);
    const now = decimal(book ? (side === "BUY" ? book.ask : book.bid) : "1");
    const handy = roundStep(now, tick, 0.001);
    const sign = side === "BUY" ? 1 : -1;
    const shifted = (steps: number) => {
      const below = subtract(now, remainder(now, handy));
      const first = sign > 0 ? add(below, handy) : below;
      const more = multiply(handy, { digits: BigInt(steps), places: 0 });
      return format(sign > 0 ? add(first, more) : subtract(first, more));
    };
    this.draft.stopPrice = shifted(1);
    this.draft.price = shifted(orderType === "STOP" ? 2 : 1);
  }

  /** Comfortably above the least value of an order: one and a half times to about four times of it. */
  #suggestQuantity(): void {
    const step = decimal(findFilter(this.rules, "LOT_SIZE")["stepSize"]!);
    const price = toNumber(decimal(this.draft.price));
    const least = Number(findFilter(this.rules, "MIN_NOTIONAL")["notional"]);
    const wanted = (least * 1.5) / price;
    let quantity = step;
    for (const factor of [1, 2, 5]) {
      for (let tens = 1; tens <= 1e9; tens *= 10) {
        const next = multiply(step, { digits: BigInt(factor * tens), places: 0 });
        if (toNumber(next) >= wanted && (toNumber(quantity) < wanted || toNumber(next) < toNumber(quantity))) quantity = next;
      }
    }
    this.draft.quantity = format(quantity);
  }

  misprint(kind: Misprint): void {
    const filters = (type: string, name: string) => decimal(findFilter(this.rules, type)[name]!);
    const half = (step: Decimal): Decimal => ({ digits: step.digits * 5n, places: step.places + 1 });
    if (this.draft.orderType === "MARKET") this.change({ orderType: "LIMIT" });
    this.#suggestPrices();
    this.#suggestQuantity();
    const { price, quantity } = this.draft;
    const tick = filters("PRICE_FILTER", "tickSize");
    const step = filters("LOT_SIZE", "stepSize");
    if (kind === "askew") this.change({ price: format(add(decimal(price), half(tick))) });
    if (kind === "clipped") this.change({ quantity: format(add(decimal(quantity), half(step))) });
    if (kind === "small") {
      const share = { digits: 2n, places: 1 };
      const tiny = multiply(decimal(quantity), share);
      const rest = remainder(tiny, step);
      const whole = subtract(tiny, rest);
      this.change({ quantity: format(whole.digits > 0n ? whole : step) });
    }
  }

  fields(order: Order): Payload {
    return toPayload(order, this.#clientOrderId);
  }

  async check(): Promise<void> {
    this.#round += 1;
    const round = this.#round;
    const { draft } = this;
    const least = Number(findFilter(this.rules, "MIN_NOTIONAL")["notional"]);
    const verdict: Verdict = { order: null, error: null, misprint: null, worth: null, least, request: null };
    const needsPrice = draft.orderType !== "MARKET";
    try {
      const order = readOrder({
        symbol: draft.symbol,
        side: draft.side,
        orderType: draft.orderType,
        quantity: draft.quantity,
        price: needsPrice ? draft.price : null,
        stopPrice: draft.orderType === "STOP" ? draft.stopPrice : null,
        timeInForce: needsPrice ? draft.timeInForce : null,
      });
      verdict.worth = this.#worth(order);
      checkRules(order, this.rules);
      verdict.order = order;
      verdict.request = await this.#sign(order);
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
      verdict.error = error;
      if (error.fault === "between steps") verdict.misprint = error.field === "quantity" ? "clipped" : "askew";
      else if (error.fault !== "too large") verdict.misprint = "small";
    }
    // A later keystroke may have been signed faster.
    if (round !== this.#round) return;
    this.verdict = verdict;
    this.onVerdict(verdict);
  }

  #worth(order: Order): number | null {
    const book = this.market.book(order.symbol);
    const price = order.price ?? (book ? decimal(order.side === "BUY" ? book.ask : book.bid) : null);
    return price ? toNumber(multiply(order.quantity, price)) : null;
  }

  #sign(order: Order): Promise<Request> {
    const method = order.orderType === "STOP" ? "algoOrder.place" : "order.place";
    return signedRequest(method, this.fields(order), PRACTICE_KEY, this.#timestamp, "1");
  }

  /** Signs once more with the time of now, sends the order and puts a new one on the desk. */
  async sendToPractice(order: Order): Promise<{ request: Request; answer: Answer }> {
    this.#timestamp = Date.now();
    const request = await this.#sign(order);
    const answer = await this.practice.send(request);
    if (answer.result) this.startNew();
    return { request, answer };
  }

  startNew(): void {
    this.#clientOrderId = newClientOrderId();
    this.#timestamp = Date.now();
  }
}

/** 1, 2 or 5 times a power of ten of the smallest step, at most the given share of the value. */
function roundStep(value: Decimal, smallest: Decimal, share: number): Decimal {
  let step = smallest;
  for (let tens = 1n; tens < 10n ** 12n; tens *= 10n) {
    for (const factor of [1n, 2n, 5n]) {
      const next = { digits: smallest.digits * factor * tens, places: smallest.places };
      if (toNumber(next) > toNumber(value) * share) return step;
      step = next;
    }
  }
  return step;
}

export function withoutSecrets(params: Params): Params {
  const { apiKey, ...rest } = params;
  const shown = String(apiKey);
  return { apiKey: shown.length > 16 ? `${shown.slice(0, 4)}…${shown.slice(-4)}` : shown, ...rest };
}
