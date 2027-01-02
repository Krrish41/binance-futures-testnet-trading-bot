import { type Page, expect } from "@playwright/test";
import { bookAround } from "./fake-exchange.ts";
import { open, test, withScene } from "./open.ts";

const buy = (page: Page) => page.getByRole("button", { name: /^Buy / });
const sell = (page: Page) => page.getByRole("button", { name: /^Sell / });
const close = (page: Page) => page.getByRole("button", { name: "Close it" });
const receipt = (page: Page) => page.locator("#receipt");
const word = (page: Page) => page.locator("#word");
const tool = (page: Page) => page.locator("#second");
const note = (page: Page) => page.locator("#evidence-note");
const step = (page: Page, name: string) => page.getByRole("tab", { name });
const live = (page: Page) => expect(page.locator("#price-note")).toContainText("live");
const noMarket = "There is no live order book at the moment, so nothing can be matched. Please try it again shortly.";

test("one press takes the best live offer, and closing it tells what it cost", async ({ page }) => {
  const { exchange } = await open(page);
  await live(page);
  await buy(page).click();
  await expect(receipt(page)).toContainText("Bought 0.002 BTC at 61,230.2");
  await expect(receipt(page)).toContainText("Matched with the best live offer");
  await expect(close(page)).toBeFocused();
  await expect(page.locator("#gain")).toHaveText("0.000");
  await expect(page.locator("#gain")).toHaveAttribute("data-way", "");

  exchange.price(61330.2, 61330.3);
  await expect(page.locator("#gain")).toHaveText("+0.200");
  await expect(page.locator("#gain")).toHaveAttribute("data-way", "up");
  exchange.price(61130.2, 61130.3);
  await expect(page.locator("#gain")).toHaveText("\u22120.200");

  await close(page).click();
  await expect(word(page)).toHaveText("Closed at 61,130.2. That cost you 0.200 USDT of play money, before fees.");
  await expect(buy(page)).toBeFocused();

  await sell(page).click();
  await expect(receipt(page)).toContainText("Sold 0.002 BTC at 61,130.2");
  await expect(word(page)).toBeHidden();
  exchange.price(61030.2, 61030.3);
  await expect(page.locator("#gain")).toHaveText("+0.200");
  await close(page).click();
  await expect(word(page)).toContainText("Closed at 61,030.3. That brought you 0.200 USDT of play money");
  expect(exchange.asked).toEqual([]);
});

test("the result of a closed order goes away by itself", async ({ page }) => {
  await page.clock.install();
  await open(page);
  await live(page);
  await buy(page).click();
  await close(page).click();
  await expect(word(page)).toContainText("Closed at");
  await page.clock.fastForward("00:11");
  await expect(word(page)).toBeHidden();
});

for (const address of ["/", "/your-key.html"]) {
  test(`${address} has its buttons before the script arrives`, async ({ page, browser, baseURL }) => {
    const early = await browser.newPage({ javaScriptEnabled: false, baseURL: baseURL! });
    await early.goto(address);
    await open(page, { address });
    await live(page);
    for (const part of [".choice", ".press"]) {
      const words = await early.locator(part).allInnerTexts();
      expect(words.join()).toContain("BTC");
      expect(words).toEqual(await page.locator(part).allInnerTexts());
    }
    await early.close();
  });

  test(`${address} ends with its picture, without a bar below it`, async ({ page }) => {
    await open(page, { address });
    await live(page);
    const rest = () =>
      page.evaluate(() => document.documentElement.scrollHeight - Math.round(document.querySelector("main")!.getBoundingClientRect().bottom + scrollY));
    expect(await rest()).toBe(0);
    await expect(page.locator("main section").last().locator(".last")).toContainText("not made, checked or supported by Binance");
  });
}

test("an order that is larger than the best offer takes the next one as well", async ({ page }) => {
  const { exchange } = await open(page);
  await live(page);
  exchange.amount = "0.001";
  exchange.price(61330.2, 61330.3);
  await expect(page.locator("#price-now")).toHaveText("61,330.3");
  await buy(page).click();
  await expect(receipt(page)).toContainText("Bought 0.002 BTC at 61,330.9");
  await expect(receipt(page)).toContainText("Matched with the best 2 live offers");
});

test("without a live market nothing is matched, and an open position stays open", async ({ page }) => {
  const { exchange } = await open(page);
  await live(page);
  await buy(page).click();
  await expect(receipt(page)).toBeVisible();
  await exchange.hangUp(page);
  await expect(page.locator("#price-note")).toHaveText("USDT, connecting again");
  await close(page).click();
  await expect(word(page)).toHaveText(noMarket);
  await expect(receipt(page)).toContainText("Bought 0.002 BTC at 61,230.2");
});

