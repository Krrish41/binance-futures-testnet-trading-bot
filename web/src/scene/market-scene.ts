/**
 * One gold coin, and on the first page the order book as a low relief. Both are drawn exactly where the page has an element
 * for them. So the layout of the page decides what lies beside them, and nothing ever stands in front of the coin.
 */
import { DirectionalLight, NeutralToneMapping, PerspectiveCamera, Scene, Vector4, WebGLRenderer } from "three";
import { Coin } from "./coin.ts";
import { Ground } from "./ground.ts";
import { lampsFor } from "./lamps.ts";
import { Sharpness, type Swing, swing } from "./motion.ts";
import { type FaceText, Press } from "./relief.ts";

const ROUND = Math.PI * 2;
/** It hangs a little turned, so that one sees how thick it is. */
const REST = { turn: -0.34, tilt: 0.1 };
/** With reduced motion the relief takes a new shape only now and then. */
const CALM_MS = 5000;

export class NoGraphics extends Error {}

export class MarketScene {
  readonly #renderer: WebGLRenderer;
  readonly #canvas: HTMLCanvasElement;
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
  readonly #coinView = new Vector4();
  readonly #groundView = new Vector4();

  #strength = 1;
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
  #isSeen = true;
  #isNew = true;
  #last = 0;
  #frame = 0;
  #pause: ReturnType<typeof setTimeout> | undefined;

  constructor(canvas: HTMLCanvasElement, coinPlace: HTMLElement, groundPlace: HTMLElement | null, depth: ArrayLike<number>, calm: boolean) {
    this.#canvas = canvas;
    this.#coinPlace = coinPlace;
    this.#groundPlace = groundPlace;
    this.#calm = calm;
    const context = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
      failIfMajorPerformanceCaveat: true,
    });
    if (!context || isDrawnByProcessor(context)) throw new NoGraphics("There is no graphics card for WebGL 2.");
    this.#renderer = new WebGLRenderer({ canvas, context });
    this.#renderer.toneMapping = NeutralToneMapping;
    this.#renderer.autoClear = false;
    this.#renderer.setClearColor(0, 0);
    this.#coin = new Coin(Math.min(8, this.#renderer.capabilities.getMaxAnisotropy()));
    const lamp = new DirectionalLight(0xfff2dd, 1.6);
    lamp.position.set(-0.5, 0.9, 0.7);
    this.#room.add(this.#coin.group, lamp);
    this.#camera.position.z = 9.05;
    this.#ground = new Ground(depth);
    this.#land.add(this.#ground.mesh);
    const watched = new ResizeObserver(() => this.#measure());
    for (const place of [canvas, coinPlace, groundPlace]) if (place) watched.observe(place);
    addEventListener("resize", () => this.#measure());
    document.addEventListener("visibilitychange", () => this.#run());
    new IntersectionObserver(([entry]) => {
      this.#isSeen = entry!.isIntersecting;
      this.#run();
    }).observe(canvas);
    this.#letTurn();
  }

  async prepare(): Promise<void> {
    this.#room.environment = lampsFor(this.#renderer);
    this.#room.environmentIntensity = 1.15;
    this.#coin.strike("front", this.#renderer, this.#press, null);
    this.#measure();
    await this.#renderer.compileAsync(this.#room, this.#camera);
    await this.#renderer.compileAsync(this.#land, this.#camera);
    this.#isReady = true;
    this.#draw(performance.now());
  }

  /** What lies in the order book now. `isOther` if the picture so far showed another market or a recorded one. */
  follow(depth: ArrayLike<number>, isOther: boolean): void {
    this.#ground.follow(depth, isOther);
  }

  /** How far the page has turned the coin, and how much of the relief is left. */
  look(turn: number, strength: number): void {
    if (turn === this.#pageTurn && strength === this.#strength) return;
    if (turn !== this.#pageTurn) {
      this.#endTurn();
      this.#ownTurn = Math.round(this.#ownTurn / ROUND) * ROUND;
    }
    this.#pageTurn = turn;
    this.#strength = strength;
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
      const way = movementX / (this.#coinView.z * 0.45);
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

  /** In CSS pixels. WebGL counts from the lower edge. */
  #measure(): void {
    const frame = this.#canvas.getBoundingClientRect();
    this.#sharpness.most = Math.min(2, devicePixelRatio);
    this.#renderer.setPixelRatio(this.#sharpness.value);
    this.#renderer.setSize(frame.width, frame.height, false);
    const coin = this.#coinPlace.getBoundingClientRect();
    const side = Math.min(coin.width, coin.height);
    const middle = (coin.left + coin.right) / 2 - frame.left;
    this.#coinView.set(middle - side / 2, frame.bottom - (coin.top + coin.bottom + side) / 2, side, side);
    const ground = this.#groundPlace?.getBoundingClientRect();
    if (ground?.width) this.#groundView.set(ground.left - frame.left, frame.bottom - ground.bottom, ground.width, ground.height);
    else this.#groundView.set(0, 0, 0, 0);
    this.#ground.place(middle / frame.width, Math.max(middle, frame.width - middle));
    this.#isNew = true;
    // A new size empties the canvas, so it is drawn at once and not with the next picture.
    if (this.#isReady) this.#show();
  }

  #run(): void {
    if (!this.#isReady || this.#frame || document.hidden || !this.#isSeen) return;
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
    const hasGround = this.#strength > 0 && this.#groundView.z > 0;
    if (hasGround) this.#ground.move(seconds);
    if (this.#moveCoin(seconds) || this.#isNew || hasGround) this.#show();
    if (this.#calm) this.#pause = setTimeout(() => this.#run(), CALM_MS);
    else if (!document.hidden && this.#isSeen) this.#frame = requestAnimationFrame((next) => this.#draw(next));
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

  #show(): void {
    this.#isNew = false;
    this.#coin.group.rotation.set(REST.tilt, REST.turn + this.#turn.place, 0);
    this.#ground.strength = this.#strength;
    const { width, height } = this.#canvas.getBoundingClientRect();
    this.#renderer.setViewport(0, 0, width, height);
    this.#renderer.clear();
    if (this.#strength > 0 && this.#groundView.z > 0) {
      this.#renderer.setViewport(this.#groundView);
      this.#renderer.render(this.#land, this.#camera);
    }
    this.#renderer.setViewport(this.#coinView);
    this.#renderer.render(this.#room, this.#camera);
  }
}

/** Some browsers say that they have a graphics card and let the processor draw, for example in a virtual machine. */
function isDrawnByProcessor(context: WebGL2RenderingContext): boolean {
  const open = String(context.getParameter(context.RENDERER));
  const hidden = open === "WebKit WebGL" ? context.getExtension("WEBGL_debug_renderer_info") : null;
  const name = hidden ? String(context.getParameter(hidden.UNMASKED_RENDERER_WEBGL)) : open;
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}
