/**
 * The market as metal: every moment of the order book is one plate. Buyers are copper, sellers are steel, and the
 * price is the gap between them. The newest plate stands in front, the older ones run away to the back.
 */
import {
  BufferAttribute,
  DataTexture,
  FloatType,
  InstancedBufferGeometry,
  type IUniform,
  Mesh,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  type Vector3,
} from "three";
import { SCALE_FOOT, SCALE_HEIGHT, SCALE_LEAST, SCALE_STEPS } from "./scale.ts";

/** Steps of the price on each side of the gap. */
export const STEPS = 100;
const COLUMNS = STEPS * 2;
export const PLATES = 96;
export const PLATE_SECONDS = 0.4;
/** The way between two plates, in steps of the price. */
export const SPACING = 2.3;
export const SPEED = SPACING / PLATE_SECONDS;
export const DEPTH = PLATES * SPACING;
const TALLEST = 24;
/** Even the smallest amount is a thin sheet of metal. Without it the bare floor would show between the plate and the river. */
const THINNEST = 0.5;

/** One moment: what lies in the book up to each step away from the middle, first the buyers and then the sellers. */
export interface Moment {
  amounts: Float32Array;
  /** The middle between the best buyer and the best seller, in steps. */
  middle: number;
  /** Half of the gap, in steps. */
  gap: number;
}

const heightOf = (amount: number, most: number) =>
  amount > 0 ? Math.max(THINNEST, TALLEST * Math.sqrt(Math.min(1.4, amount / most))) : 0;

/** A step of a plate that somebody looks at. */
export interface Hit {
  isBuyer: boolean;
  /** What lies in the book up to this step. */
  amount: number;
  /** In steps of the price, and seconds since the plate was struck. */
  from: number;
  to: number;
  age: number;
  height: number;
}

export const SHARED = /* glsl */ `
  #define STEPS ${STEPS}
  #define PLATES ${PLATES}
  uniform sampler2D amounts;
  uniform sampler2D moments; // middle, when it was struck, heat, half of the gap
  uniform float now;
  uniform float centre;
  uniform float most;
  uniform vec3 shock; // where, when, how hard

  const float SPEED = ${SPEED.toFixed(4)};
  const float TALLEST = ${TALLEST.toFixed(1)};

  float heightOf(float amount) { return amount > 0.0 ? max(${THINNEST.toFixed(1)}, TALLEST * sqrt(min(amount / most, 1.4))) : 0.0; }

  /** A blow runs through the metal in a ring. */
  float blow(vec2 at) {
    float since = now - shock.y;
    if (since < 0.0 || since > 3.0) return 0.0;
    float away = length(at - vec2(shock.x, 2.0));
    float ring = away - since * 105.0;
    return shock.z * 5.0 * exp(-ring * ring / 90.0) * exp(-away / 95.0);
  }

  vec3 skyAt(vec2 screen) {
    float up = screen.y;
    vec3 low = vec3(0.000, 0.085, 0.046);
    vec3 high = vec3(0.000, 0.022, 0.015);
    vec3 glow = vec3(0.012, 0.400, 0.185);
    float light = exp(-pow((screen.x - 0.56) * 2.7, 2.0) - pow((up - 0.56) * 4.2, 2.0));
    return mix(low, high, smoothstep(0.40, 1.0, up)) + glow * light * 0.62;
  }

  /** The room that the metal mirrors: a green hall with long lamps. */
  vec3 hall(vec3 way) {
    vec3 light = mix(vec3(0.004, 0.030, 0.018), vec3(0.020, 0.260, 0.150), smoothstep(-0.5, 0.7, way.y));
    float lampBehind = smoothstep(0.10, 0.34, way.y) * (1.0 - smoothstep(0.52, 0.80, way.y)) * smoothstep(0.15, -0.35, way.z);
    light += vec3(1.0, 0.90, 0.74) * lampBehind * 0.95;
    float lampLeft = smoothstep(-0.55, -0.80, way.x) * smoothstep(-0.25, 0.25, way.y);
    light += vec3(1.0, 0.86, 0.66) * lampLeft * 1.7;
    float lampRight = smoothstep(0.55, 0.80, way.x) * smoothstep(-0.25, 0.25, way.y);
    light += vec3(0.78, 0.92, 1.0) * lampRight * 1.7;
    float lampInFront = smoothstep(0.35, 0.8, way.z) * smoothstep(-0.62, -0.22, way.y) * (1.0 - smoothstep(0.0, 0.3, way.y));
    light += vec3(1.0, 0.97, 0.90) * lampInFront * 0.80;
    return light;
  }`;

