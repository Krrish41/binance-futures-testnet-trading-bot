/** The order book as one low, matte relief. What buyers want rises to the left of the price, what sellers offer to the right. */
import { BufferAttribute, BufferGeometry, DataTexture, FloatType, MathUtils, Mesh, NearestFilter, RedFormat, ShaderMaterial } from "three";
import { STEPS } from "../market.ts";
import { covered } from "./motion.ts";
import { type Hand, Waves } from "./waves.ts";

const COLUMNS = STEPS * 2;
/** The first one is the market of now, and every few seconds a copy of it begins its way to the back. */
const ROWS = 34;
const ROW_SECONDS = 3;
/** In steps of the price. So wide, no single step of the book is left. */
const SOFTNESS = 6;
/** The outermost steps have no neighbours to be smoothed with and lie flat, so they stay outside of the window. */
const WIDEST = STEPS - 2 * SOFTNESS;
const FOLLOWS = 0.4;
/** On a narrow window the relief shows a shorter part of the book, because the hills would be walls otherwise. */
const PIXELS_A_STEP = 9.5;
const FEWEST_STEPS = 42;
/** Another contract, or the first live moment after the recorded one: the whole relief takes the new shape. */
const SETTLING_SECONDS = 4;
const SETTLES = 1.6;
const GLIDES = 7;
/** A slow swell runs through the relief, so that its edge is a wave also while the market stands still. It rises softly at the start. */
const SWELL = 0.14;
const SWELL_BEGINS = 2;
const SWELL_RISES = 6;
/** In heights of the strip: how high the edge stands where nobody trades, and how much higher where most is offered. */
const LOWEST = 0.32;
const RISE = 0.64;
/** The edge goes along with the pointer, and the further away the pointer is, the less. In heights of the strip, above and below the edge. */
const FEELS = { above: 2.6, below: 0.9 };
const GOES_ALONG = 0.66;
const TAKES_HOLD = 9;

/** The pointer in shares of the strip: from its left edge, and from its lower one, so that 1 is the upper edge. */
export interface Pointer {
  across: number;
  up: number;
}

/** Heights from 0 to 1, from the buyers far below the price to the sellers far above it. */
export function profileOf(depth: ArrayLike<number>): Float32Array {
  let most = 1e-9;
  for (let i = 0; i < COLUMNS; i += 1) most = Math.max(most, depth[i]!);
  const at = (column: number) => {
    const inside = Math.min(COLUMNS - 1, Math.max(0, column));
    return depth[inside < STEPS ? STEPS - 1 - inside : inside]! / most;
  };
  return Float32Array.from({ length: COLUMNS }, (_, column) => {
    let sum = 0;
    let weights = 0;
    for (let away = -3 * SOFTNESS; away <= 3 * SOFTNESS; away += 1) {
      const weight = Math.exp(-(away ** 2) / (2 * SOFTNESS ** 2));
      sum += weight * at(column + away);
      weights += weight;
    }
    return sum / weights;
  });
}

const VERTEX = /* glsl */ `
  uniform sampler2D heights; uniform sampler2D waves;
  uniform float shift; uniform float middle; uniform float spread; uniform float time; uniform float swell;
  varying vec3 vNormal;
  const vec2 LAST = vec2(${COLUMNS - 1}.0, ${ROWS - 1}.0);
  float back(float row) { return clamp((row - 1.0 + shift) / ${ROWS - 2}.0, 0.0, 1.0); }
  // The waves stay where they are in the window while the rows of the market go to the back.
  float lifted(float column, float row) {
    float at = back(row) * ${ROWS - 2}.0;
    ivec2 near = ivec2(column, at);
    return mix(texelFetch(waves, near, 0).r, texelFetch(waves, ivec2(near.x, min(near.y + 1, ${ROWS - 2})), 0).r, fract(at));
  }
  float height(float column, float row) {
    vec2 at = clamp(vec2(column, row), vec2(0.0), LAST);
    float wave = 0.6 * sin(at.x * 0.085 + at.y * 0.07 + time * 0.42) + 0.4 * sin(at.x * 0.047 - at.y * 0.05 - time * 0.27);
    float depth = texelFetch(heights, ivec2(at), 0).r * ${1 - SWELL} + wave * swell;
    // Up as far as the relief may rise, down as far as it may fall, and soft between the two, or a wave had a corner there.
    float lift = lifted(at.x, at.y);
    depth += lift * mix(depth, 1.0 - depth, smoothstep(-0.2, 0.2, lift));
    return depth * mix(0.25, 1.0, smoothstep(0.0, 1.0, back(at.y)));
  }
  void main() {
    float column = position.x;
    float row = position.y;
    vNormal = vec3(
      (height(column - 2.0, row) - height(column + 2.0, row)) * ${COLUMNS / 4}.0 * 0.12,
      1.0,
      (height(column, row - 1.0) - height(column, row + 1.0)) * ${(ROWS - 2) / 2}.0 * 0.7);
    float across = middle + (column / LAST.x * 2.0 - 1.0) * spread;
    // It begins below its strip and ends below the upper edge, so it never reaches what hangs or stands above it.
    // And it is never so low that its edge would cut the two words on it.
    float up = mix(-0.36, ${LOWEST}, back(row)) + ${RISE} * height(column, row);
    gl_Position = vec4(across * 2.0 - 1.0, up * 2.0 - 1.0, back(row) * 1.8 - 0.9, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    float light = dot(normalize(vNormal), normalize(vec3(-0.45, 0.75, -0.5)));
    vec3 colour = mix(vec3(0.008, 0.125, 0.085), vec3(0.018, 0.26, 0.178), smoothstep(0.15, 1.0, light));
    // Less than one step of the screen, so that the soft shade shows no bands.
    float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(colour + grain / 255.0, 1.0);
  }`;

