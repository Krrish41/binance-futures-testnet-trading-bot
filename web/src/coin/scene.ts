/**
 * One coin that travels down the page. Its place, size and turn follow marked boxes in the page, so the scene fits
 * every window. One unit of the scene is one CSS pixel on the velvet.
 */
import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  WebGLRenderer,
} from "three";
import type { Misprint } from "../desk.ts";
import type { Side } from "../order/check.ts";
import { Coin, THICKNESS } from "./coin.ts";
import { Sharpness, covered, swing } from "./motion.ts";
import { type FaceText, Press } from "./relief.ts";
import { Velvet } from "./velvet.ts";

const VIEW_ANGLE = 28;
const HALF_TURN = Math.PI;
const SLEEP_AFTER_MS = 9000;
/** In one column the coin would cross every text on its way. The same limit stands in styles.css. */
const ONE_COLUMN = "(max-width: 60rem)";

export interface CoinLook {
  buy: FaceText;
  sell: FaceText;
  side: Side;
  misprint: Misprint | null;
  /** 1 for an ordinary order, more for a large one. */
  size: number;
  signature: string | null;
}

export interface Places {
  hero: HTMLElement;
  edgeSection: HTMLElement;
  band: HTMLElement;
  traySection: HTMLElement;
  slots: HTMLElement[];
  keySection: HTMLElement;
  rest: HTMLElement;
  lastSection: HTMLElement;
  end: HTMLElement;
}

interface Pose {
  x: number;
  y: number;
  /** Radius in pixels, as it appears. */
  radius: number;
  /** Height above the velvet, in radii. */
  lift: number;
}

interface TrayCoin {
  coin: Coin;
  slot: number;
  from: Pose;
  turnFrom: number;
  turnTo: number;
  started: number;
  waiting: boolean;
  waitingShare: number;
  landed: () => void;
}

export const pause = () => new Promise((resolve) => setTimeout(resolve));
const clamp = (value: number, least = 0, most = 1) => Math.min(most, Math.max(least, value));
const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const ease = (from: number, to: number, value: number) => {
  const share = clamp((value - from) / (to - from));
  return share * share * (3 - 2 * share);
};
const mixPose = (a: Pose, b: Pose, share: number): Pose => ({
  x: mix(a.x, b.x, share),
  y: mix(a.y, b.y, share),
  radius: mix(a.radius, b.radius, share),
  lift: mix(a.lift, b.lift, share),
});

export class NoGraphics extends Error {}

export class CoinScene {
  /** The device is too slow for the scene. */
  onHopeless: () => void = () => {};
  /** The visitor turned the coin by hand, and another face lies on top now. */
  onTurned: (side: Side) => void = () => {};

  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(VIEW_ANGLE, 1, 1, 10_000);
  readonly #velvet = new Velvet();
  readonly #press = new Press();
  readonly #coin: Coin;
  readonly #places: Places;
  readonly #calm: boolean;
  readonly #oneColumn = matchMedia(ONE_COLUMN);
  readonly #tray: TrayCoin[] = [];

  #width = 1;
  #height = 1;
  #look: CoinLook | null = null;
  #turn = 0;
  #turnSpeed = 0;
  #turnGoal = 0;
  #dragging = false;
  #draggedAt = 0;
  #draggedFrom = 0;
  /** Without the growth of a coin that flies towards the eye. */
  #restRadius = 1;
  #toss = 1;
  #tossHeight = 1;
  #pressed = 1;
  #askew = 0;
  #clipped = 0;
  #size = 1;
  #arrival = 0;
  #pointerX = 0;
  #pointerY = 0;
  #swayX = 0;
  #swayY = 0;
  #last = 0;
  #awakeUntil = 0;
  #frame = 0;
  #isReady = false;
  readonly #sharpness = new Sharpness();
  #coinPose: Pose = { x: 0, y: 0, radius: 1, lift: 1 };

