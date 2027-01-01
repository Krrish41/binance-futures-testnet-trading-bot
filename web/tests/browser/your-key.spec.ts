import { type Page, expect } from "@playwright/test";
import { CLOCK, KEY, SECRET, expectedSignature, signedText } from "./fake-exchange.ts";
import { open, test } from "./open.ts";

const address = "/your-key.html";
const word = (page: Page) => page.locator("#word");
const buy = (page: Page) => page.getByRole("button", { name: /^Buy / });

async function enterKey(page: Page): Promise<void> {
  await page.getByLabel("API key").fill(KEY);
  await page.getByLabel("Secret").fill(SECRET);
}

test("the order is signed in the browser, and neither key nor secret stays anywhere", async ({ page, context }) => {
  const { exchange } = await open(page, { address });
  exchange.order = { status: 200, result: { orderId: 77, status: "FILLED", avgPrice: "61230.20", executedQty: "0.002" } };
  await enterKey(page);
  await buy(page).click();
  await expect(word(page)).toHaveText("Bought 0.002 BTC at 61,230.2, order 77. Sell the same amount to close the position.");

  expect(exchange.asked.map(({ method }) => method)).toEqual(["time", "order.place"]);
  const params = exchange.asked[1]!.params!;
  expect(params).toMatchObject({ apiKey: KEY, symbol: "BTCUSDT", side: "BUY", type: "MARKET", quantity: "0.002", timestamp: CLOCK });
  expect(params["signature"]).toBe(expectedSignature(signedText(params), SECRET));
  expect(JSON.stringify(exchange.asked)).not.toContain(SECRET);

  const kept = await page.evaluate(async () => ({
    text: document.documentElement.innerText + location.href,
    stored: localStorage.length + sessionStorage.length + (await indexedDB.databases()).length,
  }));
  expect(kept.text).not.toContain(KEY);
  expect(kept.text).not.toContain(SECRET);
  expect(kept.stored).toBe(0);
  expect(await context.cookies()).toEqual([]);
  await page.reload();
  await expect(page.getByLabel("API key")).toHaveValue("");
  await expect(page.getByLabel("Secret")).toHaveValue("");
});

/** The real test exchange answers like this: the order is filled, and no word about the price. */
test("a price that is missing in the answer is read from the order itself", async ({ page }) => {
  const { exchange } = await open(page, { address });
  exchange.order = { status: 200, result: { orderId: 77, status: "FILLED", executedQty: "0.0020" } };
  exchange.search = { status: 200, result: { orderId: 77, status: "FILLED", avgPrice: "61230.200000", executedQty: "0.0020" } };
  await enterKey(page);
  await buy(page).click();
  await expect(word(page)).toContainText("Bought 0.002 BTC at 61,230.2, order 77.");
  expect(exchange.asked.map(({ method }) => method)).toEqual(["time", "order.place", "time", "order.status"]);

  exchange.search = { status: 400, error: { code: -2013, msg: "Order does not exist." } };
  await page.getByRole("button", { name: "Sell BTC" }).click();
  await expect(word(page)).toContainText("Sold 0.002 BTC at a price that the exchange didn't name, order 77.");
});

test("limit and stop orders carry their prices", async ({ page }) => {
  const { exchange } = await open(page, { address });
  await expect(page.locator("#price-note")).toContainText("live");
  await enterKey(page);
  await page.getByRole("radio", { name: "Limit" }).click();
  const limit = page.getByLabel("Limit price in USDT");
  await expect(limit).toHaveValue("61230.1");
  await expect(page.getByLabel("Starts at the price")).toBeHidden();
  await limit.fill("60000");
  await buy(page).click();
  await expect(word(page)).toHaveText("Accepted as order 77. It waits on the test exchange until the price reaches 60,000.0.");
  expect(exchange.asked.at(-1)!.params).toMatchObject({ type: "LIMIT", price: "60000", timeInForce: "GTC" });

  exchange.order = { status: 200, result: { algoId: 78 } };
  await page.getByRole("radio", { name: "Stop" }).click();
  await page.getByLabel("Starts at the price").fill("62000");
  await page.getByRole("button", { name: "Sell BTC" }).click();
  await expect(word(page)).toContainText("Accepted as order 78. It waits on the test exchange until the price reaches 62,000.0.");
  expect(exchange.asked.at(-1)).toMatchObject({ method: "algoOrder.place", params: { side: "SELL", triggerPrice: "62000", price: "60000" } });
});

