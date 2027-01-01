/** The order as a gold coin: two faces with the same text and a milled edge. */
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, type WebGLRenderer } from "three";
import { FaceRelief, type FaceText, type Press } from "./relief.ts";

const THICKNESS = 0.17;
const AROUND = 192;
const NOTCHES = 96;
const GOLD = new Color(1, 0.7, 0.2);

export class Coin {
  readonly group = new Group();
  readonly #relief: FaceRelief;

  constructor(anisotropy: number) {
    this.#relief = new FaceRelief(1024, anisotropy);
    const face = new MeshStandardMaterial({
      color: GOLD,
      map: this.#relief.patina,
      normalMap: this.#relief.normal,
      metalness: 1,
      roughness: 0.24,
    });
    const edge = new MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.3 });
    const front = new Mesh(disc(), face);
    const back = new Mesh(disc(), face);
    front.position.z = THICKNESS / 2;
    back.position.z = -THICKNESS / 2;
    back.rotation.y = Math.PI;
    this.group.add(front, back, new Mesh(milledEdge(), edge));
  }

  strike(renderer: WebGLRenderer, press: Press, text: FaceText): void {
    this.#relief.strike(renderer, press, text);
  }

  forgetFace(): void {
    this.#relief.forget();
  }
}

function disc(): BufferGeometry {
  const places = [0, 0, 0];
  const uvs = [0.5, 0.5];
  const index: number[] = [];
  for (let step = 0; step <= AROUND; step += 1) {
    const angle = (step / AROUND) * Math.PI * 2;
    places.push(Math.cos(angle), Math.sin(angle), 0);
    uvs.push(0.5 + Math.cos(angle) / 2, 0.5 + Math.sin(angle) / 2);
    if (step > 0) index.push(0, step, step + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(places), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(places.length).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(index);
  return geometry;
}

function milledEdge(): BufferGeometry {
  const places: number[] = [];
  const index: number[] = [];
  const steps = NOTCHES * 4;
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    const radius = 1 - (step % 4 === 2 ? 0.022 : step % 4 === 0 ? 0 : 0.011);
    for (const side of [-0.5, 0.5]) places.push(Math.cos(angle) * radius, Math.sin(angle) * radius, side * THICKNESS);
    const a = step * 2;
    if (step < steps) index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(places), 3));
  geometry.setIndex(index);
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}