  constructor(canvas: HTMLCanvasElement, places: Places, calm: boolean) {
    this.#places = places;
    this.#calm = calm;
    // Without a graphics card the processor would have to draw, and the whole page would stutter.
    const context = canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
      failIfMajorPerformanceCaveat: true,
    });
    if (!context || isDrawnByProcessor(context)) throw new NoGraphics("There is no graphics card for WebGL 2.");
    this.#renderer = new WebGLRenderer({ canvas, context });
    this.#renderer.autoClear = false;
    this.#renderer.toneMapping = NeutralToneMapping;
    const anisotropy = Math.min(8, this.#renderer.capabilities.getMaxAnisotropy());
    this.#coin = new Coin(1024, anisotropy);
    this.#scene.add(this.#velvet.mesh, this.#coin.group);
    const lamp = new DirectionalLight(new Color(1, 0.94, 0.86), 2.4);
    lamp.position.set(-0.6, 0.9, 0.9);
    this.#scene.add(lamp);

    this.#measure();
    addEventListener("resize", () => this.#measure());
    addEventListener("scroll", () => this.wake(), { passive: true });
    addEventListener(
      "pointermove",
      (event) => {
        this.#pointerX = (event.clientX / this.#width) * 2 - 1;
        this.#pointerY = (event.clientY / this.#height) * 2 - 1;
        this.wake();
      },
      { passive: true },
    );
    document.addEventListener("visibilitychange", () => this.wake());
    this.#arrival = calm ? 1 : 0;
  }

  /** In small steps, so that the page answers in between. The graphics card builds the large programs beside the page. */
  async prepare(look: () => CoinLook): Promise<void> {
    await pause();
    this.#scene.environment = studio(this.#renderer);
    await pause();
    this.show(look(), true);
    await pause();
    await this.#renderer.compileAsync(this.#scene, this.#camera);
    this.#isReady = true;
    this.wake();
  }

  /** The order has changed: new faces, new edge, perhaps a misprint. */
  show(look: CoinLook, quietly = false): void {
    const isNew = this.#look !== null && !quietly;
    this.#look = look;
    this.#coin.strike(this.#renderer, this.#press, look.buy, look.sell);
    this.#coin.mill(look.signature);
    if (isNew && !this.#calm) this.#pressed = 0;
    if (this.#sideUp() !== look.side && !this.#dragging) this.#flip(1);
    this.wake();
  }

  restrike(): void {
    this.#coin.forgetFaces();
    if (this.#look) this.show(this.#look, true);
  }

  #sideUp(): Side {
    return Math.round(this.#turnGoal / HALF_TURN) % 2 === 0 ? "BUY" : "SELL";
  }

  #flip(halfTurns: number, height = 1): void {
    this.#turnGoal += HALF_TURN * halfTurns;
    this.#tossHeight = height;
    if (this.#calm) this.#turn = this.#turnGoal;
    else this.#toss = 0;
    this.wake();
  }

  /** A click on the coin throws it up, and it comes down on the other side. */
  throwUp(): void {
    this.#flip(3, 1.6);
    this.onTurned(this.#sideUp());
  }

  startDrag(): void {
    this.#dragging = true;
    this.#draggedFrom = this.#turn;
    this.#turnSpeed = 0;
    this.wake();
  }

  drag(pixels: number, seconds: number): void {
    // Once across the coin is enough to turn it over.
    const angle = (1.6 * pixels) / Math.max(60, this.#restRadius);
    this.#draggedAt = performance.now();
    this.#turn += angle;
    if (seconds > 0) this.#turnSpeed = mix(this.#turnSpeed, clamp(angle / seconds, -40, 40), covered(seconds, 42));
    this.wake();
  }

  endDrag(): void {
    this.#dragging = false;
    if (performance.now() - this.#draggedAt > 80) this.#turnSpeed = 0;
    // A coin that was caught in the air goes on to the side it was falling to, and from there by what was pulled.
    const pulled = this.#turn - this.#draggedFrom + this.#turnSpeed * 0.22;
    this.#turnGoal += Math.round(pulled / HALF_TURN) * HALF_TURN;
    this.onTurned(this.#sideUp());
    this.wake();
  }

  /** The signed coin leaves the hand and falls into a slot. */
  drop(slot: number, waiting: boolean, signature: string): Promise<void> {
    const look = this.#look;
    if (!look) return Promise.resolve();
    this.clearSlot(slot);
    const coin = new Coin(512, 4);
    coin.strike(this.#renderer, this.#press, look.buy, look.sell);
    coin.millAtOnce(signature);
    this.#scene.add(coin.group);
    return new Promise((resolve) => {
      const side = look.side === "BUY" ? 0 : HALF_TURN;
      this.#tray.push({
        coin,
        slot,
        from: { ...this.#coinPose },
        turnFrom: this.#calm ? side : side - HALF_TURN * 4,
        turnTo: side,
        started: this.#calm ? -Infinity : performance.now(),
        waiting,
        waitingShare: waiting ? 1 : 0,
        landed: resolve,
      });
      this.#arrival = this.#calm ? 1 : 0;
      this.wake();
    });
  }

  /** A waiting order was filled, its coin sinks into the slot. */
  settleSlot(slot: number): void {
    const coin = this.#tray.find((item) => item.slot === slot);
    if (coin) coin.waiting = false;
    this.wake();
  }

  clearSlot(slot: number): void {
    const index = this.#tray.findIndex((item) => item.slot === slot);
    if (index < 0) return;
    const [old] = this.#tray.splice(index, 1);
    this.#scene.remove(old!.coin.group);
    old!.coin.dispose();
    old!.landed();
  }

  wake(): void {
    this.#awakeUntil = performance.now() + SLEEP_AFTER_MS;
    if (this.#isReady && !this.#frame && !document.hidden) {
      this.#last = performance.now();
      this.#frame = requestAnimationFrame((now) => this.#draw(now));
    }
  }

  #giveUp(): void {
    this.#isReady = false;
    cancelAnimationFrame(this.#frame);
    for (const item of this.#tray) item.landed();
    this.onHopeless();
  }

  #measure(): void {
    this.#width = document.documentElement.clientWidth;
    this.#height = innerHeight;
    this.#sharpness.most = Math.min(2, devicePixelRatio);
    this.#renderer.setPixelRatio(this.#sharpness.value);
    this.#renderer.setSize(this.#width, this.#height, false);
    this.#camera.aspect = this.#width / this.#height;
    this.#camera.position.z = this.#height / 2 / Math.tan((VIEW_ANGLE * Math.PI) / 360);
    this.#camera.far = this.#camera.position.z * 1.5;
    this.#camera.near = this.#camera.position.z * 0.1;
    this.#camera.updateProjectionMatrix();
    this.wake();
  }

  #boxPose(element: HTMLElement, radius: (box: DOMRect) => number, lift: number): Pose {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, radius: radius(box), lift };
  }

  /** Puts a coin where it appears at the given place although it floats above the velvet. */
  #place(coin: Coin, pose: Pose, tilt: number, turn: number, squash = 1, unrolled = 0): void {
    const distance = this.#camera.position.z;
    const height = pose.lift * pose.radius;
    const nearer = (distance - height) / distance;
    coin.group.position.set((pose.x - this.#width / 2) * nearer, (this.#height / 2 - pose.y) * nearer, height);
    const radius = pose.radius * nearer;
    coin.group.scale.set(radius, radius, radius * squash);
    coin.group.rotation.set(tilt, turn, 0, "XYZ");

    const wide = Math.max(Math.abs(Math.cos(turn)), THICKNESS) * halfWidthOfEdge(unrolled);
    const tall = mix(Math.max(Math.abs(Math.cos(tilt)), THICKNESS), THICKNESS * 0.62, unrolled);
    const thrown = Math.max(0.06, pose.lift) * pose.radius;
    this.#velvet.shadow(
      pose.x + thrown * 0.34,
      pose.y + thrown * 0.46,
      pose.radius * wide,
      pose.radius * tall,
      3 + thrown * 0.42,
      clamp(0.86 - pose.lift * 0.16, 0.3, 0.86),
      unrolled,
    );
  }

  #draw(now: number): void {
    this.#frame = 0;
    // The first picture after a rest can carry a time from before the event that woke the scene.
    const passed = Math.max(0, now - this.#last);
    this.#last = now;
    if (this.#sharpness.watch(passed)) this.#measure();
    if (this.#sharpness.isHopeless) return this.#giveUp();
    const seconds = Math.min(0.05, passed / 1000);

    const edge = this.#places.edgeSection.getBoundingClientRect();
    const key = this.#places.keySection.getBoundingClientRect();
    const last = this.#places.lastSection.getBoundingClientRect();
    const height = this.#height;
    const intoEdge = (height - edge.top) / height;
    const through = -edge.top / Math.max(1, edge.height - height);
    const outOfEdge = (height - edge.bottom) / height;
    const intoKey = (height - key.top) / height;
    const intoLast = (height - last.top) / height;

    let onEdge = ease(0.2, 0.9, intoEdge) * (1 - ease(0.02, 0.5, outOfEdge));
    const unrolled = ease(0.04, 0.5, through) * (1 - ease(0.86, 1, through));

    const free = this.#places.slots.findIndex((_, slot) => !this.#tray.some((item) => item.slot === slot));
    const nextSlot = this.#places.slots[free < 0 ? 0 : free]!;
    const atHero = this.#boxPose(this.#places.hero, (box) => (Math.min(box.width, box.height) / 2) * this.#size, 0.95);
    const atBand = this.#boxPose(this.#places.band, (box) => box.width / (Math.PI * 2), 0.3);
    const atSlot = this.#boxPose(nextSlot, (box) => box.width * 0.56, 1.5);
    const atRest = this.#boxPose(this.#places.rest, (box) => box.width / 2, 0.8);
    let pose = atHero;
    if (this.#oneColumn.matches) {
      // It waits at the next place while both are out of view.
      for (const next of [atBand, atSlot, atRest]) {
        if (Math.abs(next.y - height / 2) < Math.abs(pose.y - height / 2)) pose = next;
      }
      onEdge = pose === atBand ? 1 : 0;
    } else {
      pose = mixPose(pose, atBand, ease(0.12, 0.95, intoEdge));
      // Between the two columns of text there is a free lane. The coin leaves it only when the text is out of its way.
      const lane = pose.x;
      pose = mixPose(pose, atSlot, ease(0.04, 0.72, outOfEdge));
      pose.x = mix(lane, pose.x, ease(0.5, 0.85, outOfEdge));
      if (intoKey <= 0) pose.radius = mix(mix(atHero.radius, atBand.radius, ease(0.12, 0.95, intoEdge)), atSlot.radius, ease(0, 0.3, outOfEdge));
      pose = mixPose(pose, atRest, ease(0.25, 0.85, intoKey));
      const atEnd = this.#boxPose(this.#places.end, (box) => box.width / 2, 0.5);
      pose = mixPose(pose, atEnd, ease(0.2, 0.85, intoLast));
    }

    let moving = this.#dragging || this.#arrival < 1;
    this.#arrival = Math.min(1, this.#arrival + seconds / 0.9);
    if (!this.#dragging) {
      const next = swing({ place: this.#turn, speed: this.#turnSpeed }, this.#turnGoal, seconds);
      this.#turn = next.place;
      this.#turnSpeed = next.speed;
      moving ||= Math.abs(next.speed) > 0.01 || Math.abs(this.#turnGoal - next.place) > 0.002;
    }
    this.#toss = Math.min(1, this.#toss + seconds / 0.85);
    this.#pressed = Math.min(1, this.#pressed + seconds / 0.24);
    moving ||= this.#toss < 1 || this.#pressed < 1;

    const near = (value: number, goal: number, speed: number) => {
      const next = value + (goal - value) * covered(seconds, speed);
      if (Math.abs(goal - next) > 0.002) moving = true;
      else return goal;
      return next;
    };
    const misprint = this.#look?.misprint ?? null;
    this.#askew = near(this.#askew, misprint === "askew" ? 1 : 0, 14);
    this.#clipped = near(this.#clipped, misprint === "clipped" ? 1 : 0, 14);
    this.#size = near(this.#size, misprint === "small" ? 0.52 : (this.#look?.size ?? 1), 9);
    this.#swayX = near(this.#swayX, this.#calm ? 0 : this.#pointerX, 5);
    this.#swayY = near(this.#swayY, this.#calm ? 0 : this.#pointerY, 5);
    if (this.#coin.settle(seconds)) moving = true;

    // At rest the coin stands a little askew, so that its edge can be seen, and breathes.
    const rested = clamp((this.#awakeUntil - now) / 2500);
    const isThrifty = this.#calm || this.#sharpness.isSaving;
    const breath = isThrifty ? 0 : Math.sin(now / 1500) * 0.05 * rested;
    const upright = 1 - onEdge;
    const overTray = ease(0.3, 0.8, outOfEdge) * (1 - ease(0.25, 0.85, intoKey));
    const showsEdge = mix(-0.44, -0.16, overTray);
    const spin = this.#calm || this.#oneColumn.matches ? 0 : ease(0.1, 0.95, intoLast) * HALF_TURN * 4;
    const sideTurn = this.#turn + spin + upright * (showsEdge + this.#swayX * 0.3 + breath);
    // The unrolled band has to start at the same notch for both faces.
    const fullTurn = Math.round(this.#turn / (HALF_TURN * 2)) * HALF_TURN * 2;
    const turn = mix(sideTurn, fullTurn, ease(0.2, 1, onEdge));
    // The edge is seen a little from above, where the depth of the notches shows best.
    const lying = mix(-1.24, -1.12 + this.#swayY * 0.1, unrolled);
    const tilt = mix(0.14 + this.#swayY * 0.22 + breath * 0.6, lying, onEdge);

    const fall = (1 - this.#arrival) ** 2;
    const thrown = 4 * this.#toss * (1 - this.#toss) * this.#tossHeight;
    const punch = Math.sin(this.#pressed * Math.PI);
    pose = { ...pose, lift: Math.max(0.06, pose.lift + thrown * 0.9 + fall * 4 - punch * 0.25), y: pose.y - thrown * pose.radius * 0.22 };
    this.#restRadius = pose.radius;
    pose.radius *= 1 + thrown * 0.1 + fall * 0.5;
    this.#coinPose = pose;

    this.#velvet.lay(this.#width, height, scrollY, this.#width * (0.34 + this.#swayX * 0.03), height * (0.2 + this.#swayY * 0.03));
    this.#places.slots.forEach((slot, index) => {
      const box = slot.getBoundingClientRect();
      this.#velvet.recess(index, box.left + box.width / 2, box.top + box.height / 2, box.width / 2);
    });

    this.#coin.offCentre = this.#askew;
    this.#coin.shape({ unrolled, clipped: this.#clipped });
    // The band would stand closer to the eye than the coin did, so it moves back while it unrolls.
    const flat = { ...pose, lift: pose.lift * (1 - unrolled) + 0.2 * unrolled };
    this.#place(this.#coin, flat, tilt, turn, 1 - punch * 0.3, unrolled);
    this.#coin.group.visible = this.#arrival > 0;
    if (this.#drawTray(now, seconds)) moving = true;

    this.#renderer.clear();
    this.#renderer.render(this.#scene, this.#camera);

    if (moving) this.#awakeUntil = Math.max(this.#awakeUntil, now + 200);
    const asleep = isThrifty ? !moving : now > this.#awakeUntil;
    if (!asleep && !document.hidden) this.#frame = requestAnimationFrame((next) => this.#draw(next));
  }

  #drawTray(now: number, seconds: number): boolean {
    let moving = false;
    for (const item of this.#tray) {
      const box = this.#places.slots[item.slot]!.getBoundingClientRect();
      const flown = clamp((now - item.started) / 1150);
      const share = flown * flown * (3 - 2 * flown);
      const goal = item.waiting ? 1 : 0;
      item.waitingShare += (goal - item.waitingShare) * covered(seconds, 6);
      if (flown < 1 || Math.abs(goal - item.waitingShare) > 0.003) moving = true;
      const float = item.waitingShare * (this.#calm ? 0.5 : 0.5 + Math.sin(now / 900 + item.slot) * 0.07);
      const rest: Pose = { x: box.left + box.width / 2, y: box.top + box.height / 2, radius: box.width * 0.455, lift: 0.1 + float };
      const pose = mixPose(item.from, rest, share);
      pose.lift += Math.sin(flown * Math.PI) * 2.2;
      const turn = mix(item.turnFrom, item.turnTo, 1 - (1 - flown) ** 2) + item.waitingShare * 0.3;
      item.coin.settle(seconds);
      item.coin.shape({ unrolled: 0, clipped: 0 });
      this.#place(item.coin, pose, item.waitingShare * 0.3, turn);
      item.coin.group.visible = pose.y > -this.#height && pose.y < this.#height * 2;
      if (flown >= 1) {
        item.landed();
        item.landed = () => {};
      }
    }
    return moving;
  }
}

/** Some browsers say that they have a graphics card and let the processor draw, for example in a virtual machine. */
function isDrawnByProcessor(context: WebGL2RenderingContext): boolean {
  const open = String(context.getParameter(context.RENDERER));
  const hidden = open === "WebKit WebGL" ? context.getExtension("WEBGL_debug_renderer_info") : null;
  const name = hidden ? String(context.getParameter(hidden.UNMASKED_RENDERER_WEBGL)) : open;
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** Half the width of the edge in radii while it unrolls: from a circle to a band of its full length. */
function halfWidthOfEdge(unrolled: number): number {
  const curvature = Math.max(1 - unrolled, 1e-4);
  const reach = Math.PI * curvature;
  return reach >= HALF_TURN / 2 ? 1 / curvature : Math.sin(reach) / curvature;
}

/** A warm room with soft boxes. Metal shows nothing but its surroundings, so they have to be worth seeing. */
function studio(renderer: WebGLRenderer) {
  const room = new Scene();
  const box = new BoxGeometry();
  const panel = (x: number, y: number, z: number, width: number, height: number, color: Color) => {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color }));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, 0.1);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
  };
  const walls = new Mesh(box, new MeshBasicMaterial({ color: new Color(0.34, 0.22, 0.19), side: BackSide }));
  walls.scale.setScalar(20);
  room.add(walls);
  const warm = (strength: number) => new Color(1, 0.93, 0.84).multiplyScalar(strength);
  const cool = (strength: number) => new Color(0.8, 0.9, 1).multiplyScalar(strength);
  // The lamp at the top left, as on the velvet.
  panel(-3, 6, 7, 8, 3, warm(7));
  // What the faces show at rest, when they look a little to the left.
  panel(-7.5, -1, 5.5, 5, 7, warm(1.05));
  panel(-5.5, -3.4, 7, 1.8, 6, warm(2.4));
  panel(0.5, -3, 9, 4.5, 2.4, warm(1.5));
  panel(1, 1.6, 9.6, 7, 5, warm(0.8));
  panel(8, 1, 4, 2.4, 8, cool(3.4));
  // Above and below, for the edge when the coin lies on its side.
  panel(0, 9, 1.5, 12, 3, warm(1.2));
  panel(0, -9, 3, 14, 4, new Color(0.5, 0.1, 0.12));
  const generator = new PMREMGenerator(renderer);
  const texture = generator.fromScene(room, 0.02).texture;
  generator.dispose();
  return texture;
}
