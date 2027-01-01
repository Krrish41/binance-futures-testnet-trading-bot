import type { Payload } from "./check.ts";

export interface Key {
  apiKey: string;
  secret: string;
}

export type Params = Record<string, string | number>;

export interface Request {
  id: string;
  method: "order.place" | "algoOrder.place" | "order.status" | "algoOrder.status";
  params: Params;
}

const encoder = new TextEncoder();

/** HMAC-SHA256 as 64 hexadecimal digits. The browser calculates it, the secret is not part of the result. */
export async function sign(text: string, secret: string): Promise<string> {
  const usage = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), usage, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
  return Array.from(mac, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The WebSocket interface wants the fields in alphabetical order, joined as name=value. */
export function textToSign(params: Params): string {
  return Object.keys(params)
    .filter((name) => name !== "signature")
    .sort()
    .map((name) => `${name}=${params[name]}`)
    .join("&");
}

export async function signedRequest(
  method: Request["method"],
  fields: Payload,
  key: Key,
  timestamp: number,
  id: string = crypto.randomUUID(),
): Promise<Request> {
  const params: Params = { ...fields, apiKey: key.apiKey, recvWindow: 5000, timestamp };
  return { id, method, params: { ...params, signature: await sign(textToSign(params), key.secret) } };
}

/** An ID of our own to find the order by. Binance allows 36 characters. */
export function newClientOrderId(): string {
  return `web-${crypto.randomUUID().replaceAll("-", "")}`;
}
