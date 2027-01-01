/** What glows in the gap: the melted metal along the price, a drop for every trade, and the sparks that fly up. */
import {
  AdditiveBlending,
  BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  IcosahedronGeometry,
  type IUniform,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from "three";
import { DEPTH, PLATES, PLATE_SECONDS, SHARED, SPACING } from "./plates.ts";

const HEAT = /* glsl */ `
  /** From white over yellow and orange to dark red. */
  vec3 glowing(float heat) {
    vec3 color = mix(vec3(0.10, 0.004, 0.0), vec3(0.78, 0.035, 0.002), smoothstep(0.0, 0.35, heat));
    color = mix(color, vec3(1.0, 0.270, 0.006), smoothstep(0.30, 0.62, heat));
    color = mix(color, vec3(1.0, 0.640, 0.060), smoothstep(0.60, 0.84, heat));
    return mix(color, vec3(1.0, 0.940, 0.560), smoothstep(0.84, 1.0, heat));
  }`;

const MOMENT_AT = /* glsl */ `
  uniform float front;
  /** The moment that many plates behind the newest one. */
  vec4 momentAt(float back) {
    float row = mod(front - back + float(PLATES) * 2.0, float(PLATES));
    return texelFetch(moments, ivec2(int(row + 0.5), 0), 0);
  }`;

const MOST_DROPS = 220;
const MOST_SPARKS = 1400;
const LONGEST_SPARK = 1.5;

export interface Trade {
  /** In steps, like the middle of a plate. */
  place: number;
  /** In seconds, on the clock of the scene. */
  at: number;
  /** 0 for the smallest trade, 1 for a very large one. */
  size: number;
  isBuy: boolean;
}

export class Melt {
  readonly river: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly drops: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly halos: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly sparks: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly #drop: InstancedBufferAttribute;
  readonly #spark: InstancedBufferAttribute;
  readonly #way: InstancedBufferAttribute;
  #nextDrop = 0;
  #nextSpark = 0;

  constructor(uniforms: Record<string, IUniform>) {
    this.river = new Mesh(
      riverBed(),
      new ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          ${SHARED}
          ${MOMENT_AT}
          attribute vec2 corner;
          varying vec2 vAt; varying float vHeat; varying vec4 vGaps;
          void main() {
            // Where the price has leapt, the metal has run over from the one place to the other.
            float back = float(gl_InstanceID);
            vec4 moment = momentAt(back);
            vec4 newer = back < 0.5 ? moment : momentAt(back - 1.0);
            float age = now - moment.y;
            vGaps = vec4(moment.x - moment.w, moment.x + moment.w, newer.x - newer.w, newer.x + newer.w) - centre;
            float left = min(vGaps.x, vGaps.z) - 1.5;
            float right = max(vGaps.y, vGaps.w) + 1.5;
            vec3 place = vec3(mix(left, right, corner.x), 0.25, -age * SPEED + corner.y * ${SPACING.toFixed(2)});
            vAt = place.xz; vHeat = mix(moment.z, newer.z, corner.y) * exp(-age * 0.06);
            if (age > float(PLATES) * ${PLATE_SECONDS.toFixed(2)} || abs(newer.x - moment.x) > 150.0) place.y = -50.0;
            gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          ${SHARED}
          ${HEAT}
          varying vec2 vAt; varying float vHeat; varying vec4 vGaps;
          float chance(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
          float noise(vec2 at) {
            vec2 cell = floor(at); vec2 f = fract(at); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(chance(cell), chance(cell + vec2(1, 0)), f.x), mix(chance(cell + vec2(0, 1)), chance(cell + vec2(1, 1)), f.x), f.y);
          }
          void main() {
            // It lies still on the ground that moves back, so the pattern is bound to the time of the moment.
            vec2 bed = vec2(vAt.x + mod(centre, 4000.0), vAt.y + now * SPEED) * 0.32;
            float crust = noise(bed + vec2(0.0, sin(now * 0.4) * 0.3)) * 0.6 + noise(bed * 2.7 + 9.0) * 0.4;
            float left = min(vGaps.x, vGaps.z) - 1.5;
            float right = max(vGaps.y, vGaps.w) + 1.5;
            float middle = clamp(min(vAt.x - left, right - vAt.x) / 4.0, 0.0, 1.0);
            float cooled = smoothstep(0.0, 170.0, -vAt.y);
            float heat = clamp(0.54 + 0.26 * vHeat + 0.55 * (crust - 0.5) - 0.30 * cooled, 0.0, 0.83) * (0.45 + 0.55 * smoothstep(0.0, 0.7, middle));
            gl_FragColor = vec4(glowing(heat), smoothstep(0.0, 0.25, middle) * (1.0 - 0.8 * cooled * cooled));
            #include <colorspace_fragment>
          }`,
      }),
    );

    this.#drop = new InstancedBufferAttribute(new Float32Array(MOST_DROPS * 4).fill(-1e6), 4);
    const ball = new IcosahedronGeometry(1, 1);
    const drops = new InstancedBufferGeometry();
    drops.setAttribute("position", ball.getAttribute("position"));
    drops.setAttribute("drop", this.#drop);
    drops.instanceCount = MOST_DROPS;
    this.drops = new Mesh(
      drops,
      new ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          ${SHARED}
          attribute vec4 drop; // place, time, size, buyer or seller
          varying vec3 vNormal; varying float vHeat; varying vec3 vWorld;
          void main() {
            float age = now - drop.y;
            float size = (0.34 + 1.05 * drop.z) * smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(30.0, 38.0, age));
            float hop = abs(sin(min(age * 5.2, 9.4248))) * exp(-age * 2.4) * (2.0 + 5.0 * drop.z);
            vec3 place = position * size + vec3(drop.x - centre, size * 0.7 + 0.3 + hop, -age * SPEED + 1.0);
            place.y += blow(place.xz);
            if (age < 0.0 || age > 38.0) place.y = -50.0;
            vNormal = position; vWorld = place;
            vHeat = 0.50 + 0.38 * exp(-age * 0.22);
            gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          ${SHARED}
          ${HEAT}
          varying vec3 vNormal; varying float vHeat; varying vec3 vWorld;
          void main() {
            float facing = max(dot(normalize(vNormal), normalize(cameraPosition - vWorld)), 0.0);
            gl_FragColor = vec4(glowing(vHeat * (0.60 + 0.55 * facing * facing)), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );

    const square = new PlaneGeometry(2, 2);
    const halos = new InstancedBufferGeometry();
    halos.setIndex(square.getIndex());
    halos.setAttribute("position", square.getAttribute("position"));
    halos.setAttribute("drop", this.#drop);
    halos.instanceCount = MOST_DROPS;
    this.halos = new Mesh(
      halos,
      new ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        vertexShader: /* glsl */ `
          ${SHARED}
          attribute vec4 drop;
          varying vec2 vAt; varying float vLight; varying float vUp;
          void main() {
            float age = now - drop.y;
            float flash = exp(-age * 3.2);
            float size = (2.6 + 7.0 * drop.z) * (1.0 + 2.2 * flash);
            vec4 place = viewMatrix * vec4(drop.x - centre, 1.2, -age * SPEED + 1.0, 1.0);
            place.xyz += vec3(position.xy * size, 1.5);
            vAt = position.xy; vUp = 1.2 + position.y * size;
            vLight = (0.10 + 0.07 * drop.z) * exp(-age * 0.10) + 0.30 * flash;
            if (age < 0.0 || age > 38.0) place = vec4(0.0, 0.0, 10.0, 1.0);
            gl_Position = projectionMatrix * place;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vAt; varying float vLight; varying float vUp;
          void main() {
            float away = length(vAt);
            float soft = max(0.0, 1.0 - away) * smoothstep(-0.4, 2.4, vUp);
            gl_FragColor = vec4(mix(vec3(1.0, 0.16, 0.01), vec3(1.0, 0.62, 0.16), soft * soft) * soft * soft * vLight, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );

    this.#spark = new InstancedBufferAttribute(new Float32Array(MOST_SPARKS * 4).fill(-1e6), 4);
    this.#way = new InstancedBufferAttribute(new Float32Array(MOST_SPARKS * 4), 4);
    const plane = new PlaneGeometry(1, 1);
    const sparks = new InstancedBufferGeometry();
    sparks.setIndex(plane.getIndex());
    sparks.setAttribute("position", plane.getAttribute("position"));
    sparks.setAttribute("spark", this.#spark);
    sparks.setAttribute("way", this.#way);
    sparks.instanceCount = MOST_SPARKS;
    this.sparks = new Mesh(
      sparks,
      new ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        vertexShader: /* glsl */ `
          ${SHARED}
          attribute vec4 spark; // place, time, how long, width
          attribute vec4 way;   // speed in three directions, height at the start
          varying vec2 vAt; varying float vHeat;
          vec3 placeAt(float age) {
            vec3 place = vec3(spark.x - centre, way.w, 1.0) + way.xyz * age + vec3(0.0, -34.0, 0.0) * age * age;
            place.z -= age * SPEED;
            return place;
          }
          void main() {
            float age = now - spark.y;
            float share = age / spark.z;
            vHeat = 1.0 - share;
            vAt = position.xy * 2.0;
            vec3 head = (viewMatrix * vec4(placeAt(age), 1.0)).xyz;
            vec3 tail = (viewMatrix * vec4(placeAt(max(0.0, age - 0.035)), 1.0)).xyz;
            vec2 along = head.xy - tail.xy;
            float length_ = max(length(along), 0.0001);
            along /= length_;
            vec2 across = vec2(-along.y, along.x);
            vec3 place = mix(tail, head, position.y + 0.5);
            place.xy += across * position.x * spark.w + along * position.y * spark.w;
            if (share < 0.0 || share > 1.0) place = vec3(0.0, 0.0, 10.0);
            gl_Position = projectionMatrix * vec4(place, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          ${HEAT}
          varying vec2 vAt; varying float vHeat;
          void main() {
            float soft = 1.0 - smoothstep(0.1, 1.0, abs(vAt.x));
            gl_FragColor = vec4(glowing(0.35 + 0.65 * vHeat) * soft * smoothstep(0.0, 0.3, vHeat) * 1.6, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    for (const mesh of [this.river, this.drops, this.halos, this.sparks]) mesh.frustumCulled = false;
  }

  /** `isNew` is false for trades from before the page was opened. They lie there already. */
  pour({ place, at, size, isBuy }: Trade, isNew: boolean): void {
    this.#drop.setXYZW(this.#nextDrop, place, at, size, isBuy ? 1 : 0);
    this.#nextDrop = (this.#nextDrop + 1) % MOST_DROPS;
    this.#drop.needsUpdate = true;
    if (isNew) this.spray(place, at, Math.round(5 + 40 * size), 16 + 16 * size);
  }

  clear(): void {
    (this.#drop.array as Float32Array).fill(-1e6);
    this.#drop.needsUpdate = true;
  }

  spray(place: number, at: number, count: number, force: number, height = 0.8): void {
    for (let i = 0; i < count; i += 1) {
      const index = this.#nextSpark;
      this.#nextSpark = (this.#nextSpark + 1) % MOST_SPARKS;
      const angle = Math.random() * Math.PI * 2;
      const wide = Math.random() * 0.75 * force;
      this.#spark.setXYZW(index, place, at + Math.random() * 0.05, 0.45 + Math.random() * (LONGEST_SPARK - 0.45), 0.16 + Math.random() * 0.22);
      this.#way.setXYZW(index, Math.cos(angle) * wide, force * (0.7 + Math.random() * 1.1), Math.sin(angle) * wide * 0.6 + 4, height);
    }
    this.#spark.needsUpdate = true;
    this.#way.needsUpdate = true;
  }
}

/** One piece of the river for every plate. */
function riverBed(): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute("corner", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
  geometry.setIndex([0, 2, 1, 1, 2, 3]);
  geometry.instanceCount = PLATES;
  return geometry;
}

/** The floor of the hall. It mirrors a little of the glow, and the light of the lamps behind. */
export function hallFloor(uniforms: Record<string, IUniform>): Mesh<PlaneGeometry, ShaderMaterial> {
  const floor = new Mesh(
    new PlaneGeometry(900, DEPTH + 260),
    new ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        ${SHARED}
        ${MOMENT_AT}
        uniform vec2 screen;
        varying vec3 vWorld;
        void main() {
          vec4 moment = momentAt(0.0);
          vec3 color = vec3(0.000, 0.062, 0.034);
          float infront = max(vWorld.z, 0.0);
          float wide = 5.0 + infront * 0.42;
          float away = (vWorld.x - (moment.x - centre)) / wide;
          color += vec3(1.0, 0.30, 0.03) * exp(-away * away) * exp(-infront * 0.030) * (0.30 + 0.9 * moment.z);
          // The fronts of the newest plate, mirrored and soft.
          float side = smoothstep(-6.0, 6.0, vWorld.x);
          float wall = smoothstep(4.0, 26.0, abs(vWorld.x - (moment.x - centre)));
          color += mix(vec3(0.34, 0.085, 0.020), vec3(0.075, 0.16, 0.20), side) * wall * exp(-infront * 0.060) * 0.55;
          color = mix(color, skyAt(gl_FragCoord.xy / screen), smoothstep(20.0, 170.0, -vWorld.z));
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = -DEPTH / 2 + 60;
  floor.frustumCulled = false;
  return floor;
}

/** The wall of the hall, behind everything. */
export function hallWall(uniforms: Record<string, IUniform>): Mesh<PlaneGeometry, ShaderMaterial> {
  const wall = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.9999, 1.0); }",
      fragmentShader: /* glsl */ `
        ${SHARED}
        uniform vec2 screen;
        float chance(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          // A grain of less than one step, so that the soft light shows no bands.
          gl_FragColor = vec4(skyAt(gl_FragCoord.xy / screen), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (chance(gl_FragCoord.xy) - 0.5) / 170.0;
        }`,
    }),
  );
  wall.renderOrder = -10;
  wall.frustumCulled = false;
  return wall;
}