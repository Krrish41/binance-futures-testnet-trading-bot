import type { CoinLook, CoinScene } from "./coin/scene.ts";
import { Desk, type Misprint, type Verdict, withoutSecrets } from "./desk.ts";
import type { Answer, PlacedOrder } from "./exchange/practice.ts";
import { NoConnection, OutcomeUnknown, placeOnTestnet } from "./exchange/testnet.ts";
import { type Order, type OrderType, type Side, type TimeInForce, toCommand } from "./order/check.ts";
import { decimal, format } from "./order/decimal.ts";
import { type Request, textToSign } from "./order/sign.ts";
import { type NumberField, numberField } from "./ui/number-field.ts";
import { type Choice, picker } from "./ui/picker.ts";

const SLOTS = 12;
const find = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const element = <K extends keyof HTMLElementTagNameMap>(name: K, text = ""): HTMLElementTagNameMap[K] => {
  const made = document.createElement(name);
  made.textContent = text;
  return made;
};
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const withCommas = (text: string) => text.replace(/\B(?=(\d{3})+(?!\d))/g, ",").replace(/(\.\d*),.*/, "$1");
const pretty = (text: string) => {
  const [whole, fraction] = text.split(".");
  return withCommas(whole!) + (fraction === undefined ? "" : `.${fraction}`);
};

const desk = new Desk();
let scene: CoinScene | null = null;

/* ------------------------------------------------------------- the sentence */

const KINDS: (Choice & { value: OrderType })[] = [
  { value: "LIMIT", label: "limit order", hint: "At your price or a better one. Waits if nobody offers it." },
  { value: "MARKET", label: "market order", hint: "At once, at the best price there is." },
  { value: "STOP", label: "stop order", hint: "Waits until the stop price is reached, then becomes a limit order." },
];
const PATIENCE: (Choice & { value: TimeInForce })[] = [
  { value: "GTC", label: "until it is filled", hint: "GTC: stays open until it is filled or cancelled." },
  { value: "IOC", label: "for this moment", hint: "IOC: takes what is there now, the rest expires." },
  { value: "FOK", label: "all at once or never", hint: "FOK: completely at once, otherwise it is refused." },
  { value: "GTX", label: "only if it can wait", hint: "GTX: refused if it would be filled at once." },
];

const rule = (type: string, name: string) => () => desk.rules.filters.find((item) => item.filterType === type)?.[name] ?? "1";
const stepsOf = (name: string) => document.querySelector<HTMLElement>(`[data-steps="${name}"]`)!;
const fields: Record<"quantity" | "price" | "stopPrice", NumberField> = {
  quantity: numberField(find("quantity"), stepsOf("quantity"), {
    name: "quantity",
    share: 0.1,
    smallest: rule("LOT_SIZE", "stepSize"),
    changed: (quantity) => desk.change({ quantity }),
  }),
  price: numberField(find("price"), stepsOf("price"), {
    name: "price",
    share: 0.001,
    smallest: rule("PRICE_FILTER", "tickSize"),
    changed: (price) => desk.change({ price }),
  }),
  stopPrice: numberField(find("stop-price"), stepsOf("stop-price"), {
    name: "stop price",
    share: 0.001,
    smallest: rule("PRICE_FILTER", "tickSize"),
    changed: (stopPrice) => desk.change({ stopPrice }),
  }),
};

picker(find("symbol"), {
  name: "Contract",
  search: "Find a contract, for example SOL",
  choices: () => desk.market.choices().map(({ symbol, baseAsset }) => ({ value: symbol, label: baseAsset, hint: symbol })),
  current: () => desk.draft.symbol,
  choose: (symbol) => desk.change({ symbol }),
});
picker(find("order-type"), {
  name: "Kind of order",
  choices: () => KINDS,
  current: () => desk.draft.orderType,
  choose: (orderType) => desk.change({ orderType: orderType as OrderType }),
});
picker(find("time-in-force"), {
  name: "How long the order stays open",
  choices: () => PATIENCE,
  current: () => desk.draft.timeInForce,
  choose: (timeInForce) => desk.change({ timeInForce: timeInForce as TimeInForce }),
});