const VERTEX = /* glsl */ `
  ${SHARED}
  attribute vec4 corner; // along the step, up, back, which face
  attribute float column;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec3 vFace;   // along, below the upper edge, above the lower edge
  varying float vSteel;
  varying float vHeat;
  varying float vAge;
  varying float vFromGap;
  varying float vTone;
  varying float vTop;   // its height when it has stopped moving

  void main() {
    vec4 moment = texelFetch(moments, ivec2(gl_InstanceID, 0), 0);
    float age = now - moment.y;
    float step_ = mod(column, float(STEPS));
    float side = column < float(STEPS) ? -1.0 : 1.0;
    float top = heightOf(texelFetch(amounts, ivec2(int(column), gl_InstanceID), 0).r);
    float inner = step_ < 0.5 ? 0.0 : heightOf(texelFetch(amounts, ivec2(int(column) - 1, gl_InstanceID), 0).r);

    // Struck into place: it shoots up, a little too far, and stands.
    float struck = 1.0 - exp(-age * 15.0) * cos(age * 17.0);
    float leaving = smoothstep(float(PLATES) - 14.0, float(PLATES) - 1.0, age / ${PLATE_SECONDS.toFixed(2)});
    float grown = age < 0.0 ? 0.0 : struck * (1.0 - leaving);

    float bottom = corner.w > 1.5 ? inner : 0.0;
    float height = mix(bottom, top, corner.y) * grown;
    float along = corner.w > 1.5 ? step_ : step_ + corner.x;
    vec3 place = vec3(
      moment.x - centre + side * along,
      height,
      -age * SPEED - corner.z * ${(SPACING * 0.66).toFixed(3)}
    );
    place.y += blow(place.xz) * step(0.01, height);
    // In the gap and between two equal steps there is nothing to draw.
    if (top - bottom < 0.02) place.y = -50.0;

    vNormal = corner.w < 0.5 ? vec3(0.0, 0.0, 1.0) : corner.w < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(-side, 0.0, 0.0);
    vWorld = place;
    vFace = vec3(corner.x, top * grown - height, height);
    vSteel = side * 0.5 + 0.5;
    vTop = top;
    vHeat = moment.z;
    vAge = age;
    vFromGap = along - moment.w;
    vTone = fract(sin(moment.y * 91.7) * 43758.5);
    gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  ${SHARED}
  const float SCALE_STEPS = ${SCALE_STEPS.toFixed(1)};
  const float SCALE_HEIGHT = ${SCALE_HEIGHT.toFixed(2)};
  const float SCALE_FOOT = ${SCALE_FOOT.toFixed(2)};
  uniform sampler2D scale;
  uniform float scaleAt;
  uniform vec3 written; // the prices on the scale: where one of them is, how far to the next, half of its width
  uniform vec4 hidden;  // from and to where nothing can be written, twice
  uniform vec4 lit; // from, to, how bright, how old the plate is
  uniform vec2 screen;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec3 vFace;
  varying float vSteel;
  varying float vHeat;
  varying float vAge;
  varying float vFromGap;
  varying float vTone;
  varying float vTop;

  float chance(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
  float grain(vec2 at) {
    vec2 cell = floor(at); vec2 f = fract(at); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(chance(cell), chance(cell + vec2(1, 0)), f.x), mix(chance(cell + vec2(0, 1)), chance(cell + vec2(1, 1)), f.x), f.y);
  }

  /** 1 if the price at this place can be read as a whole, 0 if a part of it would be missing. */
  float isWhole(float x) {
    float middle = written.x + floor((x - written.x) / written.y + 0.5) * written.y;
    vec2 room = max(hidden.xz - middle, middle - hidden.yw) - written.z;
    return smoothstep(0.2, 1.0, min(room.x, room.y));
  }

  void main() {
    vec3 toEye = normalize(cameraPosition - vWorld);
    bool isFront = vNormal.z > 0.5;
    bool isTop = vNormal.y > 0.5;
    float far = smoothstep(20.0, 170.0, -vWorld.z);

    // Rolled metal has fine lines along the plate, and no two plates lie exactly alike.
    float lines = (grain(vec2(vWorld.x * 0.35 + vTone * 90.0, vWorld.y * 26.0 + vTone * 30.0)) - 0.5) * (1.0 - far);
    vec3 normal = vNormal;
    if (isFront) normal += vec3(0.02 * (vTone - 0.5), lines * 0.085 + (vTone - 0.5) * 0.10, 0.0);
    if (isTop) normal += vec3(0.05 * sin(vWorld.x * 0.06 + vTone * 2.0), 0.0, (vTone - 0.5) * 0.16 + 0.05 * sin(vWorld.x * 0.045 + vTone * 6.0));
    // The upper edge is rounded and catches the lamps.
    float rim = isFront ? 1.0 - smoothstep(0.0, 0.42, vFace.y) : 0.0;
    normal += vec3(0.0, 1.3, 0.0) * rim;
    normal = normalize(normal);

    vec3 mirrored = hall(reflect(-toEye, normal));
    float flat_ = 1.0 - max(dot(normal, toEye), 0.0);
    float edge = flat_ * flat_ * flat_ * flat_ * flat_;
    vec3 copper = vec3(1.000, 0.260, 0.085);
    vec3 steel = vec3(0.420, 0.640, 0.920);
    vec3 metal = mix(copper, steel, vSteel);
    metal = mix(metal, vec3(1.0), edge * 0.12);
    // Long soft bands of light lie on the walls and wander with the eye.
    float band = 0.5 + 0.5 * sin(vWorld.x * 0.055 + vWorld.y * 0.10 + cameraPosition.x * 0.09 + vTone * 0.5);
    vec3 color = metal * mirrored;
    color += metal * (isTop ? 0.16 : isFront ? 0.05 + 0.34 * band * band * band : 0.16 + 0.20 * band);
    color += mix(vec3(1.0, 0.50, 0.20), vec3(0.75, 0.92, 1.0), vSteel) * rim * (1.0 - far) * 0.60;

    // Deep between the plates it is dark.
    if (isFront) color *= mix(0.16, 1.0, exp(-vFace.y * (vAge < 0.5 ? 0.016 : 0.20)));

    // The melted metal in the gap shines onto the walls beside it.
    float near_ = exp(-max(vFromGap, 0.0) * 0.13) * exp(-vFace.z * 0.075) * exp(-vAge * 0.035);
    // It colours them and never adds up to white, so that the coin stays the brightest thing there.
    float shine = min(near_ * (0.42 + 0.60 * vHeat) * (isTop ? 0.62 : 1.0), 0.88);
    color = mix(color, vec3(1.0, 0.33, 0.035) * (0.30 + 0.75 * dot(color, vec3(0.33))), shine);

    // The price scale is carved into the lower edge of the newest plate.
    if (isFront && vAge < 1.0 && vTop >= ${SCALE_LEAST.toFixed(2)}) {
      vec2 at = vec2((vWorld.x - scaleAt) / SCALE_STEPS, (vFace.z - SCALE_FOOT) / SCALE_HEIGHT);
      if (at.y > 0.0 && at.y < 1.0) {
        // The marks stand below the prices and are always there.
        float shown = at.y * SCALE_HEIGHT < 0.87 ? 1.0 : isWhole(vWorld.x);
        float cut = texture2D(scale, at).r * shown;
        float over = texture2D(scale, at + vec2(0.0, 0.035)).r * shown;
        float under = texture2D(scale, at - vec2(0.0, 0.035)).r * shown;
        color *= 1.0 - 0.80 * cut - 0.12 * cut * max(0.0, 1.0 - over);
        color += metal * max(0.0, over - cut) * 0.55;
        color *= 1.0 - 0.25 * max(0.0, under - cut);
      }
    }

    // The step under the pointer lights up, and a little also what was offered there before.
    float inside = step(lit.x, vWorld.x) * step(vWorld.x, lit.y) * lit.z;
    if (inside > 0.0) color += mix(vec3(0.95, 0.62, 0.20), vec3(0.55, 0.70, 0.78), vSteel) * inside * (0.16 + 0.84 * exp(-abs(vAge - lit.w) * 0.9));

    color = mix(color, skyAt(gl_FragCoord.xy / screen), far * far * 0.94);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Plates {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly uniforms: Record<string, IUniform>;
  readonly #amounts = new Float32Array(COLUMNS * PLATES);
  readonly #moments = new Float32Array(4 * PLATES).fill(-1e6);
  readonly #amountTexture: DataTexture;
  readonly #momentTexture: DataTexture;
  #row = 0;

  constructor(shared: Record<string, IUniform>) {
    this.#amountTexture = new DataTexture(this.#amounts, COLUMNS, PLATES, RedFormat, FloatType, undefined, undefined, undefined, NearestFilter, NearestFilter);
    this.#momentTexture = new DataTexture(this.#moments, PLATES, 1, RGBAFormat, FloatType, undefined, undefined, undefined, NearestFilter, NearestFilter);
    this.uniforms = Object.assign(shared, { amounts: { value: this.#amountTexture }, moments: { value: this.#momentTexture } });
    this.mesh = new Mesh(plate(), new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: this.uniforms, side: 2 }));
    this.mesh.frustumCulled = false;
  }

  /** The newest plate. */
  get front(): number {
    return (this.#row + PLATES - 1) % PLATES;
  }

  strike({ amounts, middle, gap }: Moment, at: number): void {
    this.#amounts.set(amounts, this.#row * COLUMNS);
    this.#moments.set([middle, at, 0, gap], this.#row * 4);
    this.#row = (this.#row + 1) % PLATES;
    this.#amountTexture.needsUpdate = true;
    this.#momentTexture.needsUpdate = true;
  }

  move(placeAt: (at: number) => number): void {
    for (let row = 0; row < PLATES; row += 1) {
      const at = this.#moments[row * 4 + 1]!;
      if (at > -1e5) this.#moments[row * 4] = placeAt(at);
    }
    this.#momentTexture.needsUpdate = true;
  }

  /** The first step that a line of sight meets, from the front to the back. */
  find(eye: Vector3, way: Vector3, now: number, centre: number, most: number): Hit | null {
    for (let back = 0; back < PLATES; back += 1) {
      const row = (this.front + PLATES - back) % PLATES;
      const middle = this.#moments[row * 4]!;
      const gap = this.#moments[row * 4 + 3]!;
      const age = now - this.#moments[row * 4 + 1]!;
      const far = (-age * SPEED - eye.z) / way.z;
      if (age < 0 || far <= 0) continue;
      const height = eye.y + way.y * far;
      if (height < 0) return null;
      const away = eye.x + way.x * far + centre - middle;
      const step = Math.floor(Math.abs(away));
      if (step >= STEPS || Math.abs(away) < gap) continue;
      const isBuyer = away < 0;
      const amount = this.#amounts[row * COLUMNS + (isBuyer ? step : STEPS + step)]!;
      const top = heightOf(amount, most);
      if (height > top) continue;
      const from = isBuyer ? middle - step - 1 : middle + step;
      return { isBuyer, amount, from, to: from + 1, age, height: top };
    }
    return null;
  }

  /** How high the plate of that many seconds ago is at a place. */
  heightAt(place: number, secondsAgo: number, most: number): number {
    const back = Math.min(PLATES - 1, Math.round(secondsAgo / PLATE_SECONDS));
    const row = (this.front + PLATES - back) % PLATES;
    const away = place - this.#moments[row * 4]!;
    const step = Math.min(STEPS - 1, Math.floor(Math.abs(away)));
    return heightOf(this.#amounts[row * COLUMNS + (away < 0 ? step : STEPS + step)]!, most);
  }

  /** How many steps to the left and to the right of the middle the newest plate stays lower than that. */
  lowSteps(least: number, most: number): [left: number, right: number] {
    const count = (first: number) => {
      let step = 0;
      while (step < STEPS && heightOf(this.#amounts[this.front * COLUMNS + first + step]!, most) < least) step += 1;
      return step;
    };
    return [count(0), count(STEPS)];
  }

  /** A trade heats the plate of its moment. */
  heat(at: number, by: number): void {
    for (let back = 0; back < PLATES; back += 1) {
      const row = (this.front + PLATES - back) % PLATES;
      if (this.#moments[row * 4 + 1]! > at) continue;
      this.#moments[row * 4 + 2] = Math.min(1, this.#moments[row * 4 + 2]! + by);
      this.#momentTexture.needsUpdate = true;
      return;
    }
  }
}

/** One plate: for every step of the price its front, its upper side and the wall down to the step before. */
function plate(): InstancedBufferGeometry {
  const corners: number[] = [];
  const columns: number[] = [];
  const index: number[] = [];
  const face = (column: number, points: readonly (readonly number[])[]) => {
    const first = columns.length;
    for (const point of points) {
      corners.push(...point);
      columns.push(column);
    }
    index.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
  };
  for (let column = 0; column < COLUMNS; column += 1) {
    face(column, [[0, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0]]);
    face(column, [[0, 1, 0, 1], [1, 1, 0, 1], [0, 1, 1, 1], [1, 1, 1, 1]]);
    face(column, [[0, 0, 0, 2], [0, 1, 0, 2], [0, 0, 1, 2], [0, 1, 1, 2]]);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.instanceCount = PLATES;
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(columns.length * 3), 3));
  geometry.setAttribute("corner", new BufferAttribute(new Float32Array(corners), 4));
  geometry.setAttribute("column", new BufferAttribute(new Float32Array(columns), 1));
  geometry.setIndex(index);
  return geometry;
}