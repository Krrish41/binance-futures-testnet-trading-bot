/**
 * One gold coin, and on the first page the order book as a low relief. Each has a canvas of its own in its element of the
 * page. So the layout decides what lies beside them, the coin is drawn only while it turns, and the relief, which always
 * moves, costs no more than its strip.
 */
import { DirectionalLight, NeutralToneMapping, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { breathe } from "../dom.ts";
import { Coin } from "./coin.ts";
import { Ground } from "./ground.ts";
import { lampsFor } from "./lamps.ts";
import { Sharpness, type Swing, type View, swing } from "./motion.ts";
import { type FaceText, Press } from "./relief.ts";

const ROUND = Math.PI * 2;
/** It hangs a little turned, so that one sees how thick it is. */
const REST = { turn: -0.34, tilt: 0.1 };
/** With reduced motion the relief takes a new shape only now and then. */
const CALM_MS = 5000;

export class NoGraphics extends Error {}

export class MarketScene {
  readonly #renderer: WebGLRenderer;
  #landRenderer: WebGLRenderer | null = null;
  readonly #coinPlace: HTMLElement;
  readonly #groundPlace: HTMLElement | null;
  readonly #calm: boolean;
  readonly #room = new Scene();
  readonly #land = new Scene();
  readonly #camera = new PerspectiveCamera(14, 1, 1, 30);
  readonly #coin: Coin;
  readonly #ground: Ground;
  readonly #press = new Press();
  readonly #sharpness = new Sharpness();
  /** In CSS pixels. */
  #coinSide = 1;
  #hasLand = false;

  /** Where the page has turned the coin to, and how far the visitor has turned it from there. */
  #pageTurn = 0;
  #ownTurn = 0;
  #turn: Swing = { place: 0, speed: 0 };
  #isHeld = false;
  #front: FaceText | null = null;
  #back: FaceText | null = null;
  /** For half a turn the back carries the new text of the front. */
  #isTurningOver = false;

  #isReady = false;
  #isCoinSeen = true;
  #isNew = true;
  #last = 0;
  #frame = 0;
  #pause: ReturnType<typeof setTimeout> | undefined;

  constructor(coinPlace: HTMLElement, groundPlace: HTMLElement | null, depth: ArrayLike<number>, calm: boolean) {
    this.#coinPlace = coinPlace;
    this.#groundPlace = groundPlace;
    this.#calm = calm;
    this.#renderer = rendererIn(coinPlace);
    this.#renderer.toneMapping = NeutralToneMapping;
    this.#coin = new Coin(Math.min(8, this.#renderer.capabilities.getMaxAnisotropy()));
    const lamp = new DirectionalLight(0xfff2dd, 1.6);
    lamp.position.set(-0.5, 0.9, 0.7);
    this.#room.add(this.#coin.group, lamp);
    this.#camera.position.z = 9.05;
    this.#ground = new Ground(depth);
    this.#land.add(this.#ground.mesh);
    const watched = new ResizeObserver(() => this.#measure());
    for (const place of [coinPlace, groundPlace]) if (place) watched.observe(place);
    addEventListener("resize", () => this.#measure());
    document.addEventListener("visibilitychange", () => this.#run());
    new IntersectionObserver(([entry]) => {
      this.#isCoinSeen = entry!.isIntersecting;
      this.#run();
    }).observe(coinPlace);
    this.#letTurn();
    if (groundPlace && !calm) this.#letFeel(groundPlace);
  }

  /** In small steps, because each of them keeps the page busy for a moment. */
  async prepare(): Promise<void> {
    await breathe();
    this.#room.environment = lampsFor(this.#renderer);
    this.#room.environmentIntensity = 1.15;
    await breathe();
    this.#coin.strike("front", this.#renderer, this.#press, null);
    await this.#renderer.compileAsync(this.#room, this.#camera);
    if (this.#groundPlace) {
      this.#landRenderer = rendererIn(this.#groundPlace);
      await breathe();
      await this.#landRenderer.compileAsync(this.#land, this.#camera);
    }
    await breathe();
    this.#measure();
    this.#ground.jump();
    this.#isReady = true;
    this.#draw(performance.now());
  }

  /** What lies in the order book now. `isOther` if the picture so far showed another market or a recorded one. */
  follow(depth: ArrayLike<number>, isOther: boolean): void {
    this.#ground.follow(depth, isOther);
  }

  /** What this place of the page shows of the coin and of the relief. */
  look({ halfTurns, priceAt }: View): void {
    if (!this.#calm || !this.#isReady) this.#ground.priceAt = priceAt;
    const turn = halfTurns * Math.PI;
    if (turn === this.#pageTurn) return;
    this.#endTurn();
    this.#ownTurn = Math.round(this.#ownTurn / ROUND) * ROUND;
    this.#pageTurn = turn;
    this.#isNew = true;
    this.#run();
  }

  /** The visitor's order. The coin turns over to it, or has it at once. Null brings back the coin of the beginning. */
  strike(text: FaceText | null, isAtOnce = false): void {
    if (JSON.stringify(text) === JSON.stringify(this.#front)) return;
    this.#front = text;
    const isBackInFront = Math.cos(this.#turn.place + REST.turn) < 0;
    if (this.#isTurningOver) {
      this.#strikeSide("back", text);
    } else if (isAtOnce || this.#calm || isBackInFront) {
      this.#strikeSide("front", text);
      if (isBackInFront) this.#ownTurn = Math.ceil(this.#ownTurn / ROUND) * ROUND;
    } else {
      this.#strikeSide("back", text);
      this.#ownTurn += Math.PI;
      this.#isTurningOver = true;
    }
    this.#run();
  }

  /** The order of the tool stands on the back. */
  strikeBack(text: FaceText): void {
    this.#back = text;
    if (!this.#isTurningOver) this.#strikeSide("back", text);
    this.#run();
  }

  /** Both sides have the same text now. So the front can take the place of the back, and nobody sees a difference. */
  #endTurn(): void {
    if (!this.#isTurningOver) return;
    this.#isTurningOver = false;
    this.#strikeSide("front", this.#front);
    this.#strikeSide("back", this.#back);
    this.#ownTurn -= Math.PI;
    this.#turn.place -= Math.PI;
  }

  #strikeSide(side: "front" | "back", text: FaceText | null): void {
    this.#coin.strike(side, this.#renderer, this.#press, text);
    this.#isNew = true;
  }

  /** Whoever pulls at the coin turns it. Afterwards it comes to rest with the nearest side in front. */
  #letTurn(): void {
    const place = this.#coinPlace;
    place.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      place.setPointerCapture(event.pointerId);
      this.#endTurn();
      this.#isHeld = true;
    });
    place.addEventListener("pointermove", ({ movementX }) => {
      if (!this.#isHeld) return;
      const way = movementX / (this.#coinSide * 0.45);
      this.#ownTurn += way;
      this.#turn = { place: this.#turn.place + way, speed: 0 };
      this.#isNew = true;
      this.#run();
    });
    const letGo = () => {
      if (!this.#isHeld) return;
      this.#isHeld = false;
      this.#ownTurn = Math.round(this.#ownTurn / Math.PI) * Math.PI;
      this.#run();
    };
    place.addEventListener("pointerup", letGo);
    place.addEventListener("pointercancel", letGo);
  }

  /** The relief feels the pointer on the whole page. A finger counts as long as it touches the screen. */
  #letFeel(place: HTMLElement): void {
    const feel = ({ clientX, clientY }: PointerEvent) => {
      const { left, bottom, width, height } = place.getBoundingClientRect();
      if (height > 0) this.#ground.pointer = { across: (clientX - left) / width, up: (bottom - clientY) / height };
    };
    addEventListener("pointermove", feel, { passive: true });
    addEventListener("pointerdown", feel, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => (this.#ground.pointer = null));
  }

  #measure(): void {
    this.#sharpness.most = Math.min(2, devicePixelRatio);
    const coin = this.#coinPlace.getBoundingClientRect();
    this.#coinSide = Math.min(coin.width, coin.height);
    this.#renderer.setPixelRatio(this.#sharpness.value);
    this.#renderer.setSize(this.#coinSide, this.#coinSide, false);
    const ground = this.#groundPlace?.getBoundingClientRect();
    this.#hasLand = !!ground && ground.width * ground.height > 0;
    if (ground && this.#landRenderer && this.#hasLand) {
      this.#landRenderer.setPixelRatio(this.#sharpness.value);
      this.#landRenderer.setSize(ground.width, ground.height, false);
      this.#ground.fit((coin.left + coin.width / 2) / ground.width, ground.width);
    }
    this.#isNew = true;
    // A new size empties a canvas, so both are drawn at once and not with the next picture.
    if (this.#isReady) this.show();
  }

  #run(): void {
    if (!this.#isReady || this.#frame || document.hidden) return;
    clearTimeout(this.#pause);
    if (!this.#calm) this.#last = performance.now();
    this.#frame = requestAnimationFrame((now) => this.#draw(now));
  }

  #draw(now: number): void {
    this.#frame = 0;
    const passed = Math.max(0, now - this.#last);
    this.#last = now;
    if (this.#sharpness.watch(passed)) this.#measure();
    const seconds = Math.min(this.#calm ? CALM_MS / 1000 : 0.25, passed / 1000);
    if (this.#hasLand) this.#ground.move(seconds);
    if (this.#moveCoin(seconds)) this.#isNew = true;
    this.show();
    if (this.#calm) this.#pause = setTimeout(() => this.#run(), CALM_MS);
    else if (!document.hidden) this.#frame = requestAnimationFrame((next) => this.#draw(next));
  }

  /** Returns whether it moves. */
  #moveCoin(seconds: number): boolean {
    const goal = this.#pageTurn + this.#ownTurn;
    if (this.#calm && !this.#isHeld) this.#turn = { place: Math.round(goal / Math.PI) * Math.PI, speed: 0 };
    const { place, speed } = this.#turn;
    const isMoving = Math.abs(goal - place) > 1e-4 || Math.abs(speed) > 1e-3;
    if (isMoving && !this.#isHeld && !this.#calm) this.#turn = swing(this.#turn, goal, seconds);
    if (isMoving) return true;
    this.#endTurn();
    if (this.#turn.place !== this.#pageTurn + this.#ownTurn) {
      this.#turn = { place: this.#pageTurn + this.#ownTurn, speed: 0 };
      this.#isNew = true;
    }
    return false;
  }

  /** Draws both at once. The coin only if it has changed. */
  show(): void {
    if (this.#hasLand) this.#landRenderer!.render(this.#land, this.#camera);
    if (!this.#isNew || !this.#isCoinSeen) return;
    this.#isNew = false;
    this.#coin.group.rotation.set(REST.tilt, REST.turn + this.#turn.place, 0);
    this.#renderer.render(this.#room, this.#camera);
  }
}

function rendererIn(place: HTMLElement): WebGLRenderer {
  const canvas = place.querySelector("canvas")!;
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
    failIfMajorPerformanceCaveat: true,
  });
  if (!context || isDrawnByProcessor(context)) throw new NoGraphics("There is no graphics card for WebGL 2.");
  const renderer = new WebGLRenderer({ canvas, context });
  renderer.setClearColor(0, 0);
  return renderer;
}

/** Some browsers say that they have a graphics card and let the processor draw, for example in a virtual machine. */
function isDrawnByProcessor(context: WebGL2RenderingContext): boolean {
  const open = String(context.getParameter(context.RENDERER));
  const hidden = open === "WebKit WebGL" ? context.getExtension("WEBGL_debug_renderer_info") : null;
  const name = hidden ? String(context.getParameter(hidden.UNMASKED_RENDERER_WEBGL)) : open;
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}
