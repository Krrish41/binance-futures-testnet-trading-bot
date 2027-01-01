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
const LEGEND = "PLAY MONEY";

/** Writes along the lower half of a circle, and the letters stand upright on it. */
function writeOnCircle(pen: CanvasRenderingContext2D, text: string, radius: number, spacing: number): void {
  const widths = Array.from(text, (letter) => pen.measureText(letter).width + spacing);
  const total = widths.reduce((sum, width) => sum + width, 0);
  let travelled = -total / 2;
  Array.from(text).forEach((letter, index) => {
    const width = widths[index]!;
    pen.save();
    pen.rotate(-(travelled + width / 2) / radius);
    pen.translate(0, radius);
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

/** White is raised metal, black is the field. Without an order the coin has the name of the page. */
function paintFace(canvas: HTMLCanvasElement, face: FaceText | null): void {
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

  // The rim reaches over the end of the face, so there is no second line where the round edge begins.
  pen.lineWidth = 90;
  pen.beginPath();
  pen.arc(0, 0, 510, 0, Math.PI * 2);
  pen.stroke();
  pen.font = `800 50px ${TYPEFACE}`;
  writeOnCircle(pen, LEGEND, 402, 12);

  if (!face) {
    fitText(pen, "TRIAL", -88, 205, 620);
    fitText(pen, "STRIKE", 92, 205, 620);
    return;
  }
  fitText(pen, face.verb, -226, 104, 500);
  fitText(pen, face.quantity, -58, 226, 660);
  fitText(pen, face.unit, 104, 104, 440);
  fitText(pen, face.price, 226, 84, 500);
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

/** The sharp blur gives the walls of the letters, the wide one a soft foot. What is raised shines brighter than the field. */
const FINISH = /* glsl */ `
  uniform sampler2D fine; uniform sampler2D wide; uniform vec2 texel; uniform bool patina; varying vec2 vUv;
  float height(vec2 at) { return texture2D(fine, at).r * 0.85 + texture2D(wide, at).r * 0.15; }
  void main() {
    if (patina) {
      gl_FragColor = vec4(vec3(mix(0.74, 1.0, smoothstep(0.3, 0.7, texture2D(fine, vUv).r))), 1.0);
      return;
    }
    vec2 slope = vec2(
      height(vUv + vec2(texel.x, 0.0)) - height(vUv - vec2(texel.x, 0.0)),
      height(vUv + vec2(0.0, texel.y)) - height(vUv - vec2(0.0, texel.y)));
    vec3 normal = normalize(vec3(-slope * 3.2, 1.0));
    gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
  }`;

export class FaceRelief {
  readonly normal: Texture;
  readonly patina: Texture;

  readonly #canvas = document.createElement("canvas");
  readonly #painted: CanvasTexture;
  readonly #normalTarget: WebGLRenderTarget;
  readonly #patinaTarget: WebGLRenderTarget;
  #written: string | null = null;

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

  strike(renderer: WebGLRenderer, press: Press, face: FaceText | null): void {
    const key = JSON.stringify(face);
    if (key === this.#written) return;
    this.#written = key;
    paintFace(this.#canvas, face);
    this.#painted.needsUpdate = true;
    press.form(renderer, this.#painted, this.#canvas.width, this.#normalTarget, this.#patinaTarget);
  }
}

/** The shaders and the scratch pictures, shared by both faces. */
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
    for (const [target, reach] of [[fine!, 0.0042], [wide!, 0.016]] as const) {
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
