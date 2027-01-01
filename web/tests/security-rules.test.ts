import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { REST, SOCKET, STREAMS } from "../src/exchange/testnet.ts";

test("the page may connect to the test exchange and to nothing else", () => {
  const vercel = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf-8"));
  const headers: { key: string; value: string }[] = vercel.headers[0].headers;
  const policy = headers.find(({ key }) => key === "Content-Security-Policy")!.value;
  const allowed = policy.match(/connect-src ([^;]+)/)![1]!.split(" ");
  assert.deepEqual(new Set(allowed), new Set([REST, SOCKET, STREAMS].map((address) => new URL(address).origin)));
  for (const address of allowed) assert.match(address, /^(https|wss):\/\/(testnet|fstream)\.binancefuture\.com$/);
});
