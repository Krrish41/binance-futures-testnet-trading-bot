/** The first screen: the market as a canyon of metal plates, and orders as gold coins. The visitor's own one falls into it. */
import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  type IUniform,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from "three";
import { Coin } from "./coin.ts";
import { Melt, type Trade, hallFloor, hallWall } from "./melt.ts";
import { Sharpness, covered, swing } from "./motion.ts";
import { type Hit, type Moment, PLATE_SECONDS, Plates, SPEED } from "./plates.ts";
import { type FaceText, Press } from "./relief.ts";
import { type PriceScale, SCALE_LEAST, SCALE_TOP, Scale } from "./scale.ts";

const COIN_RADIUS = 9.6;
const COIN_Z = 11;
const CEILING = 74;
/** The coin of the tool is larger and stands further back, because back there is earlier. */
const STANDING = { radius: 14, z: -58, highest: 27 };
/** On a phone it has only the place below the buttons. */
const STANDING_TALL = { radius: 8, z: -28, highest: 18 };
const STANDING_LEAST_HEIGHT = 740;
/** It stays in the canyon, also when its own price is far away from the one of now. */
const STANDING_ROOM = 4;
const EYE_Z = 126;
/** With reduced motion there is a new picture only now and then. */
const CALM_MS = 5000;
const LOWER = 0.075;
/** On a wide window the words stand on the left, so the gap lies a little further to the right. */
const ASIDE = 0.07;

export class NoGraphics extends Error {}

type CoinState = "away" | "falling" | "striking" | "lying" | "leaving";

