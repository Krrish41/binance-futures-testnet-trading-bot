import { type Page, test as base, expect } from "@playwright/test";
import { FakeExchange } from "./fake-exchange.ts";
import { FakeServer } from "./fake-server.ts";

/** Every test fails if the page reports a fault, asks a foreign address, or sends anything that is more than a question. */
export const test = base.extend<{ watched: void }>({
  watched: [
    async ({ page, baseURL }, use) => {
      const faults: string[] = [];
      page.on("pageerror", (error) => faults.push(String(error)));
      page.on("console", (message) => {
        const isLostConnection = /^(Failed to load resource|WebSocket connection to)/.test(message.text());
        if (message.type() === "error" && !isLostConnection) faults.push(message.text());
      });
      page.on("request", (request) => {
        const { origin, protocol } = new URL(request.url());
        const isOwn = origin === baseURL || protocol === "data:" || protocol === "blob:";
        if (!isOwn && origin !== "https://testnet.binancefuture.com") faults.push(`asked ${origin}`);
        if (request.method() !== "GET") faults.push(`sent something to ${request.url()}`);
      });
      await use();
      expect(faults).toEqual([]);
    },
    { auto: true },
  ],
});

export async function open(page: Page, { address = "/", reachable = true, hasOrder = true } = {}) {
  const exchange = await FakeExchange.on(page, { reachable });
  const server = await FakeServer.on(page);
  if (!hasOrder) server.last = null;
  await page.goto(address);
  return { exchange, server };
}

/**
 * The page leaves out the scene where the processor would have to draw it. These tests want to see it all the same.
 * The computers of GitHub have no graphics card and are too slow for that, so there they are left out.
 */
export async function withScene(page: Page): Promise<void> {
  test.skip(!!process.env["CI"], "needs a graphics card or a fast processor");
  await page.addInitScript(() => {
    const ask = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name: number) {
      const unmaskedRenderer = 0x9246;
      return name === unmaskedRenderer ? "A graphics card" : Reflect.apply(ask, this, [name]);
    };
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, wishes?: object) {
      return Reflect.apply(real, this, [kind, { ...wishes, failIfMajorPerformanceCaveat: false }]);
    } as typeof real;
  });
}
