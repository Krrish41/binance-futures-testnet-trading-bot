import { type Page, test as base, expect } from "@playwright/test";
import { CLOCK, FakeExchange, KEY, SECRET, expectedSignature, signedText } from "./fake-exchange.ts";

/** Every test fails if the page reports a fault, or asks an address that is neither its own nor the test exchange. */
const test = base.extend<{ watched: void }>({
  watched: [
    async ({ page, baseURL }, use) => {
      const faults: string[] = [];
      page.on("pageerror", (error) => faults.push(String(error)));
      page.on("console", (message) => {
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) faults.push(message.text());
      });
      page.on("request", (request) => {
        const { origin, protocol } = new URL(request.url());
        const isOwn = origin === baseURL || protocol === "data:" || protocol === "blob:";
        if (!isOwn && origin !== "https://testnet.binancefuture.com") faults.push(`asked ${origin}`);
      });
      await use();
      expect(faults).toEqual([]);
    },
    { auto: true },
  ],
});

const verdict = (page: Page) => page.locator("#verdict");
const send = (page: Page) => page.getByRole("button", { name: "Send it to the practice exchange" });

/**
 * The page leaves out the coin where the processor would have to draw it. These tests want to see it all the same.
 * The computers of GitHub have no graphics card and are too slow for that, so there they are left out.
 */
async function withCoin(page: Page): Promise<void> {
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
/** After an order the page scrolls to the tray by itself. */
const standsStill = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let last = -1;
        const timer = setInterval(() => {
          if (scrollY === last) resolve(clearInterval(timer));
          last = scrollY;
        }, 250);
      }),
  );
const hasCoin = (page: Page) => expect(page.locator("html")).toHaveClass("has-scene", { timeout: 30_000 });

async function open(page: Page, options?: { reachable: boolean }): Promise<FakeExchange> {
  const exchange = await FakeExchange.on(page, options);
  await page.goto("/");
  await expect(verdict(page)).toContainText("Fits the rules");
  if (options?.reachable !== false) await expect.poll(() => exchange.isWatched).toBe(true);
  return exchange;
}

test("works without the test exchange, with recorded prices that say so", async ({ page }) => {
  await open(page, { reachable: false });
  await expect(page.locator("#market")).toContainText("recorded on");
  await send(page).click();
  await expect(page.locator("#tray-status")).toContainText("Bought 0.002 BTC");
});

test("live prices replace the recorded ones until the visitor writes a price", async ({ page }) => {
  const exchange = await open(page);
  exchange.price("61230.1", "61230.2");
  await expect(page.locator("#market")).toContainText("buy BTC at 61,230.2");
  await expect(page.locator("#market")).toContainText("live from the test exchange");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("61300");
  exchange.price("61250.1", "61250.2");
  await expect(page.locator("#market")).toContainText("buy BTC at 61,250.2");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("61300");
  exchange.price("61310.1", "61310.2");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("61400");
  await page.getByLabel("at", { exact: true }).fill("60000");
  exchange.price("70000.1", "70000.2");
  await expect(page.locator("#market")).toContainText("buy BTC at 70,000.2");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("60000");
});

test("an order that the visitor has changed stays as it is when the market moves", async ({ page }) => {
  const exchange = await open(page);
  exchange.price("61230.1", "61230.2");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("61300");
  await page.getByRole("button", { name: "Raise the quantity a little" }).click();
  await expect(page.locator("#moved")).toContainText("of 64 notches changed");
  const signature = await page.locator("#digits").innerText();
  exchange.price("61310.1", "61310.2");
  await expect(page.locator("#market")).toContainText("buy BTC at 61,310.2");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("61300");
  expect(await page.locator("#digits").innerText()).toBe(signature);
});

test("after a lost connection the price says from when it is", async ({ page }) => {
  const exchange = await open(page);
  exchange.price("61230.1", "61230.2");
  await expect(page.locator("#market")).toContainText("live from the test exchange");
  await exchange.hangUp();
  await expect(page.locator("#market")).toHaveText(/^At \d\d:\d\d you could buy BTC at 61,230\.2 and sell it at 61,230\.1 on the test exchange\.$/);
});