/** The same limit stands in styles.css and scene.ts. */
const isOneColumn = () => matchMedia("(max-width: 60rem)").matches;

const turnTo = (side: Side) => side !== desk.draft.side && desk.change({ side });
find("side").addEventListener("click", () => turnTo(desk.draft.side === "BUY" ? "SELL" : "BUY"));
for (const button of document.querySelectorAll<HTMLElement>("[data-misprint]")) {
  button.addEventListener("click", () => {
    desk.misprint(button.dataset["misprint"] as Misprint);
    if (isOneColumn()) find("coin-place").scrollIntoView({ block: "start" });
  });
}

function showSentence(): void {
  const { draft } = desk;
  find("side").textContent = draft.side === "BUY" ? "Buy" : "Sell";
  find("coin-touch").textContent = draft.side === "BUY" ? "Flip the coin to sell" : "Flip the coin to buy";
  find("symbol").textContent = desk.rules.baseAsset;
  find("order-type").textContent = KINDS.find((kind) => kind.value === draft.orderType)!.label;
  find("time-in-force").textContent = PATIENCE.find((item) => item.value === draft.timeInForce)!.label;
  find("price-line").hidden = draft.orderType === "MARKET";
  find("time-in-force").hidden = draft.orderType === "MARKET";
  find("stop-line").hidden = draft.orderType !== "STOP";
  fields.quantity.show(draft.quantity);
  fields.price.show(draft.price);
  fields.stopPrice.show(draft.stopPrice);
}

/* -------------------------------------------------------------- the verdict */

const usd = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function showVerdict(verdict: Verdict): void {
  const box = find("verdict");
  const wrongField = verdict.error?.field;
  for (const name of ["quantity", "price", "stopPrice"] as const) fields[name].mark(wrongField === name);
  const strikes = [find<HTMLButtonElement>("send-again"), document.querySelector<HTMLButtonElement>("#order-form .strike")!];
  for (const button of strikes) button.disabled = verdict.error !== null;
  find<HTMLButtonElement>("send-real").disabled = verdict.error !== null;
  box.dataset["state"] = verdict.error ? "wrong" : "right";

  if (verdict.error) {
    const fixes = element("div");
    fixes.className = "fixes";
    for (const value of verdict.error.nearest) {
      const button = element("button", `Use ${value}`);
      button.type = "button";
      button.className = "link";
      button.addEventListener("click", () => desk.change({ [verdict.error!.field]: value }));
      fixes.append(button);
    }
    box.replaceChildren(element("p", verdict.error.message), fixes);
    return;
  }
  const { symbol } = desk.draft;
  const worth = verdict.worth === null ? "" : `, worth about ${usd(verdict.worth)} USDT`;
  box.replaceChildren(element("p", `Fits the rules of ${symbol}${worth}. The minimum is ${verdict.least} USDT.`));
}

/* ------------------------------------------------------- signature and edge */

let shownSignature: string | null = null;
let shownParams = new Map<string, string>();
const digits = Array.from({ length: 64 }, () => element("li", "0"));
find("digits").append(...digits);

function showSignature(verdict: Verdict): void {
  const params = verdict.request?.params;
  const signature = params ? String(params["signature"]) : null;
  const text = find("signed-text");
  if (!params || !signature) {
    for (const digit of digits) {
      digit.textContent = "\u2013";
      digit.className = "";
    }
    text.replaceChildren(`Nothing is signed: ${verdict.error?.message ?? ""}`);
    find("moved").textContent = "No signature, so the edge is smooth.";
    shownSignature = null;
    return;
  }

  const now = new Map(
    textToSign(params)
      .split("&")
      .map((part) => part.split("=") as [string, string]),
  );
  const parts: (string | Node)[] = [];
  for (const [name, value] of now) {
    const changed = desk.touched && shownParams.has(name) && shownParams.get(name) !== value;
    parts.push(parts.length ? "&" : "", `${name}=`, element(changed ? "mark" : "b", value), document.createElement("wbr"));
  }
  text.replaceChildren(...parts);
  shownParams = now;

  if (shownSignature === signature) return;
  let moved = 0;
  digits.forEach((digit, index) => {
    const isNew = desk.touched && signature[index] !== (shownSignature?.[index] ?? signature[index]);
    digit.textContent = signature[index]!;
    digit.className = isNew ? "moved" : "";
    if (isNew) moved += 1;
  });
  if (moved > 0) {
    find("moved").textContent = `${moved} of 64 notches changed.`;
    setTimeout(() => digits.forEach((digit) => (digit.className = "")), 600);
  }
  shownSignature = signature;
}

