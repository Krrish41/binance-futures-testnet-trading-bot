/** The order book as one low, matte relief. What buyers want rises to the left of the price, what sellers offer to the right. */
import { BufferAttribute, BufferGeometry, DataTexture, FloatType, Mesh, NearestFilter, RedFormat, ShaderMaterial } from "three";
import { STEPS } from "../market.ts";
import { covered } from "./motion.ts";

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
  uniform sampler2D heights; uniform float shift; uniform float middle; uniform float reach;
  varying vec3 vNormal;
  const vec2 LAST = vec2(${COLUMNS - 1}.0, ${ROWS - 1}.0);
  float back(float row) { return clamp((row - 1.0 + shift) / ${ROWS - 2}.0, 0.0, 1.0); }
  float height(float column, float row) {
    vec2 at = clamp(vec2(column, row), vec2(0.0), LAST);
    return texelFetch(heights, ivec2(at), 0).r * mix(0.25, 1.0, smoothstep(0.0, 1.0, back(at.y)));
  }
  void main() {
    float column = position.x;
    float row = position.y;
    vNormal = vec3(
      (height(column - 2.0, row) - height(column + 2.0, row)) * ${COLUMNS / 4}.0 * 0.12,
      1.0,
      (height(column, row - 1.0) - height(column, row + 1.0)) * ${(ROWS - 2) / 2}.0 * 0.7);
    float across = middle + (column / LAST.x * 2.0 - 1.0) * max(middle, 1.0 - middle) * ${STEPS}.0 / reach;
    // It begins below its strip and ends below the upper edge, so it never reaches what hangs or stands above it.
    // And it is never so low that its edge would cut the two words on it.
    float up = -0.36 + 0.68 * back(row) + 0.64 * height(column, row);
    gl_Position = vec4(across * 2.0 - 1.0, up * 2.0 - 1.0, back(row) * 1.8 - 0.9, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  uniform float strength; varying vec3 vNormal;
  void main() {
    float light = dot(normalize(vNormal), normalize(vec3(-0.45, 0.75, -0.5)));
    vec3 colour = mix(vec3(0.008, 0.125, 0.085), vec3(0.018, 0.26, 0.178), smoothstep(0.15, 1.0, light));
    // Less than one step of the screen, so that the soft shade shows no bands.
    float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(colour + grain / 255.0, strength);
  }`;

export class Ground {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  readonly #heights = new Float32Array(COLUMNS * ROWS);
  readonly #texture = new DataTexture(this.#heights, COLUMNS, ROWS, RedFormat, FloatType);
  #goal: Float32Array;
  #since = 0;
  #settling = 0;

  constructor(depth: ArrayLike<number>) {
    this.#goal = profileOf(depth);
    for (let row = 0; row < ROWS; row += 1) this.#heights.set(this.#goal, row * COLUMNS);
    this.#texture.minFilter = this.#texture.magFilter = NearestFilter;
    this.#texture.needsUpdate = true;
    const uniforms = { heights: { value: this.#texture }, shift: { value: 0 }, middle: { value: 0.5 }, reach: { value: WIDEST }, strength: { value: 1 } };
    this.mesh = new Mesh(grid(), new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, transparent: true }));
    this.mesh.frustumCulled = false;
  }

  follow(depth: ArrayLike<number>, isOther: boolean): void {
    this.#goal = profileOf(depth);
    if (isOther) this.#settling = SETTLING_SECONDS;
  }

  /** `middle` is where the price stands, from 0 at the left edge to 1. The other edge is up to `width` CSS pixels away. */
  place(middle: number, width: number): void {
    this.mesh.material.uniforms["middle"]!.value = middle;
    this.mesh.material.uniforms["reach"]!.value = Math.min(WIDEST, Math.max(FEWEST_STEPS, width / PIXELS_A_STEP));
  }

  /** From 0, when nothing of it is left, to 1. */
  set strength(strength: number) {
    this.mesh.material.uniforms["strength"]!.value = strength;
  }

  move(seconds: number): void {
    const isSettling = this.#settling > 0;
    const share = covered(seconds, isSettling ? SETTLES : FOLLOWS);
    const end = isSettling ? this.#heights.length : COLUMNS;
    for (let i = 0; i < end; i += 1) this.#heights[i]! += (this.#goal[i % COLUMNS]! - this.#heights[i]!) * share;
    this.#settling -= seconds;
    this.#since += seconds;
    for (; this.#since >= ROW_SECONDS; this.#since -= ROW_SECONDS) this.#heights.copyWithin(COLUMNS, 0, COLUMNS * (ROWS - 1));
    this.mesh.material.uniforms["shift"]!.value = this.#since / ROW_SECONDS;
    this.#texture.needsUpdate = true;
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
