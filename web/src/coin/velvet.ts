/** The lining of the tray: velvet with a lamp at the top left, round recesses and the shadows of the coins. */
import { Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, Vector4 } from "three";

export const MOST_SPOTS = 14;

const VERTEX = /* glsl */ `
  varying vec2 vPage;
  uniform vec2 view;
  uniform float scrolled;
  void main() {
    // One unit is one CSS pixel. vPage counts from the top left corner of the page, like the browser does.
    vPage = vec2(uv.x * view.x, (1.0 - uv.y) * view.y + scrolled);
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  #define SPOTS ${MOST_SPOTS}
  varying vec2 vPage;
  uniform vec2 view;
  uniform vec2 lamp;
  uniform float scrolled;
  uniform vec4 recesses[SPOTS]; // centre, radius, strength
  uniform vec4 shadows[SPOTS];  // centre, half width, half height
  uniform vec3 shades[SPOTS];   // softness, strength, 0 for a disc to 1 for a band

  float chance(vec2 at) {
    vec3 p = fract(vec3(at.xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float clouds(vec2 at) {
    vec2 cell = floor(at); vec2 f = fract(at); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(chance(cell), chance(cell + vec2(1, 0)), f.x), mix(chance(cell + vec2(0, 1)), chance(cell + vec2(1, 1)), f.x), f.y);
  }

  void main() {
    vec2 screen = vec2(vPage.x, vPage.y - scrolled);
    // The pile lies in different directions where a hand has stroked it.
    float stroked = clouds(vPage * vec2(0.0016, 0.0042)) * 0.6 + clouds(vPage * vec2(0.006, 0.0023) + 7.0) * 0.4;
    float pile = clouds(vPage * vec2(0.55, 0.9)) * 0.5 + chance(floor(vPage)) * 0.5;
    float light = 1.0 - smoothstep(0.0, 1.25, distance(screen / view.y, lamp / view.y));
    float shade = 0.34 + 0.78 * light * light;
    shade *= 0.84 + 0.34 * stroked;
    shade *= 0.93 + 0.14 * pile;

    for (int i = 0; i < SPOTS; i++) {
      vec4 recess = recesses[i];
      if (recess.w <= 0.0) continue;
      vec2 from = vPage - recess.xy;
      float away = length(from) - recess.z;
      if (away > 6.0) continue;
      vec2 towards = from / max(length(from), 1.0);
      // The wall on the side of the lamp throws its shadow into the recess, the opposite lip catches the light.
      float facing = dot(towards, normalize(vec2(-0.6, -0.8)));
      float inside = 1.0 - smoothstep(-1.0, 0.5, away);
      float wall = smoothstep(-recess.z * 0.34, 0.0, away);
      shade *= mix(1.0, 0.62 - 0.34 * wall * (0.5 + 0.5 * facing), inside * recess.w);
      float lip = smoothstep(-2.5, -0.5, away) * (1.0 - smoothstep(0.0, 2.5, away));
      shade += lip * max(0.0, -facing) * 0.5 * recess.w;
    }

    for (int i = 0; i < SPOTS; i++) {
      vec3 look = shades[i];
      if (look.y <= 0.0) continue;
      vec2 from = vPage - shadows[i].xy;
      vec2 size = max(shadows[i].zw, vec2(1.0));
      float disc = (length(from / size) - 1.0) * min(size.x, size.y);
      vec2 over = abs(from) - size;
      float band = length(max(over, 0.0)) + min(max(over.x, over.y), 0.0);
      float away = mix(disc, band, look.z);
      shade *= 1.0 - look.y * (1.0 - smoothstep(-look.x, look.x, away));
    }

    vec3 deep = vec3(0.020, 0.0016, 0.0046);
    vec3 cloth = vec3(0.150, 0.0085, 0.0270);
    vec3 tip = vec3(0.330, 0.0420, 0.0780);
    vec3 color = mix(deep, cloth, clamp(shade, 0.0, 1.0));
    color = mix(color, tip, smoothstep(0.72, 1.7, shade));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }`;

export class Velvet {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly #uniforms = {
    view: { value: new Vector2(1, 1) },
    lamp: { value: new Vector2() },
    scrolled: { value: 0 },
    recesses: { value: Array.from({ length: MOST_SPOTS }, () => new Vector4()) },
    shadows: { value: Array.from({ length: MOST_SPOTS }, () => new Vector4()) },
    shades: { value: Array.from({ length: MOST_SPOTS }, () => new Vector3()) },
  };
  #shadowCount = 0;

  constructor() {
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: this.#uniforms,
      depthWrite: false,
      depthTest: false,
    });
    this.mesh = new Mesh(new PlaneGeometry(2, 2), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  lay(width: number, height: number, scrolled: number, lampX: number, lampY: number): void {
    this.#uniforms.view.value.set(width, height);
    this.#uniforms.scrolled.value = scrolled;
    this.#uniforms.lamp.value.set(lampX, lampY);
    this.#shadowCount = 0;
    for (const shade of this.#uniforms.shades.value) shade.y = 0;
  }

  recess(index: number, x: number, y: number, radius: number): void {
    this.#uniforms.recesses.value[index]?.set(x, y + this.#uniforms.scrolled.value, radius, 1);
  }

  /** Positions are given in the window, in CSS pixels. */
  shadow(x: number, y: number, halfWidth: number, halfHeight: number, softness: number, strength: number, band: number): void {
    if (this.#shadowCount >= MOST_SPOTS) return;
    this.#uniforms.shadows.value[this.#shadowCount]!.set(x, y + this.#uniforms.scrolled.value, halfWidth, halfHeight);
    this.#uniforms.shades.value[this.#shadowCount]!.set(softness, strength, band);
    this.#shadowCount += 1;
  }
}
