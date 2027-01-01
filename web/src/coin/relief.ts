/** Strikes the text of an order into a coin face: painted on a canvas, then turned into slopes and patina on the GPU. */
import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  ShaderMaterial,
  type Texture,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

export interface FaceText {
  verb: string;
  quantity: string;
  unit: string;
  price: string;
}

const TYPEFACE = "Besley, Georgia, serif";
const LEGEND_TOP = "PLAY MONEY";
const LEGEND_BOTTOM = "NOT FOR CIRCULATION";

/** Writes along a circle. Angles are measured from the top, letters stand upright on the circle. */
function writeOnCircle(pen: CanvasRenderingContext2D, text: string, radius: number, spacing: number, atBottom: boolean): void {
  const widths = Array.from(text, (letter) => pen.measureText(letter).width + spacing);
  const total = widths.reduce((sum, width) => sum + width, 0);
  let travelled = -total / 2;
  Array.from(text).forEach((letter, index) => {
    const width = widths[index]!;
    const angle = (travelled + width / 2) / radius;
    pen.save();
    pen.rotate(atBottom ? -angle : angle);
    pen.translate(0, atBottom ? radius : -radius);
    pen.fillText(letter, 0, 0);
    pen.restore();
    travelled += width;
  });
}

function fitText(pen: CanvasRenderingContext2D, text: string, y: number, size: number, widest: number, weight = 900): void {
  pen.font = `${weight} ${size}px ${TYPEFACE}`;
  const width = pen.measureText(text).width;
  if (width > widest) pen.font = `${weight} ${(size * widest) / width}px ${TYPEFACE}`;
  pen.fillText(text, 0, y);
}

/** White is raised metal, black is the field. */
function paintFace(canvas: HTMLCanvasElement, face: FaceText): void {
  const pen = canvas.getContext("2d")!;
  const size = canvas.width;
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.fillStyle = "#000";
  pen.fillRect(0, 0, size, size);
  pen.setTransform(size / 1024, 0, 0, size / 1024, size / 2, size / 2);
  pen.fillStyle = "#fff";
  pen.strokeStyle = "#fff";
  pen.textAlign = "center";
  pen.textBaseline = "middle";

  pen.lineWidth = 26;
  pen.beginPath();
  pen.arc(0, 0, 489, 0, Math.PI * 2);
  pen.stroke();
  for (let bead = 0; bead < 112; bead += 1) {
    const angle = (bead / 112) * Math.PI * 2;
    pen.beginPath();
    pen.arc(Math.cos(angle) * 460, Math.sin(angle) * 460, 7.5, 0, Math.PI * 2);
    pen.fill();
  }

  pen.font = `900 62px ${TYPEFACE}`;
  writeOnCircle(pen, LEGEND_TOP, 398, 15, false);
  writeOnCircle(pen, LEGEND_BOTTOM, 398, 9, true);
  for (const sign of [-1, 1]) {
    pen.beginPath();
    pen.arc(sign * 396, -62, 13, 0, Math.PI * 2);
    pen.fill();
  }

  fitText(pen, face.verb, -222, 118, 470);
  fitText(pen, face.quantity, -62, 236, 610);
  fitText(pen, face.unit, 92, 104, 440);
  fitText(pen, face.price, 210, 78, 480);
}

const VERTEX = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

const BLUR = /* glsl */ `
  uniform sampler2D source; uniform vec2 stride; varying vec2 vUv;
  void main() {
    vec4 sum = vec4(0.0); float weights = 0.0;
    for (int i = -8; i <= 8; i++) {
      float x = float(i) / 8.0;
      float weight = exp(-3.0 * x * x);
      sum += texture2D(source, vUv + stride * x) * weight;
      weights += weight;
    }
    gl_FragColor = sum / weights;
  }`;