find("one-step").addEventListener("click", () => {
  const input = find<HTMLInputElement>("quantity");
  const steps = stepsOf("quantity").lastElementChild as HTMLButtonElement;
  if (desk.verdict.error) desk.change({ [desk.verdict.error.field]: desk.verdict.error.nearest[0] ?? input.value });
  else steps.click();
});

/* ------------------------------------------------------------------ the coin */

function lookOf({ misprint, request, worth, least }: Verdict): CoinLook {
  const { draft, rules } = desk;
  const short = (text: string, most: number) => (text.trim() || "?").slice(0, most);
  const price =
    draft.orderType === "MARKET" ? "AT MARKET" : `${draft.orderType === "STOP" ? "STOP" : "AT"} ${short(draft.orderType === "STOP" ? draft.stopPrice : draft.price, 12)}`;
  const face = (verb: string) => ({ verb, quantity: short(draft.quantity, 12), unit: rules.baseAsset, price });
  const ratio = worth && worth > 0 ? worth / least : 1;
  return {
    buy: face("BUY"),
    sell: face("SELL"),
    side: draft.side,
    misprint,
    size: Math.min(1, Math.max(0.84, 0.88 + 0.03 * Math.log2(ratio))),
    signature: request ? String(request.params["signature"]) : null,
  };
}

desk.onVerdict = (verdict) => {
  showSentence();
  showVerdict(verdict);
  showSignature(verdict);
  if (verdict.order) find("command").textContent = toCommand(verdict.order);
  scene?.show(lookOf(verdict));
};

/** Works before the scene is ready and without it, too. Then a click only turns the order around. */
function holdCoin(): void {
  const touch = find("coin-touch");
  let from = 0;
  let last = { x: 0, time: 0 };
  let pulled = false;
  touch.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    from = event.clientX;
    last = { x: from, time: event.timeStamp };
    pulled = false;
    touch.setPointerCapture(event.pointerId);
  });
  touch.addEventListener("pointermove", (event) => {
    if (!scene || !touch.hasPointerCapture(event.pointerId)) return;
    if (!pulled && Math.abs(event.clientX - from) > 6) {
      pulled = true;
      scene.startDrag();
    }
    if (pulled) scene.drag(event.clientX - last.x, (event.timeStamp - last.time) / 1000);
    last = { x: event.clientX, time: event.timeStamp };
  });
  for (const name of ["pointerup", "pointercancel"]) touch.addEventListener(name, () => pulled && scene?.endDrag());
  touch.addEventListener("click", () => {
    if (!pulled) {
      if (scene) scene.throwUp();
      else turnTo(desk.draft.side === "BUY" ? "SELL" : "BUY");
    }
    pulled = false;
  });
}

async function startScene(): Promise<void> {
  try {
    const { CoinScene } = await import("./coin/scene.ts");
    await Promise.race([document.fonts.load("900 40px Besley"), new Promise((resolve) => setTimeout(resolve, 1500))]);
    const made = new CoinScene(
      find("scene") as unknown as HTMLCanvasElement,
      {
        hero: find("coin-place"),
        edgeSection: find("edge"),
        band: find("band"),
        traySection: find("tray"),
        slots: Array.from(document.querySelectorAll<HTMLElement>(".slot")),
        keySection: find("key"),
        rest: find("coin-rest"),
        lastSection: find("terminal"),
        end: find("coin-end"),
      },
      calm,
    );
    made.onTurned = turnTo;
    made.onHopeless = showStill;
    await made.prepare(() => lookOf(desk.verdict));
    scene = made;
    made.show(lookOf(desk.verdict), true);
    document.documentElement.classList.add("has-scene");
    void document.fonts.load("900 40px Besley").then(() => made.restrike());
  } catch (error) {
    console.info("The coin is a still picture here.", error);
    showStill();
  }
}

