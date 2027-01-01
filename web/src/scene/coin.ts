/** An order as a gold coin: two faces, each with its own text, and a smooth, round edge. */
import { BufferAttribute, BufferGeometry, Color, Group, LatheGeometry, Mesh, MeshStandardMaterial, Vector2, type WebGLRenderer } from "three";
import { FaceRelief, type FaceText, type Press } from "./relief.ts";

const THICKNESS = 0.17;
const AROUND = 192;
/** How far the face leans outwards at its edge. Like a shallow bowl it lets one soft light run over the whole coin. */
const BOWL = 0.2;
const GOLD = new Color(1, 0.72, 0.27);

export class Coin {
  readonly group = new Group();
  readonly #reliefs: Record<"front" | "back", FaceRelief>;

  constructor(anisotropy: number) {
    this.#reliefs = { front: new FaceRelief(1024, anisotropy), back: new FaceRelief(1024, anisotropy) };
    const face = ({ patina, normal }: FaceRelief) =>
      new Mesh(disc(), new MeshStandardMaterial({ color: GOLD, map: patina, normalMap: normal, metalness: 1, roughness: 0.3 }));
    const edge = new MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.34 });
    const front = face(this.#reliefs.front);
    const back = face(this.#reliefs.back);
    front.position.z = THICKNESS / 2;
    back.position.z = -THICKNESS / 2;
    back.rotation.y = Math.PI;
    this.group.add(front, back, new Mesh(roundEdge(), edge));
  }

  strike(side: "front" | "back", renderer: WebGLRenderer, press: Press, text: FaceText | null): void {
    this.#reliefs[side].strike(renderer, press, text);
  }
}

function disc(): BufferGeometry {
  const places = [0, 0, 0];
  const normals = [0, 0, 1];
  const uvs = [0.5, 0.5];
  const index: number[] = [];
  for (let step = 0; step <= AROUND; step += 1) {
    const angle = (step / AROUND) * Math.PI * 2;
    places.push(Math.cos(angle), Math.sin(angle), 0);
    normals.push(-Math.cos(angle) * BOWL, -Math.sin(angle) * BOWL, 1);
    uvs.push(0.5 + Math.cos(angle) / 2, 0.5 + Math.sin(angle) / 2);
    if (step > 0) index.push(0, step, step + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(places), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(index);
  return geometry;
}

function roundEdge(): BufferGeometry {
  const half = THICKNESS / 2;
  const outline = Array.from({ length: 13 }, (_, step) => {
    const angle = (step / 12 - 0.5) * Math.PI;
    return new Vector2(1 + 0.022 * Math.cos(angle), half * Math.sin(angle));
  });
  return new LatheGeometry(outline, AROUND).rotateX(Math.PI / 2);
}