/** The sharp blur gives the steep walls of the letters, the wide one makes them swell like pressed metal. */
const FINISH = /* glsl */ `
  uniform sampler2D fine; uniform sampler2D wide; uniform vec2 texel; uniform bool patina; varying vec2 vUv;
  float height(vec2 at) { return texture2D(fine, at).r * 0.6 + texture2D(wide, at).r * 0.4; }
  float chance(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  void main() {
    if (patina) {
      float raised = texture2D(fine, vUv).r;
      float around = texture2D(wide, vUv).r;
      float crevice = smoothstep(0.02, 0.4, around) * (1.0 - smoothstep(0.25, 0.85, raised));
      gl_FragColor = vec4(vec3(mix(mix(0.8, 1.0, raised), 0.2, crevice)), 1.0);
      return;
    }
    vec2 slope = vec2(
      height(vUv + vec2(texel.x, 0.0)) - height(vUv - vec2(texel.x, 0.0)),
      height(vUv + vec2(0.0, texel.y)) - height(vUv - vec2(0.0, texel.y)));
    // Metal flows outwards under the press and leaves fine rays. They make the light wander when the coin turns.
    vec2 out_ = vUv - 0.5;
    float ray = chance(floor(atan(out_.y, out_.x) * 260.0)) - 0.5;
    vec2 across = normalize(vec2(-out_.y, out_.x) + 1e-5);
    slope += across * ray * 0.016 * smoothstep(0.02, 0.3, length(out_));
    vec3 normal = normalize(vec3(-slope * 7.5, 1.0));
    gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
  }`;

export class FaceRelief {
  readonly normal: Texture;
  readonly patina: Texture;

  readonly #canvas = document.createElement("canvas");
  readonly #painted: CanvasTexture;
  readonly #normalTarget: WebGLRenderTarget;
  readonly #patinaTarget: WebGLRenderTarget;
  #written = "";

  constructor(size: number, anisotropy: number) {
    this.#canvas.width = size;
    this.#canvas.height = size;
    this.#painted = new CanvasTexture(this.#canvas);
    this.#painted.colorSpace = NoColorSpace;
    const target = () => {
      const made = new WebGLRenderTarget(size, size, {
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
        magFilter: LinearFilter,
      });
      made.texture.anisotropy = anisotropy;
      return made;
    };
    this.#normalTarget = target();
    this.#patinaTarget = target();
    this.normal = this.#normalTarget.texture;
    this.patina = this.#patinaTarget.texture;
  }

  strike(renderer: WebGLRenderer, press: Press, face: FaceText): void {
    const key = JSON.stringify(face);
    if (key === this.#written) return;
    this.#written = key;
    paintFace(this.#canvas, face);
    this.#painted.needsUpdate = true;
    press.form(renderer, this.#painted, this.#canvas.width, this.#normalTarget, this.#patinaTarget);
  }

  /** After the typeface has loaded, the same text looks different. */
  forget(): void {
    this.#written = "";
  }

  dispose(): void {
    this.#painted.dispose();
    this.#normalTarget.dispose();
    this.#patinaTarget.dispose();
  }
}

/** The shaders and the scratch pictures, shared by all coins. */
export class Press {
  readonly #blur = new FullScreenQuad(
    new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: BLUR, uniforms: { source: { value: null }, stride: { value: new Vector2() } } }),
  );
  readonly #finish = new FullScreenQuad(
    new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FINISH,
      uniforms: { fine: { value: null }, wide: { value: null }, texel: { value: new Vector2() }, patina: { value: false } },
    }),
  );
  readonly #scratch = new Map<number, WebGLRenderTarget[]>();

  form(renderer: WebGLRenderer, painted: Texture, size: number, normal: WebGLRenderTarget, patina: WebGLRenderTarget): void {
    const [half, fine, wide] = this.#scratchFor(size);
    const before = renderer.getRenderTarget();
    const blur = (this.#blur.material as ShaderMaterial).uniforms;
    for (const [target, reach] of [[fine!, 0.0034], [wide!, 0.02]] as const) {
      blur["source"]!.value = painted;
      blur["stride"]!.value.set(reach, 0);
      renderer.setRenderTarget(half!);
      this.#blur.render(renderer);
      blur["source"]!.value = half!.texture;
      blur["stride"]!.value.set(0, reach);
      renderer.setRenderTarget(target);
      this.#blur.render(renderer);
    }
    const finish = (this.#finish.material as ShaderMaterial).uniforms;
    finish["fine"]!.value = fine!.texture;
    finish["wide"]!.value = wide!.texture;
    finish["texel"]!.value.set(1.5 / size, 1.5 / size);
    for (const [target, isPatina] of [[normal, false], [patina, true]] as const) {
      finish["patina"]!.value = isPatina;
      renderer.setRenderTarget(target);
      this.#finish.render(renderer);
    }
    renderer.setRenderTarget(before);
  }

  #scratchFor(size: number): WebGLRenderTarget[] {
    let targets = this.#scratch.get(size);
    if (!targets) {
      targets = Array.from({ length: 3 }, () => new WebGLRenderTarget(size, size, { depthBuffer: false }));
      this.#scratch.set(size, targets);
    }
    return targets;
  }
}