test("an open position is still there after the page was loaded again", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "ETH" }).click();
  await expect(page.locator("#price-note")).toHaveText("USDT for one ETH, live");
  await sell(page).click();
  await expect(receipt(page)).toContainText("Sold 0.05 ETH at 1,603.15");
  await page.reload();
  await expect(receipt(page)).toContainText("Sold 0.05 ETH at 1,603.15");
  await expect(page.locator("#price-note")).toHaveText("USDT for one ETH, live");
  await close(page).click();
  await expect(word(page)).toContainText("Closed at 1,603.21");
});

test("the real order of the tool stands there with its time and what it is worth now", async ({ page }) => {
  await open(page);
  await expect(tool(page)).toContainText("Sold 0.002 BTC at 49,436.7");
  await expect(tool(page)).toContainText("1 January 2027, 09:21 UTC");
  await expect(page.locator("#tool-number")).toHaveText("\u221223.587");
  await expect(page.locator("#tool-note")).toHaveText("USDT of play money if it were closed now, before fees");
  await step(page, "Position").click();
  await expect(note(page)).toHaveText("\u221223.587 USDT now");
  // The page has the order book of one market at a time. For another one it can only say what the order cost.
  await page.getByRole("radio", { name: "ETH" }).click();
  await expect(page.locator("#tool-number")).toHaveText("49,436.7");
  await expect(page.locator("#tool-note")).toHaveText("USDT for one BTC, the price it got");
});

test("the order of the next day replaces the old one while the page is open", async ({ page }) => {
  await page.clock.install();
  const { server } = await open(page);
  await expect(tool(page)).toContainText("Sold 0.002 BTC at 49,436.7");
  const { order } = server.last!;
  server.last = { ...server.last!, order: { ...order, side: "BUY", orderId: order.orderId + 1, price: "61230.200000", time: order.time + 86_400_000 } };
  await page.clock.fastForward("05:01");
  await expect(tool(page)).toContainText("Bought 0.002 BTC at 61,230.2");
  await expect(tool(page)).toContainText("2 January 2027, 09:21 UTC");
});

test("the five steps show what was really sent", async ({ page }) => {
  await open(page);
  const steps = page.getByRole("tablist", { name: "Steps of the order" });
  const data = page.locator("#evidence-data");
  await expect(page.locator("#clock")).toHaveText("264");

  await steps.getByRole("tab", { name: "Check" }).click();
  await expect(data).toContainText('"quantity": "0.002"');
  await page.keyboard.press("ArrowRight");
  await expect(steps.getByRole("tab", { name: "Clock" })).toBeFocused();
  await expect(data).toContainText('"serverTime": 1798795269688');
  await expect(note(page)).toHaveText("09:21:09.688 UTC");
  await page.keyboard.press("ArrowRight");
  await expect(data).toContainText(/&timestamp=1798795269688\s+&signature=[0-9a-f]{12}\u2026/);
  await page.keyboard.press("ArrowRight");
  await expect(data).toContainText('"avgPrice": "49436.700000"');
  await page.keyboard.press("End");
  await expect(page.locator("#evidence-text")).toContainText("It stays open until the next day");
  await page.keyboard.press("ArrowRight");
  await expect(steps.getByRole("tab", { name: "Check" })).toHaveAttribute("aria-selected", "true");
});

test("without the server the steps show a real order of an earlier day", async ({ page }) => {
  await open(page, { hasOrder: false });
  await live(page);
  await expect(tool(page)).toContainText(/\d+ \w+ \d{4}, \d\d:\d\d UTC/);
  await expect(page.locator("#tool-note")).toContainText("the price it got");
  await expect(page.locator("#clock")).toHaveText(/^\d+$/);
  await step(page, "Position").click();
  await expect(note(page)).toHaveText("Closed");
});

test("another market brings its own price, amount and command", async ({ page }) => {
  await open(page);
  await live(page);
  await page.getByRole("radio", { name: "BTC" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "SOL" })).toBeFocused();
  await expect(page.locator("#price-note")).toHaveText("USDT for one SOL, live");
  await expect(page.locator("#price-now")).toHaveText(/^74\.1[56]$/);
  await expect(page.locator("#command")).toContainText("--symbol SOLUSDT --side BUY");
  await page.getByRole("button", { name: "Sell 1 SOL" }).click();
  await expect(receipt(page)).toContainText("Sold 1 SOL at 74.15");
  await expect(page.locator("#command")).toContainText("--symbol SOLUSDT --side SELL");
});