function showStill(): void {
  scene = null;
  document.documentElement.classList.remove("has-scene");
  document.documentElement.classList.add("no-scene");
  document.querySelector<HTMLImageElement>(".still")!.hidden = false;
}

/* ------------------------------------------------------------------ the tray */

const slots = Array.from({ length: SLOTS }, () => {
  const item = element("li");
  const well = element("span");
  well.className = "slot";
  const caption = element("p");
  item.append(well, caption);
  return { item, well, caption, order: null as PlacedOrder | null };
});
find("slots").append(...slots.map(({ item }) => item));
let dropped = 0;

const baseOf = (order: PlacedOrder) => desk.market.rules(order.symbol)?.baseAsset ?? order.symbol;
function captionOf(order: PlacedOrder): string {
  const what = `${order.quantity} ${baseOf(order)}`;
  const buys = order.side === "BUY";
  if (order.status === "FILLED") return `${buys ? "Bought" : "Sold"} ${what} at ${pretty(order.averagePrice!)}`;
  if (order.status === "EXPIRED") return `${what} expired, nobody offered ${pretty(order.price!)}`;
  const goal = order.stopPrice ?? order.price!;
  if (order.stopPrice) return `${buys ? "Buys" : "Sells"} ${what} once the price is ${pretty(goal)}`;
  return `${buys ? "Buys" : "Sells"} ${what} at ${pretty(goal)}`;
}

const asText = (request: Request) => JSON.stringify({ ...request, params: withoutSecrets(request.params) }, null, 2);

async function send(order: Order): Promise<void> {
  const { request, answer } = await desk.sendToPractice(order);
  find("talk").hidden = false;
  find("sent").textContent = asText(request);
  find("received").textContent = JSON.stringify(answer, null, 2);
  if (!answer.result) {
    const text = `The practice exchange refuses it: ${answer.error!.msg} (${answer.error!.code})`;
    find("tray-status").textContent = text;
    find("verdict").dataset["state"] = "wrong";
    find("verdict").replaceChildren(element("p", text));
    return;
  }

  const placed = desk.practice.orders.at(-1)!;
  const place = dropped % SLOTS;
  dropped += 1;
  const slot = slots[place]!;
  slot.order = placed;
  slot.caption.textContent = "";
  slot.well.dataset["side"] = placed.side;
  find("tray-status").textContent = `${captionOf(placed)}.`;
  const landed = scene?.drop(place, placed.status === "NEW", String(request.params["signature"]));
  find(isOneColumn() ? "tray-status" : "tray").scrollIntoView({ block: "start" });
  await landed;
  // After twelve quick orders another coin may lie here already.
  if (slot.order === placed) slot.caption.textContent = captionOf(placed);
  void desk.check();
}

desk.practice.onFill = (order) => {
  const place = slots.findIndex((slot) => slot.order === order);
  if (place < 0) return;
  slots[place]!.caption.textContent = captionOf(order);
  const caption = captionOf(order);
  find("tray-status").textContent = `The price reached your order: ${caption[0]!.toLowerCase()}${caption.slice(1)}.`;
  scene?.settleSlot(place);
};

find("order-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (desk.verdict.order) void send(desk.verdict.order);
});
find("send-again").addEventListener("click", () => desk.verdict.order && void send(desk.verdict.order));

/* ---------------------------------------------------------- the real testnet */

const keyForm = find<HTMLFormElement>("key-form");
const apiKey = find<HTMLInputElement>("api-key");
const secret = find<HTMLInputElement>("secret");

function answerKey(text: string, state: "right" | "wrong" | "working", details?: string): void {
  const box = find("key-answer");
  box.dataset["state"] = state;
  box.replaceChildren(element("p", text), ...(details ? [element("pre", details)] : []));
}