export class MarketScene {
  /** Asked for every new plate. As long as there is no market, the last plate is struck again. */
  nextMoment: () => Moment | null = () => null;
  onPicture: () => void = () => {};
  /** What the pointer is on, and where its name belongs in the window. */
  onLook: (hit: (Hit & { x: number; y: number }) | null) => void = () => {};

  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(30, 1, 1, 900);
  readonly #plates: Plates;
  readonly #melt: Melt;
  readonly #coin: Coin;
  readonly #standing: Coin;
  readonly #scale: Scale;
  readonly #press = new Press();
  readonly #sharpness = new Sharpness();
  readonly #calm: boolean;
  readonly #uniforms: Record<string, IUniform> = {
    now: { value: 0 },
    centre: { value: 0 },
    most: { value: 1 },
    shock: { value: new Vector3(0, -100, 0) },
    screen: { value: new Vector2(1, 1) },
    front: { value: 0 },
    coin: { value: new Vector4(0, 100, 0, 0) },
    scale: { value: null },
    scaleAt: { value: 0 },
    written: { value: new Vector3(0, 1, 0) },
    hidden: { value: new Vector4(0, 0, 0, 0) },
    lit: { value: new Vector4(0, 0, 0, 0) },
  };

  #width = 1;
  #height = 1;
  #clock = 0;
  #last = 0;
  #frame = 0;
  #pause: ReturnType<typeof setTimeout> | undefined;
  #isReady = false;
  #isSeen = true;
  #nextPlate = 0;
  #isRecorded = true;
  #latest: Moment | null = null;
  #middle = 0;
  #most = 1;
  #pointerX = 0;
  #pointerY = 0;
  #lookX = 0;
  #lookY = 0;
  /** Where somebody points at the plates, from -1 to 1. */
  #finger: Vector2 | null = null;
  #prices: PriceScale | null = null;
  /** How far the newest plate is too low for a price, to the left and to the right of the middle. */
  #low: [left: number, right: number] = [0, 0];

  #coinState: CoinState = "away";
  #coinPlace = 0;
  #coinY = CEILING;
  #coinSpeed = 0;
  #coinTurn = 0;
  #coinTurnSpeed = 0;
  #answer: { text: FaceText; place: number } | null = null;
  #hasStanding = false;
  #standingPlace = 0;
  #standingHeight = { place: CEILING, speed: 0 };

  constructor(canvas: HTMLCanvasElement, calm: boolean) {
    this.#calm = calm;
    const context = canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
      failIfMajorPerformanceCaveat: true,
    });
    if (!context || isDrawnByProcessor(context)) throw new NoGraphics("There is no graphics card for WebGL 2.");
    this.#renderer = new WebGLRenderer({ canvas, context });
    this.#renderer.toneMapping = NeutralToneMapping;
    this.#plates = new Plates(this.#uniforms);
    this.#melt = new Melt(this.#uniforms);
    const anisotropy = Math.min(8, this.#renderer.capabilities.getMaxAnisotropy());
    this.#coin = new Coin(anisotropy);
    this.#standing = new Coin(anisotropy);
    this.#scale = new Scale(anisotropy);
    this.#uniforms["scale"]!.value = this.#scale.texture;
    this.#coin.group.visible = this.#standing.group.visible = false;
    const lamp = new DirectionalLight(new Color(1, 0.95, 0.85), 2.2);
    lamp.position.set(-0.5, 0.9, 0.7);
    this.#scene.add(
      hallWall(this.#uniforms),
      hallFloor(this.#uniforms),
      this.#plates.mesh,
      this.#melt.river,
      this.#melt.drops,
      this.#melt.halos,
      this.#melt.sparks,
      this.#coin.group,
      this.#standing.group,
      lamp,
    );
    this.#measure();
    addEventListener("resize", () => this.#measure());
    addEventListener(
      "pointermove",
      (event) => {
        this.#pointerX = (event.clientX / this.#width) * 2 - 1;
        this.#pointerY = (event.clientY / this.#height) * 2 - 1;
      },
      { passive: true },
    );
    document.addEventListener("visibilitychange", () => this.#run());
    new IntersectionObserver(([entry]) => {
      this.#isSeen = entry!.isIntersecting;
      this.#run();
    }).observe(canvas);
  }

  async prepare(): Promise<void> {
    this.#scene.environment = lamps(this.#renderer);
    this.#scene.environmentIntensity = 1.35;
    await this.#renderer.compileAsync(this.#scene, this.#camera);
    // The first strike builds its shaders and takes long. Done here, it doesn't hold up the first order.
    this.#coin.strike(this.#renderer, this.#press, { verb: "BUY", quantity: "0", unit: "BTC", price: "0" });
    this.#isReady = true;
    this.#run();
  }

  /** Plates from before the page was opened, the oldest first. */
  fill(moments: readonly Moment[]): void {
    moments.forEach((moment, index) => this.#strike(moment, this.#clock - (moments.length - index) * PLATE_SECONDS));
    this.#uniforms["centre"]!.value = this.#middle;
    this.#uniforms["most"]!.value = this.#most;
    this.#nextPlate = this.#clock;
  }

  /**
   * The market has arrived. The recorded plates move to where the price really was before, so the canyon has no leap.
   * The path begins with the oldest place and ends with the one of now.
   */
  follow(path: readonly { place: number; secondsAgo: number }[]): void {
    if (!this.#isRecorded) return;
    this.#isRecorded = false;
    this.#plates.move((at) => path.findLast(({ secondsAgo }) => this.#clock - secondsAgo <= at)?.place ?? path[0]!.place);
    this.#melt.clear();
    this.#middle = this.#uniforms["centre"]!.value = path.at(-1)!.place;
    if (this.#latest) this.#latest = { ...this.#latest, middle: this.#middle };
  }

  /** Which prices stand on the scale. Without them the metal stays plain. */
  setPrices(prices: PriceScale): void {
    this.#prices = prices;
  }

  /** In CSS pixels, or null when nobody points at the market. */
  point(at: { x: number; y: number } | null): void {
    this.#finger = at && new Vector2((at.x / this.#width) * 2 - 1, 1 - (at.y / this.#height) * 2);
  }

  #look(seconds: number): void {
    const centre = this.#uniforms["centre"]!.value;
    const lit: Vector4 = this.#uniforms["lit"]!.value;
    let hit: Hit | null = null;
    if (this.#finger) {
      const eye = this.#camera.position;
      const way = new Vector3(this.#finger.x, this.#finger.y, 0.5).unproject(this.#camera).sub(eye).normalize();
      hit = this.#plates.find(eye, way, this.#clock, centre, this.#uniforms["most"]!.value);
    }
    lit.z += ((hit ? 1 : 0) - lit.z) * covered(seconds, hit ? 22 : 7);
    if (hit) lit.set(hit.from - centre, hit.to - centre, lit.z, hit.age);
    this.onLook(hit && { ...hit, ...this.project((hit.from + hit.to) / 2, hit.height, -hit.age * SPEED) });
  }

  #strike(moment: Moment, at: number): void {
    // The price of another contract, or a leap after a long pause: the view jumps with it.
    if (Math.abs(moment.middle - this.#middle) > 400) this.#uniforms["centre"]!.value = moment.middle;
    this.#latest = moment;
    this.#middle = moment.middle;
    this.#most = Math.max(moment.amounts[moment.amounts.length / 2 - 1]!, moment.amounts.at(-1)!, 1e-9);
    this.#plates.strike(moment, at);
    this.#uniforms["front"]!.value = this.#plates.front;
  }

  /** `secondsAgo` is 0 for a trade of now. */
  trade(trade: Omit<Trade, "at">, secondsAgo = 0): void {
    const at = this.#clock - secondsAgo;
    this.#melt.pour({ ...trade, at }, secondsAgo === 0 && !this.#calm);
    this.#plates.heat(at, 0.16 + 0.8 * trade.size);
  }

  /** The order is on its way. The coin falls as long as the exchange needs for its answer. */
  throwCoin(text: FaceText): void {
    this.#coin.forgetFace();
    this.#coin.strike(this.#renderer, this.#press, text);
    this.#coinPlace = this.#middle;
    this.#coinState = "falling";
    this.#coinY = CEILING;
    this.#coinSpeed = -95;
    this.#coinTurn = -Math.PI * 1.5;
    this.#coinTurnSpeed = 7;
    this.#answer = null;
    if (!this.#calm) return;
    this.#coinY = 27;
    this.#coinTurn = 0;
    this.#run();
  }

  /** The exchange has answered: the coin gets its price and hits the ground there. */
  landCoin(text: FaceText, place: number): void {
    this.#answer = { text, place };
    if (this.#coinState !== "falling") this.#coinPlace = place;
    if (this.#calm || this.#coinState !== "falling") this.#land();
    if (this.#calm) this.#run();
  }

  /** On a small phone the buttons stand where it would be. */
  get hasRoomForStanding(): boolean {
    return !this.#isTall || this.#height >= STANDING_LEAST_HEIGHT;
  }

  /** The coin of an order from before, or null for none. */
  standCoin(text: FaceText | null, place = 0): void {
    this.#hasStanding = text !== null;
    if (text) {
      this.#standing.forgetFace();
      this.#standing.strike(this.#renderer, this.#press, text);
      this.#standingPlace = place;
      this.#standingHeight = { place: CEILING, speed: 0 };
    }
    if (this.#calm) this.#run();
  }

  /** The order was refused or closed. */
  takeCoin(): void {
    if (this.#coinState === "away") return;
    this.#answer = null;
    if (this.#calm) {
      this.#coinState = "away";
      this.#run();
      return;
    }
    this.#coinState = "leaving";
    this.#coinSpeed = 30;
  }

  /** Where a place of the market is in the window, in CSS pixels. */
  project(place: number, y: number, z: number): { x: number; y: number } {
    const at = new Vector3(place - this.#uniforms["centre"]!.value, y, z).project(this.#camera);
    return { x: ((at.x + 1) / 2) * this.#width, y: ((1 - at.y) / 2) * this.#height };
  }

  get middle(): number {
    return this.#middle;
  }

  /** From where to where the visitor's coin stands in the window, in CSS pixels. */
  get coinSpan(): { from: number; to: number } | null {
    const { visible, position } = this.#coin.group;
    if (!visible) return null;
    const edge = (x: number) => this.project(x + this.#uniforms["centre"]!.value, position.y, COIN_Z).x;
    return { from: edge(position.x - COIN_RADIUS), to: edge(position.x + COIN_RADIUS) };
  }

  /** Where the price belongs: over the canyon and over the coin that stands there. */
  get above(): { x: number; y: number } {
    return this.project(this.#middle, STANDING.highest + STANDING.radius + 5, STANDING.z);
  }

  #land(): void {
    const { text, place } = this.#answer!;
    this.#answer = null;
    this.#coinState = "lying";
    // A price far away would lie outside the window.
    const room = Math.max(0, Math.tan(MathUtils.degToRad(this.#camera.fov / 2)) * this.#camera.aspect * (EYE_Z - COIN_Z) - COIN_RADIUS * 1.3);
    this.#coinPlace = Math.min(this.#middle + room, Math.max(this.#middle - room, place));
    this.#coinY = COIN_RADIUS;
    this.#coin.forgetFace();
    this.#coin.strike(this.#renderer, this.#press, text);
    if (!this.#calm) {
      this.#uniforms["shock"]!.value.set(place - this.#uniforms["centre"]!.value, this.#clock, 1);
      this.#melt.spray(place, this.#clock, 260, 46, 1);
      this.#plates.heat(this.#clock, 1);
      this.#coinTurnSpeed = 11;
    } else {
      this.#coinTurn = 0;
      this.#coinTurnSpeed = 0;
    }
  }

  /** It rests between the two slopes like a wheel in a ditch, and the plates run through under it. */
  #moveStanding(seconds: number): void {
    const { group } = this.#standing;
    group.visible = this.#hasStanding && this.hasRoomForStanding;
    if (!group.visible) return;
    const place = Math.min(this.#middle + STANDING_ROOM, Math.max(this.#middle - STANDING_ROOM, this.#standingPlace));
    const { radius, z, highest } = this.#isTall ? STANDING_TALL : STANDING;
    let rest = radius;
    for (let away = -radius; away <= radius; away += 1) {
      const under = this.#plates.heightAt(place + away, -z / SPEED, this.#uniforms["most"]!.value);
      rest = Math.max(rest, under + Math.sqrt(radius ** 2 - away ** 2));
    }
    rest = Math.min(rest, highest);
    this.#standingHeight = this.#calm ? { place: rest, speed: 0 } : swing(this.#standingHeight, rest, seconds);
    const sway = this.#calm ? 0 : Math.sin(this.#clock * 0.6 + 2) * 0.2 + this.#lookX * 0.3;
    group.position.set(place - this.#uniforms["centre"]!.value, this.#standingHeight.place, z);
    group.scale.setScalar(radius);
    group.rotation.set(-0.12, sway, 0);
  }

  #moveCoin(seconds: number): void {
    const { group } = this.#coin;
    group.visible = this.#coinState !== "away";
    if (!group.visible) {
      this.#uniforms["coin"]!.value.set(0, 1000, 0, 0);
      return;
    }
    if (this.#coinState === "falling") {
      // Until the answer comes it sinks slower and slower, and never touches the ground.
      const floating = 27;
      if (this.#calm) seconds = 0;
      if (this.#answer && this.#coinY < floating + 16) {
        this.#coinState = "striking";
        this.#coinSpeed = Math.min(this.#coinSpeed, -40);
      } else {
        this.#coinY += (floating - this.#coinY) * covered(seconds, this.#answer ? 9 : 4.6);
      }
      this.#coinTurn += this.#coinTurnSpeed * seconds;
    }
    if (this.#coinState === "striking") {
      const pull = 620;
      this.#coinY += this.#coinSpeed * seconds - (pull * seconds * seconds) / 2;
      this.#coinSpeed -= pull * seconds;
      this.#coinTurn += this.#coinTurnSpeed * seconds;
      this.#coinPlace += (this.#answer!.place - this.#coinPlace) * covered(seconds, 14);
      if (this.#coinY <= COIN_RADIUS) this.#land();
    }
    if (this.#coinState === "lying") {
      const goal = Math.round(this.#coinTurn / (Math.PI * 2)) * Math.PI * 2;
      const next = swing({ place: this.#coinTurn, speed: this.#coinTurnSpeed }, goal, seconds);
      this.#coinTurn = next.place;
      this.#coinTurnSpeed = next.speed;
    }
    if (this.#coinState === "leaving") {
      this.#coinSpeed += 260 * seconds;
      this.#coinY += this.#coinSpeed * seconds;
      this.#coinTurn += 9 * seconds;
      if (this.#coinY > CEILING + 20) this.#coinState = "away";
    }
    const x = this.#coinPlace - this.#uniforms["centre"]!.value;
    const sway = this.#coinState === "lying" && !this.#calm ? Math.sin(this.#clock * 0.9) * 0.16 + this.#lookX * 0.35 : 0;
    group.position.set(x, this.#coinY, COIN_Z);
    group.scale.setScalar(COIN_RADIUS);
    group.rotation.set(-0.16, this.#coinTurn + sway, 0);
    this.#uniforms["coin"]!.value.set(x, this.#coinY - COIN_RADIUS, COIN_Z, COIN_RADIUS);
  }

  /** A price on the scale is left out as soon as the gap or the coin in front of it would hide a part of it. */
  #clearScale(seconds: number): void {
    const centre = this.#uniforms["centre"]!.value;
    const hidden: Vector4 = this.#uniforms["hidden"]!.value;
    const { every, half } = this.#scale;
    this.#uniforms["written"]!.value.set(Math.round(this.#middle / every) * every - centre, every, half);
    // It gives way at once and comes back slowly. So no price flickers when the offers beside the gap do.
    const now = this.#plates.lowSteps(SCALE_LEAST, this.#uniforms["most"]!.value);
    const back = covered(seconds, 2.5);
    this.#low = [0, 1].map((side) => Math.max(now[side]!, this.#low[side]! + (now[side]! - this.#low[side]!) * back)) as [number, number];
    // The shadow that the coin throws from the eye onto the newest plate, at the height of the prices.
    const { x, y } = this.#coin.group.position;
    const eye = this.#camera.position;
    const further = EYE_Z / (EYE_Z - COIN_Z);
    const over = Math.max(0, y - (eye.y + (SCALE_TOP - eye.y) / further));
    const wide = this.#coin.group.visible && over < COIN_RADIUS ? Math.sqrt(COIN_RADIUS ** 2 - over ** 2) : -1e6;
    const shadow = (at: number) => eye.x + (at - eye.x) * further;
    hidden.set(this.#middle - this.#low[0] - centre, this.#middle + this.#low[1] - centre, shadow(x - wide), shadow(x + wide));
  }

  #measure(): void {
    const canvas = this.#renderer.domElement;
    this.#width = canvas.clientWidth || innerWidth;
    this.#height = canvas.clientHeight || innerHeight;
    this.#sharpness.most = Math.min(2, devicePixelRatio);
    this.#renderer.setPixelRatio(this.#sharpness.value);
    this.#renderer.setSize(this.#width, this.#height, false);
    this.#renderer.getDrawingBufferSize(this.#uniforms["screen"]!.value);
    this.#camera.aspect = this.#width / this.#height;
    this.#run();
  }

  get #isTall(): boolean {
    return this.#camera.aspect < 0.9;
  }

  #aim(seconds: number): void {
    const isTall = this.#isTall;
    this.#lookX += ((this.#calm ? 0 : this.#pointerX) - this.#lookX) * covered(seconds, 3.5);
    this.#lookY += ((this.#calm ? 0 : this.#pointerY) - this.#lookY) * covered(seconds, 3.5);
    const camera = this.#camera;
    camera.fov = isTall ? 40 : 30;
    // On a phone the words take the upper half, so the whole picture stands a little lower.
    const [aside, lower] = isTall ? [0, LOWER * this.#height] : [ASIDE * this.#width, 0];
    camera.setViewOffset(this.#width, this.#height, -aside, -lower, this.#width, this.#height);
    camera.position.set((isTall ? 0 : -16) + this.#lookX * 9, 50 - this.#lookY * 6, EYE_Z);
    camera.lookAt((isTall ? 0 : -13) + this.#lookX * 2, 25.2, -34);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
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
    this.#clock += seconds;
    while (this.#clock >= this.#nextPlate) {
      const moment = this.nextMoment() ?? this.#latest;
      if (moment) this.#strike(moment, this.#nextPlate);
      this.#nextPlate += PLATE_SECONDS;
    }
    this.#uniforms["now"]!.value = this.#clock;
    for (const [name, goal, speed] of [["centre", this.#middle, 1.6], ["most", this.#most, 1.2]] as const) {
      const uniform = this.#uniforms[name]!;
      uniform.value += (goal - uniform.value) * covered(seconds, speed);
    }
    if (this.#prices) {
      this.#uniforms["scaleAt"]!.value = this.#scale.follow(this.#middle, this.#prices) - this.#uniforms["centre"]!.value;
    }
    this.#aim(seconds);
    this.#look(seconds);
    this.#moveCoin(seconds);
    this.#moveStanding(seconds);
    this.#clearScale(seconds);
    this.#renderer.render(this.#scene, this.#camera);
    this.onPicture();
    if (this.#calm) this.#pause = setTimeout(() => this.#run(), CALM_MS);
    else if (!document.hidden && this.#isSeen) this.#frame = requestAnimationFrame((next) => this.#draw(next));
  }
}

/** Some browsers say that they have a graphics card and let the processor draw, for example in a virtual machine. */
function isDrawnByProcessor(context: WebGL2RenderingContext): boolean {
  const open = String(context.getParameter(context.RENDERER));
  const hidden = open === "WebKit WebGL" ? context.getExtension("WEBGL_debug_renderer_info") : null;
  const name = hidden ? String(context.getParameter(hidden.UNMASKED_RENDERER_WEBGL)) : open;
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** What the coin mirrors: lamps in a warm room, because gold in a green one looks like brass. */
function lamps(renderer: WebGLRenderer) {
  const room = new Scene();
  const box = new BoxGeometry();
  const panel = (x: number, y: number, z: number, width: number, height: number, color: Color) => {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color }));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, 0.1);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
  };
  const walls = new Mesh(box, new MeshBasicMaterial({ color: new Color(0.3, 0.17, 0.06), side: BackSide }));
  walls.scale.setScalar(20);
  room.add(walls);
  const warm = (strength: number) => new Color(1, 0.93, 0.82).multiplyScalar(strength);
  panel(-4, 6, 7, 8, 3, warm(7));
  panel(-7.5, 0, 5, 4, 7, warm(2));
  panel(1, 2, 9.6, 8, 4, warm(1.5));
  panel(7.5, 1, 5, 2.4, 8, new Color(0.8, 0.92, 1).multiplyScalar(3));
  panel(0, -9, 2, 14, 5, new Color(1.8, 0.7, 0.16));
  panel(-9, 4, -2, 5, 8, new Color(0.05, 0.9, 0.5));
  const generator = new PMREMGenerator(renderer);
  const texture = generator.fromScene(room, 0.02).texture;
  generator.dispose();
  return texture;
}