export class Ground {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  readonly #heights = new Float32Array(COLUMNS * ROWS);
  readonly #texture = new DataTexture(this.#heights, COLUMNS, ROWS, RedFormat, FloatType);
  readonly #waves = new Waves(COLUMNS, ROWS - 1);
  readonly #waveTexture = new DataTexture(this.#waves.shown, COLUMNS, ROWS - 1, RedFormat, FloatType);
  #hand: Hand = { column: 0, row: ROWS - 2, lift: 0, force: 0 };
  pointer: Pointer | null = null;
  /** Where the price stands, from 0 at the left edge of the window to 1. The relief follows a little softer than the page. */
  priceAt = 0.5;
  #goal: Float32Array;
  #since = 0;
  #settling = 0;

  constructor(depth: ArrayLike<number>) {
    this.#goal = profileOf(depth);
    for (let row = 0; row < ROWS; row += 1) this.#heights.set(this.#goal, row * COLUMNS);
    for (const texture of [this.#texture, this.#waveTexture]) {
      texture.minFilter = texture.magFilter = NearestFilter;
      texture.needsUpdate = true;
    }
    const uniforms = {
      heights: { value: this.#texture },
      waves: { value: this.#waveTexture },
      shift: { value: 0 },
      middle: { value: 0.5 },
      spread: { value: 1 },
      time: { value: 0 },
      swell: { value: 0 },
    };
    this.mesh = new Mesh(grid(), new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms }));
    this.mesh.frustumCulled = false;
  }

  follow(depth: ArrayLike<number>, isOther: boolean): void {
    this.#goal = profileOf(depth);
    if (isOther) this.#settling = SETTLING_SECONDS;
  }

  /** With the price at `middle`, the further edge of a window of so many CSS pixels shows the last step that is smooth. */
  fit(middle: number, width: number): void {
    const further = Math.max(middle, 1 - middle);
    const steps = Math.min(WIDEST, Math.max(FEWEST_STEPS, (further * width) / PIXELS_A_STEP));
    this.mesh.material.uniforms["spread"]!.value = (further * STEPS) / steps;
  }

  /** At once, without the way there. */
  jump(): void {
    this.mesh.material.uniforms["middle"]!.value = this.priceAt;
  }

  move(seconds: number): void {
    const { middle, time, swell } = this.mesh.material.uniforms as Record<string, { value: number }>;
    middle!.value += (this.priceAt - middle!.value) * covered(seconds, GLIDES);
    time!.value += seconds;
    swell!.value = SWELL * MathUtils.smoothstep(time!.value, SWELL_BEGINS, SWELL_BEGINS + SWELL_RISES);
    const isSettling = this.#settling > 0;
    const share = covered(seconds, isSettling ? SETTLES : FOLLOWS);
    const end = isSettling ? this.#heights.length : COLUMNS;
    for (let i = 0; i < end; i += 1) this.#heights[i]! += (this.#goal[i % COLUMNS]! - this.#heights[i]!) * share;
    this.#settling -= seconds;
    this.#since += seconds;
    for (; this.#since >= ROW_SECONDS; this.#since -= ROW_SECONDS) this.#heights.copyWithin(COLUMNS, 0, COLUMNS * (ROWS - 1));
    this.mesh.material.uniforms["shift"]!.value = this.#since / ROW_SECONDS;
    this.#texture.needsUpdate = true;
    this.#feel(seconds);
  }

  /** The edge bends towards the pointer: up to a pointer above it, and down to one below. */
  #feel(seconds: number): void {
    const { middle, spread } = this.mesh.material.uniforms as Record<string, { value: number }>;
    let { column, row, lift, force } = this.#hand;
    let wanted = 0;
    if (this.pointer) {
      const { across, up } = this.pointer;
      column = (((across - middle!.value) / spread!.value + 1) / 2) * (COLUMNS - 1);
      const edge = this.#heights[(ROWS - 1) * COLUMNS + MathUtils.clamp(Math.round(column), 0, COLUMNS - 1)]! * (1 - SWELL);
      const away = up - LOWEST - RISE * edge;
      // About the reverse of what `lift` does in the shader.
      const exactly = away / RISE / Math.max(0.05, away > 0 ? 1 - edge : edge);
      lift = MathUtils.clamp(exactly, -GOES_ALONG, GOES_ALONG);
      wanted = 1 - MathUtils.smoothstep(Math.abs(away), 0, away > 0 ? FEELS.above : FEELS.below);
    }
    force += (wanted - force) * covered(seconds, TAKES_HOLD);
    this.#hand = { column, row, lift, force: force < 1e-4 ? 0 : force };
    if (this.#waves.move(seconds, this.#hand)) this.#waveTexture.needsUpdate = true;
  }
}

function grid(): BufferGeometry {
  const places: number[] = [];
  const index: number[] = [];
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      places.push(column, row, 0);
      const at = row * COLUMNS + column;
      if (row > 0 && column > 0) index.push(at - COLUMNS - 1, at - COLUMNS, at, at - COLUMNS - 1, at, at - 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(places), 3));
  geometry.setIndex(index);
  return geometry;
}
