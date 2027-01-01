/**
 * The real test exchange of Binance. Signed requests go over its WebSocket interface, because its REST addresses
 * don't answer the question a browser asks before it sends a key. No other address is accepted, see also the
 * Content-Security-Policy in vercel.json.
 */
import type { Payload, SymbolRules } from "../order/check.ts";
import { type Key, type Request, signedRequest } from "../order/sign.ts";
import type { Answer } from "./practice.ts";

export const REST = "https://testnet.binancefuture.com";
export const SOCKET = "wss://testnet.binancefuture.com/ws-fapi/v1";
export const STREAMS = "wss://fstream.binancefuture.com";
const PATIENCE_MS = 15_000;

/** The order may have arrived although no answer came back. It must not be sent again blindly. */
export class OutcomeUnknown extends Error {}
export class NoConnection extends Error {}

export interface TestnetSymbol extends SymbolRules {
  baseAsset: string;
  quoteAsset: string;
}

export async function fetchSymbols(signal: AbortSignal): Promise<TestnetSymbol[]> {
  const response = await fetch(`${REST}/fapi/v1/exchangeInfo`, { signal });
  if (!response.ok) throw new NoConnection(`The test exchange answered with HTTP ${response.status}.`);
  const body: { symbols: TestnetSymbol[] } = await response.json();
  return body.symbols;
}

/** The best prices of now. The stream only tells them when they change, and a quiet contract can take minutes. */
export async function fetchQuote(symbol: string, signal: AbortSignal): Promise<{ bid: string; ask: string }> {
  const response = await fetch(`${REST}/fapi/v1/ticker/bookTicker?symbol=${encodeURIComponent(symbol)}`, { signal });
  if (!response.ok) throw new NoConnection(`The test exchange answered with HTTP ${response.status}.`);
  const body: { bidPrice: string; askPrice: string } = await response.json();
  return { bid: body.bidPrice, ask: body.askPrice };
}

/** Sends requests one after the other over one connection that is closed again at the end. */
class Connection {
  readonly #socket: WebSocket;
  readonly #waiting = new Map<string, { resolve: (answer: Answer) => void; reject: (error: Error) => void }>();

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.onmessage = (event) => {
      const answer: Answer = JSON.parse(event.data);
      this.#waiting.get(answer.id)?.resolve(answer);
      this.#waiting.delete(answer.id);
    };
    socket.onclose = () => {
      for (const { reject } of this.#waiting.values()) reject(new NoConnection("The connection ended before the answer."));
      this.#waiting.clear();
    };
  }

  static open(): Promise<Connection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(SOCKET);
      const tooLong = setTimeout(() => socket.close(), PATIENCE_MS);
      const fail = () => reject(new NoConnection("The test exchange can't be reached from here."));
      socket.onopen = () => {
        clearTimeout(tooLong);
        resolve(new Connection(socket));
      };
      socket.onerror = fail;
      socket.onclose = fail;
    });
  }

  ask(request: { id: string; method: string; params?: object }): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const tooLong = setTimeout(() => {
        this.#waiting.delete(request.id);
        reject(new NoConnection("The test exchange didn't answer in time."));
      }, PATIENCE_MS);
      this.#waiting.set(request.id, {
        resolve: (answer) => (clearTimeout(tooLong), resolve(answer)),
        reject: (error) => (clearTimeout(tooLong), reject(error)),
      });
      this.#socket.send(JSON.stringify(request));
    });
  }

  /** The clock of the exchange, so that a wrong clock on the visitor's device does no harm. */
  async time(): Promise<number> {
    const answer = await this.ask({ id: crypto.randomUUID(), method: "time" });
    const time = answer.result?.["serverTime"];
    if (typeof time !== "number") throw new NoConnection("The test exchange sent no time.");
    return time;
  }

  close(): void {
    this.#socket.close();
  }
}

export interface Exchange {
  request: Request;
  answer: Answer;
}

export async function placeOnTestnet(fields: Payload, key: Key): Promise<Exchange> {
  const conditional = "clientAlgoId" in fields;
  const connection = await Connection.open();
  try {
    const request = await signedRequest(conditional ? "algoOrder.place" : "order.place", fields, key, await connection.time());
    const answer = await connection.ask(request).catch(() => null);
    // With these numbers the exchange says that it doesn't know itself what became of the order.
    const isUnsure = !answer || answer.status === 408 || answer.status >= 500;
    return { request, answer: isUnsure ? await lookUp(fields, conditional, key) : answer };
  } finally {
    connection.close();
  }
}

/** No clear answer came. The order is searched by its own ID and never sent a second time. */
async function lookUp(fields: Payload, conditional: boolean, key: Key): Promise<Answer> {
  const id = (fields["newClientOrderId"] ?? fields["clientAlgoId"])!;
  const search: Payload = conditional
    ? { clientAlgoId: id }
    : { symbol: fields["symbol"]!, origClientOrderId: id };
  try {
    const connection = await Connection.open();
    try {
      const method = conditional ? "algoOrder.status" : "order.status";
      const answer = await connection.ask(await signedRequest(method, search, key, await connection.time()));
      if (answer.result) return answer;
    } finally {
      connection.close();
    }
  } catch {
    // Falls through to the same message: nobody knows.
  }
  throw new OutcomeUnknown(
    `No clear answer came back, and the order could not be found. It may exist. Look for ${id} on the test exchange before you send it again.`,
  );
}
