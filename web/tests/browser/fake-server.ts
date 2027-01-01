/** Stands in for the server of the page. Its order is a real one from the test exchange, tests/test_server.py compares the form. */
import type { Page } from "@playwright/test";
import position from "../../../tests/shared/position.json" with { type: "json" };

export class FakeServer {
  /** The last order of the tool, or null if the server can't read it. */
  last: typeof position.last | null = structuredClone(position.last);
  /** What it says about the market, for browsers that can't reach the exchange. Without it there is no answer. */
  market: { depth: { bids: [string, string][]; asks: [string, string][] }; trades: object[] } | null = null;

  static async on(page: Page): Promise<FakeServer> {
    const server = new FakeServer();
    await page.route("**/api/position", (route) => route.fulfill({ json: { last: server.last } }));
    await page.route("**/api/market?*", (route) => (server.market ? route.fulfill({ json: server.market }) : route.abort()));
    return server;
  }
}