function explain(answer: Answer, order: Order): string {
  if (answer.error) {
    const hint = answer.error.code === -2015 || answer.error.code === -2014 ? " Is it a key of the test exchange, and may it trade futures?" : "";
    return `The test exchange refuses it: ${answer.error.msg} (${answer.error.code}).${hint}`;
  }
  const result = answer.result!;
  const status = String(result["status"] ?? result["algoStatus"]);
  const price = Number(result["avgPrice"]) > 0 ? ` at ${pretty(format(decimal(String(result["avgPrice"]))))}` : "";
  const number = String(result["orderId"] ?? result["algoId"]);
  return `The test exchange accepted order ${number}: ${order.side === "BUY" ? "buy" : "sell"} ${format(order.quantity)} ${desk.rules.baseAsset}${price}, status ${status}.`;
}

keyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const order = desk.verdict.order;
  const key = { apiKey: apiKey.value.trim(), secret: secret.value.trim() };
  if (!order) return;
  if (!key.apiKey || !key.secret) {
    answerKey("Enter both the key and the secret of the test exchange.", "wrong");
    (key.apiKey ? secret : apiKey).focus();
    return;
  }
  const button = find<HTMLButtonElement>("send-real");
  button.disabled = true;
  answerKey("Signing and sending.", "working");
  try {
    const { request, answer } = await placeOnTestnet(desk.fields(order), key);
    answerKey(explain(answer, order), answer.error ? "wrong" : "right", `${asText(request)}\n\n${JSON.stringify(answer, null, 2)}`);
    desk.startNew();
  } catch (error) {
    if (!(error instanceof NoConnection || error instanceof OutcomeUnknown)) throw error;
    answerKey(error.message, "wrong");
    if (error instanceof OutcomeUnknown) desk.startNew();
  } finally {
    button.disabled = desk.verdict.error !== null;
  }
});
find("forget").addEventListener("click", () => {
  keyForm.reset();
  answerKey("Key and secret are forgotten.", "right");
});

/* --------------------------------------------------------------------- start */

find("copy-command").addEventListener("click", async () => {
  const button = find("copy-command");
  try {
    await navigator.clipboard.writeText(find("command").textContent!);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select the text and copy it";
  }
  setTimeout(() => (button.textContent = "Copy the command"), 2000);
});

const recordedOn = new Date(`${desk.market.recordedOn}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
/** Prices can come many times a second. The line changes four times a second at most, and always shows the last one. */
const CALM_MS = 250;
let nextLine: ReturnType<typeof setTimeout> | undefined;
function takePrice(symbol: string): void {
  desk.practice.update(symbol);
  if (symbol !== desk.draft.symbol) return;
  if (desk.market.pricesFrom === "live") desk.followMarket();
  nextLine ??= setTimeout(showMarket, CALM_MS);
}

function showMarket(): void {
  clearTimeout(nextLine);
  nextLine = undefined;
  const { market } = desk;
  const { symbol } = desk.draft;
  const isLive = market.pricesFrom === "live";
  const book = market.book(symbol);
  const price = (text: string) => pretty(format(decimal(text)));
  const offer = book && `you could buy ${desk.rules.baseAsset} at ${price(book.ask)} and sell it at ${price(book.bid)}`;
  if (!offer) find("market").textContent = `The test exchange has sent no price for ${symbol} yet.`;
  else if (isLive) find("market").textContent = `Right now ${offer}, live from the test exchange.`;
  else if (market.liveAt(symbol)) find("market").textContent = `At ${market.liveAt(symbol)!.toLocaleTimeString("en-GB", { timeStyle: "short" })} ${offer} on the test exchange.`;
  else find("market").textContent = `On the test exchange ${offer}, recorded on ${recordedOn}.`;
}

desk.market.onPrice = takePrice;
desk.market.onRules = () => void desk.check();
showMarket();
desk.market.start();
holdCoin();
await desk.check();
// The text stands on the page before the graphics card is asked for anything.
requestAnimationFrame(() => setTimeout(startScene));