test("a browser that can't reach the exchange gets the market from the server", async ({ page }) => {
  const { server } = await open(page, { reachable: false });
  await expect(page.locator("#price-note")).toHaveText(/^USDT(, connecting again| on \d+ \w+ \d{4})$/);
  await buy(page).click();
  await expect(word(page)).toHaveText(noMarket);
  await expect(receipt(page)).toBeHidden();
  server.market = { depth: bookAround(59000.1, 59000.3) };
  await expect(page.locator("#price-now")).toHaveText("59,000.2", { timeout: 20_000 });
  await live(page);
  await buy(page).click();
  await expect(receipt(page)).toContainText("Bought 0.002 BTC at 59,000.3");
  server.market.depth = bookAround(59100.1, 59100.3);
  await expect(page.locator("#price-now")).toHaveText("59,100.2");
  await expect(page.locator("#gain")).toHaveText("+0.200");
});

test("without any connection the recorded price stands there with its date", async ({ page }) => {
  await open(page, { reachable: false });
  await expect(page.locator("#price-now")).toHaveText(/^\d\d,\d{3}\.\d$/);
  await expect(page.locator("#price-note")).not.toContainText("live");
});

test("the command can be copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await expect(page.locator("#output-date")).toHaveText(/^Real output, \d+ \w+ \d{4}$/);
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe("python cli.py --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.002 --dry-run");
  await expect(page.locator("#output")).toContainText("was not sent");
});

for (const [width, height] of [[360, 640], [390, 844], [820, 1180], [844, 390], [1280, 800], [1920, 935]] as const) {
  test(`fits a window of ${width} x ${height}, and everything can be tapped`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await live(page);
    await expect(page.locator("#tool-filled")).not.toBeEmpty();
    const check = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("button, input, nav a, .name, .button"))
          .filter((item) => item.offsetParent !== null)
          .map((item) => ({ name: item.id || item.textContent, height: Math.round(item.getBoundingClientRect().height) }))
          .filter(({ height }) => height < 44),
      );
      expect(small).toEqual([]);
      const tight = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".button, .press button, .close")]
          .filter((item) => item.offsetParent !== null)
          .map((item) => {
            const text = document.createRange();
            text.selectNodeContents(item);
            return { name: item.textContent, side: (item.getBoundingClientRect().width - text.getBoundingClientRect().width) / 2 };
          })
          .filter(({ side }) => side < 10),
      );
      expect(tight).toEqual([]);
      const overlaps = await page.evaluate(() => {
        const boxes = (selector: string) =>
          [...document.querySelectorAll<HTMLElement>(selector)]
            .filter((item) => item.offsetParent !== null)
            .map((item) => ({ name: item.id || item.textContent, box: item.getBoundingClientRect() }));
        const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const pairs = (items: ReturnType<typeof boxes>, others = items) =>
          items.flatMap((one) => others.filter((other) => one !== other && hit(one.box, other.box)).map((other) => [one.name, other.name]));
        return [...pairs(boxes("#stations button")), ...pairs(boxes("h1, .lead, .figure, .press, .receipt, #markets"))];
      });
      expect(overlaps).toEqual([]);
    };
    const wanted = page.locator("#press");
    const box = (await wanted.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await check();
    await buy(page).click();
    await expect(receipt(page)).toBeVisible();
    const button = (await close(page).boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(height);
    await check();
  });
}

for (const [width, height] of [[360, 640], [390, 844], [820, 1180], [1000, 700], [1360, 850], [1366, 768], [1920, 935], [2560, 1300]] as const) {
  test(`at ${width} x ${height} the coin hangs free along the whole page`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await live(page);
    /** What comes closer than eight pixels to the coin, or lies on the relief while that still has its two words. */
    const touched = () =>
      page.evaluate(() => {
        const place = document.getElementById("coin")!.getBoundingClientRect();
        const [x, y, radius] = [(place.left + place.right) / 2, (place.top + place.bottom) / 2, (Math.min(place.width, place.height) * 0.9) / 2];
        const ground = document.getElementById("ground")!.getBoundingClientRect();
        const isGround = ground.height > 0;
        const hasWords = isGround && Number(getComputedStyle(document.querySelector("#ground span")!).opacity) > 0;
        const words = [...document.querySelectorAll<HTMLElement>("h1, h2, p, pre, nav a, .name, button, .button, .evidence, .shell")]
          .filter((item) => item.offsetParent !== null && !item.matches(".skip"))
          .map((item) => ({ name: item.id || item.textContent.trim().slice(0, 30), box: item.getBoundingClientRect() }));
        const near = words.filter(({ box }) => {
          const away = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
          const isOnGround = hasWords && box.bottom > ground.top && box.top < ground.bottom;
          return box.width > 0 && (away < radius + 8 || isOnGround);
        });
        return [...near.map(({ name }) => name), ...(isGround && y + radius > ground.top ? ["the relief"] : [])];
      });
    const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    for (let top = 0; top <= end; top += 60) {
      await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), top);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      expect(await touched(), `${top} pixels down`).toEqual([]);
      const ground = (await page.locator("#ground").boundingBox()) ?? { y: height, height: 0 };
      expect(ground.y + ground.height, `the relief ${top} pixels down`).toBeCloseTo(height, 1);
    }
    // At the end of the page the last words stand above the relief.
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    const [last, relief] = [(await page.locator(".last").boundingBox())!, await page.locator("#ground").boundingBox()];
    expect(last.y + last.height).toBeLessThanOrEqual(relief?.y ?? height);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await buy(page).click();
    await expect.poll(touched).toEqual([]);
    const title = (await page.locator("h1").boundingBox())!;
    await close(page).click();
    await expect(word(page)).toContainText("Closed at");
    await expect.poll(touched).toEqual([]);
    expect(await page.locator("h1").boundingBox()).toEqual(title);
  });
}