test("a quiet contract is called live only with a price of now", async ({ page }) => {
  const exchange = await open(page);
  exchange.mark("61230.1");
  await page.getByRole("button", { name: "Raise the quantity a little" }).click();
  await expect(page.locator("#market")).toContainText("recorded on");

  exchange.quotes["ETHUSDT"] = ["1603.15", "1603.21"];
  await page.getByRole("button", { name: "Contract" }).click();
  await page.getByRole("option", { name: "ETH ETHUSDT" }).click();
  await expect(page.locator("#market")).toHaveText("Right now you could buy ETH at 1,603.21 and sell it at 1,603.15, live from the test exchange.");
  await expect(page.getByLabel("at", { exact: true })).toHaveValue("1605");
});

for (const [name, message] of [
  ["price between two ticks", "is not a multiple of 0.1"],
  ["quantity with a digit too many", "is not a multiple of"],
  ["worth too little", "needs at least 50"],
] as const) {
  test(`a misprint is refused and not signed: ${name}`, async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name }).click();
    await expect(verdict(page)).toContainText(message);
    await expect(send(page)).toBeDisabled();
    await expect(page.locator("#digits")).not.toContainText(/[0-9a-f]/);

    await verdict(page).getByRole("button").first().click();
    await expect(verdict(page)).toContainText("Fits the rules");
    await expect(send(page)).toBeEnabled();
  });
}

test("the notches are the signature of the text that is shown", async ({ page }) => {
  await open(page);
  const shown = async () => (await page.locator("#digits li").allTextContents()).join("");
  const text = async () => (await page.locator("#signed-text").textContent())!;
  const first = await shown();
  expect(first).toBe(expectedSignature(await text(), "practice-secret"));

  await page.getByRole("button", { name: "Raise the quantity a little" }).click();
  await expect(page.locator("#moved")).toContainText("of 64 notches changed");
  expect(await shown()).not.toBe(first);
  expect(await shown()).toBe(expectedSignature(await text(), "practice-secret"));
});

test("a waiting order is filled when its price comes", async ({ page }) => {
  await withCoin(page);
  const exchange = await open(page);
  await hasCoin(page);
  exchange.price("61230.1", "61230.2");
  await page.getByLabel("at", { exact: true }).fill("61000");
  await expect(verdict(page)).toContainText("122.00 USDT");
  await send(page).click();
  await expect(page.locator("#slots")).toContainText("Buys 0.002 BTC at 61,000");
  exchange.price("60998.1", "60998.2");
  await expect(page.locator("#slots")).toContainText("Bought 0.002 BTC at 61,000");
});

test("market and stop orders go to the practice exchange too", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Kind of order" }).click();
  await page.getByRole("option", { name: /^market order/ }).click();
  await expect(page.getByLabel("at", { exact: true })).toBeHidden();
  await send(page).click();
  await expect(page.locator("#sent")).toContainText('"type": "MARKET"');
  await expect(page.locator("#received")).toContainText("FILLED");
  await standsStill(page);
  await page.getByRole("button", { name: "Kind of order" }).click();
  await page.getByRole("option", { name: /^stop order/ }).click();
  await expect(page.getByLabel("once the price is")).toBeVisible();
  await send(page).click();
  await expect(page.locator("#sent")).toContainText('"method": "algoOrder.place"');
  await expect(page.locator("#received")).toContainText("algoId");
});