test("an amount that somebody has typed stays when the market arrives", async ({ page }) => {
  const { exchange } = await open(page, { address });
  await page.getByLabel("Amount").fill("0.005");
  await expect(page.locator("#price-note")).toContainText("live");
  exchange.price(61300.1, 61300.3);
  await expect(page.locator("#price-now")).toHaveText("61,300.2");
  await expect(page.getByLabel("Amount")).toHaveValue("0.005");
});

test("an order that breaks a rule is not sent", async ({ page }) => {
  const { exchange } = await open(page, { address });
  await enterKey(page);
  await page.getByLabel("Amount").fill("0.00001");
  await buy(page).click();
  await expect(word(page)).toContainText(/0\.00001|smallest|multiple/);
  await page.getByLabel("Amount").fill("much");
  await buy(page).click();
  await expect(word(page)).toContainText("much");
  expect(exchange.asked).toEqual([]);
});

test("a refusal is shown with its reason", async ({ page }) => {
  const { exchange } = await open(page, { address });
  await enterKey(page);
  exchange.order = { status: 401, error: { code: -2015, msg: "Invalid API-key, IP, or permissions for action" } };
  await buy(page).click();
  await expect(word(page)).toHaveText("The test exchange doesn't accept this key or its secret.");
  exchange.order = { status: 400, error: { code: -2019, msg: "Margin is insufficient." } };
  await buy(page).click();
  await expect(word(page)).toHaveText("The test exchange refused the order: Margin is insufficient.");
});

for (const [what, reply] of [
  ["the connection ends", "hang up"],
  ["the exchange doesn't know itself", { status: 503, error: { code: -1007, msg: "Timeout waiting for response from backend server." } }],
] as const) {
  test(`an order is never sent twice: ${what}`, async ({ page }) => {
    const { exchange } = await open(page, { address });
    exchange.order = reply;
    await enterKey(page);
    await buy(page).click();
    await expect(word(page)).toContainText("It may exist");
    const sent = exchange.asked.filter(({ method }) => method === "order.place");
    const searched = exchange.asked.filter(({ method }) => method === "order.status");
    expect(sent).toHaveLength(1);
    expect(searched[0]!.params!["origClientOrderId"]).toBe(sent[0]!.params!["newClientOrderId"]);
    await expect(word(page)).toContainText(String(sent[0]!.params!["newClientOrderId"]));
  });
}

test("an order that was found again counts as accepted", async ({ page }) => {
  const { exchange } = await open(page, { address });
  exchange.order = "hang up";
  exchange.search = { status: 200, result: { orderId: 78, status: "FILLED", avgPrice: "61230.20", executedQty: "0.002" } };
  await enterKey(page);
  await buy(page).click();
  await expect(word(page)).toContainText("order 78");
});

test("without a key it says what is missing", async ({ page }) => {
  const { exchange } = await open(page, { address });
  await buy(page).click();
  await expect(word(page)).toHaveText("Enter the key and its secret first.");
  await expect(page.getByLabel("API key")).toBeFocused();
  expect(exchange.asked).toEqual([]);
});

test("without a connection the order is not sent, and the page says so", async ({ page }) => {
  await open(page, { address, reachable: false });
  await enterKey(page);
  await buy(page).click();
  await expect(word(page)).toContainText("The test exchange doesn't answer, so the order can't be checked.");
  await expect(buy(page)).toBeEnabled();
});

for (const [width, height] of [[360, 640], [390, 844], [820, 1180], [1440, 800], [1920, 935]] as const) {
  test(`fits a window of ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, { address });
    await page.getByRole("radio", { name: "Stop" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width > 1000) {
      const box = (await page.locator("#act").boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(height);
    }
  });
}