test("buttons that stand beside each other look alike", async ({ page }) => {
  await open(page);
  await live(page);
  const pairs = await page.evaluate(() =>
    [...document.querySelectorAll(".press, .pair, .choice")].map((row) =>
      [...row.querySelectorAll<HTMLElement>("button, .button")].map((button) => {
        const { height, width, borderRadius, fontWeight, fontSize } = getComputedStyle(button);
        return [height, Math.round(parseFloat(width)), borderRadius, fontWeight, fontSize].join(" ");
      }),
    ),
  );
  expect(pairs).toHaveLength(4);
  for (const looks of pairs) expect(new Set(looks).size).toBe(1);
});

test("with reduced motion an order works the same", async ({ page }) => {
  await withScene(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await expect(page.locator("#scene")).toHaveAttribute("data-state", "live", { timeout: 30_000 });
  await live(page);
  await buy(page).click();
  await expect(receipt(page)).toContainText("Bought 0.002 BTC");
  await close(page).click();
  await expect(word(page)).toContainText("Closed at");
});

test("the coin hangs still until somebody scrolls, pulls at it or sends an order", async ({ page }) => {
  await withScene(page);
  await open(page);
  await expect(page.locator("#scene")).toHaveAttribute("data-state", "live", { timeout: 30_000 });
  await live(page);
  const coin = page.locator("#coin");
  const picture = () => coin.screenshot();
  await page.waitForTimeout(1500);
  const first = await picture();
  await page.waitForTimeout(1000);
  expect((await picture()).equals(first)).toBe(true);

  const { x, y, width, height } = (await coin.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 60, y + height / 2, { steps: 6 });
  await page.waitForTimeout(300);
  expect((await picture()).equals(first)).toBe(false);
  await page.mouse.up();
  await expect.poll(async () => (await picture()).equals(first), { timeout: 20_000 }).toBe(true);

  await page.evaluate(() => scrollTo({ top: document.getElementById("second")!.offsetTop, behavior: "instant" }));
  await page.waitForTimeout(3000);
  expect((await picture()).equals(first)).toBe(false);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await expect.poll(async () => (await picture()).equals(first), { timeout: 20_000 }).toBe(true);

  await buy(page).click();
  await page.waitForTimeout(3000);
  expect((await picture()).equals(first)).toBe(false);
  await close(page).click();
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await picture()).equals(first), { timeout: 20_000 }).toBe(true);
});

test("without a graphics card the still picture stays, and orders work", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : Reflect.apply(real, this, [kind, ...rest]);
    } as typeof real;
  });
  await open(page);
  await live(page);
  await expect(page.locator("#scene")).not.toHaveAttribute("data-state");
  for (const still of ["#coin img", "#ground img"]) {
    await expect(page.locator(still)).toBeVisible();
    expect(await page.locator(still).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  }
  await buy(page).click();
  await expect(receipt(page)).toContainText("Bought 0.002 BTC");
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
  await live(page);
  await expect(page.locator("#scene")).not.toHaveAttribute("data-state");
});

test("the links of the page lead to its parts and to the page for an own key", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "The real order of today" }).click();
  await expect(page.locator("#second")).toBeInViewport();
  await expect(page.locator("#second")).toBeFocused();
  await page.getByRole("link", { name: "In the terminal" }).click();
  await expect(page.locator("#terminal")).toBeInViewport();
  await expect(page.locator("#terminal")).toBeFocused();
  await page.getByRole("main").getByRole("link", { name: "Use your own key" }).last().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Use your own key");
});

test("an unknown address leads back to the first page", async ({ page }) => {
  await open(page, { address: "/404.html" });
  await page.getByRole("link", { name: "Strike a trial order" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Strike a trial order at the live price");
});