test.describe("with a key of one's own", () => {
  async function enterKey(page: Page): Promise<void> {
    await page.getByLabel("API key of the test exchange").fill(KEY);
    await page.getByLabel("Secret", { exact: true }).fill(SECRET);
  }
  const answer = (page: Page) => page.locator("#key-answer");
  const sendReal = (page: Page) => page.getByRole("button", { name: "Send to the test exchange" });

  test("the order is signed with it, and neither key nor secret stays anywhere", async ({ page, context }) => {
    const exchange = await open(page);
    await enterKey(page);
    await sendReal(page).click();
    await expect(answer(page)).toContainText("accepted order 77");

    expect(exchange.asked.map(({ method }) => method)).toEqual(["time", "order.place"]);
    const params = exchange.asked[1]!.params!;
    expect(params).toMatchObject({ apiKey: KEY, symbol: "BTCUSDT", side: "BUY", type: "LIMIT", quantity: "0.002", timestamp: CLOCK });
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

    await page.getByRole("button", { name: "Forget the key" }).click();
    await expect(page.getByLabel("API key of the test exchange")).toHaveValue("");
    await expect(page.getByLabel("Secret", { exact: true })).toHaveValue("");
  });

  test("a refusal is shown with its reason", async ({ page }) => {
    const exchange = await open(page);
    exchange.order = { status: 401, error: { code: -2015, msg: "Invalid API-key, IP, or permissions for action" } };
    await enterKey(page);
    await sendReal(page).click();
    await expect(answer(page)).toContainText("Invalid API-key");
    await expect(answer(page)).toContainText("Is it a key of the test exchange");
  });

  for (const [what, reply] of [
    ["the connection ends", "hang up"],
    ["the exchange doesn't know itself", { status: 503, error: { code: -1007, msg: "Timeout waiting for response from backend server." } }],
  ] as const) {
    test(`an order is never sent twice: ${what}`, async ({ page }) => {
      const exchange = await open(page);
      exchange.order = reply;
      await enterKey(page);
      await sendReal(page).click();
      await expect(answer(page)).toContainText("It may exist");
      const sent = exchange.asked.filter(({ method }) => method === "order.place");
      const searched = exchange.asked.filter(({ method }) => method === "order.status");
      expect(sent).toHaveLength(1);
      expect(searched[0]!.params!["origClientOrderId"]).toBe(sent[0]!.params!["newClientOrderId"]);
      await expect(answer(page)).toContainText(String(sent[0]!.params!["newClientOrderId"]));
    });
  }

  test("an order that was found again counts as accepted", async ({ page }) => {
    const exchange = await open(page);
    exchange.order = "hang up";
    exchange.search = { status: 200, result: { orderId: 78, status: "NEW", avgPrice: "0.00" } };
    await enterKey(page);
    await sendReal(page).click();
    await expect(answer(page)).toContainText("accepted order 78");
  });

  test("without a key it says what is missing", async ({ page }) => {
    const exchange = await open(page);
    await sendReal(page).click();
    await expect(answer(page)).toContainText("Enter both the key and the secret");
    await expect(page.getByLabel("API key of the test exchange")).toBeFocused();
    expect(exchange.asked).toEqual([]);
  });
});

test("the lists work by keyboard and close with Esc and a click outside", async ({ page }) => {
  await open(page);
  const kind = page.getByRole("button", { name: "Kind of order" });
  const list = page.getByRole("listbox", { name: "Kind of order" });
  await kind.focus();
  await page.keyboard.press("Enter");
  await expect(list.getByRole("option", { name: /^limit order/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(kind).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(kind).toHaveText("market order");

  await kind.click();
  await expect(list).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(list).toBeHidden();
});

test("another contract is found by typing and brings its own rules", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Contract" }).click();
  await page.keyboard.type("eth");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Contract" })).toHaveText("ETH");
  await expect(verdict(page)).toContainText("Fits the rules of ETHUSDT");
});

test("numbers move with the arrow keys and the two buttons", async ({ page }) => {
  await open(page);
  const quantity = page.getByLabel("Quantity", { exact: true });
  await quantity.focus();
  await page.keyboard.press("ArrowUp");
  await expect(quantity).toHaveValue("0.0021");
  await page.getByRole("button", { name: "Raise the quantity", exact: true }).click();
  await expect(quantity).toHaveValue("0.0022");
  await page.getByRole("button", { name: "Lower the quantity", exact: true }).click();
  await expect(quantity).toHaveValue("0.002");
  await quantity.fill("abc");
  await expect(verdict(page)).toHaveAttribute("data-state", "wrong");
});

test("a click counts after the button was held and left", async ({ page }) => {
  await open(page);
  const quantity = page.getByLabel("Quantity", { exact: true });
  const raise = page.getByRole("button", { name: "Raise the quantity", exact: true });
  await raise.hover();
  await page.mouse.down();
  await expect(quantity).not.toHaveValue("0.002");
  await page.mouse.move(5, 5);
  await page.mouse.up();
  const before = await quantity.inputValue();
  await raise.focus();
  await page.keyboard.press("Enter");
  await expect(quantity).not.toHaveValue(before);
});

test("buttons that stand beside each other look alike", async ({ page }) => {
  await open(page);
  const pairs = await page.evaluate(() =>
    [...document.querySelectorAll(".send, .misprints, [data-steps]")].map((row) =>
      [...row.querySelectorAll("button")].map((button) => {
        const { borderRadius, fontWeight, fontSize } = getComputedStyle(button);
        return [button.offsetHeight, borderRadius, fontWeight, fontSize].join(" ");
      }),
    ),
  );
  expect(pairs.length).toBeGreaterThan(4);
  for (const looks of pairs) expect(new Set(looks).size).toBeLessThanOrEqual(1);
});
test("the coin turns to sell with a click and back when it is pulled", async ({ page }) => {
  await withCoin(page);
  await open(page);
  await hasCoin(page);
  const coin = page.locator("#coin-touch");
  await coin.click();
  await expect(page.locator("#side")).toHaveText("Sell");
  await expect(page.locator("#signed-text")).toContainText("side=SELL");

  const box = (await coin.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 12 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await expect(page.locator("#side")).toHaveText("Buy");
});

test("a click on the coin counts before it is drawn", async ({ page }) => {
  await page.route("**/assets/scene-*.js", () => {});
  await open(page);
  await page.getByRole("button", { name: "Flip the coin to sell" }).click();
  await expect(page.locator("#side")).toHaveText("Sell");
});

for (const width of [360, 390, 768, 1280, 1920]) {
  test(`fits a window of ${width} pixels, and everything can be tapped`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await page.getByRole("button", { name: "price between two ticks" }).click();
    await send(page).isDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const small = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("button, input, nav a, .name"))
        .filter((item) => item.offsetParent !== null)
        .map((item) => ({ name: item.id || item.textContent, height: Math.round(item.getBoundingClientRect().height) }))
        .filter(({ height }) => height < 44),
    );
    expect(small).toEqual([]);
  });
}

for (const [width, height] of [
  [1920, 935],
  [1440, 800],
] as const) {
  test(`the whole order stands on the first screen at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const exchange = await open(page);
    exchange.price("61230.1", "61230.2");
    await expect(page.locator("#market")).toContainText("live from the test exchange");
    const box = (await page.locator(".misprints").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  });
}

test("the tray names the order when its coin has landed", async ({ page }) => {
  await withCoin(page);
  await open(page);
  await hasCoin(page);
  const flight = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let sent = 0;
        new MutationObserver(() => (sent ||= performance.now())).observe(document.querySelector("#tray-status")!, { childList: true });
        new MutationObserver(() => {
          if (document.querySelector("#slots")!.textContent!.trim()) resolve(performance.now() - sent);
        }).observe(document.querySelector("#slots")!, { childList: true, subtree: true });
      }),
  );
  await send(page).click();
  expect(await flight).toBeGreaterThan(1000);
  await expect(page.locator("#slots")).toContainText("Bought 0.002 BTC");
});

test("with reduced motion the order lands at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await send(page).click();
  await expect(page.locator("#tray-status")).toContainText("Bought");
  await expect(page.locator("#tray")).toBeInViewport();
});

test("without WebGL a picture stands in for the coin, and orders still work", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : Reflect.apply(real, this, [kind, ...rest]);
    } as typeof real;
  });
  await open(page);
  await expect(page.locator(".still")).toBeVisible();
  await page.getByRole("button", { name: "Flip the coin to sell" }).click();
  await expect(page.locator("#side")).toHaveText("Sell");
  await send(page).click();
  await expect(page.locator("#tray-status")).toContainText("Sold 0.002 BTC");
});

test("a processor that says it is a graphics card gets the still picture", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      if (kind !== "webgl2") return Reflect.apply(real, this, [kind, ...rest]);
      return { RENDERER: 0x1f01, getParameter: () => "llvmpipe (LLVM 21.1, 256 bits)" };
    } as typeof real;
  });
  await open(page);
  await expect(page.locator(".still")).toBeVisible();
});

test("a device that is too slow for the coin gets the still picture, and the order still arrives", async ({ page }) => {
  await withCoin(page);
  await page.addInitScript(() => {
    const real = requestAnimationFrame;
    window.requestAnimationFrame = (draw) => real(() => setTimeout(() => draw(performance.now()), 300));
  });
  await open(page);
  await hasCoin(page);
  await send(page).click();
  await expect(page.locator("html")).toHaveClass("no-scene", { timeout: 20_000 });
  await expect(page.locator(".still")).toBeVisible();
  await expect(page.locator("#slots")).toContainText("Bought 0.002 BTC");
});

test("an unknown address leads back to the page", async ({ page }) => {
  await page.goto("/404.html");
  await page.getByRole("link", { name: "Strike a practice order" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Strike a practice order");
});
