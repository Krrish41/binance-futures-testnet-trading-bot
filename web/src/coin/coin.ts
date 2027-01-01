/** The body of a coin: two faces and an edge whose 64 notches are the 64 characters of the signature. */
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshStandardMaterial, type WebGLRenderer } from "three";
import { covered } from "./motion.ts";
import { FaceRelief, type FaceText, type Press } from "./relief.ts";

export const THICKNESS = 0.19;
export const NOTCHES = 64;
const PER_NOTCH = 10;
const AROUND = NOTCHES * PER_NOTCH;
/** Height along the edge, how far it lies inside there, and how much it looks up or down. */
const ROWS = [
  [-0.44, 0.24, -1],
  [-0.5, 0.03, -1],
  [-0.5, 0.02, -0.6],
  [-0.42, 0, 0],
  [0.42, 0, 0],
  [0.5, 0.02, 0.6],
  [0.5, 0.03, 1],
  [0.44, 0.24, 1],
] as const;

const BRASS = new Color(0.86, 0.6, 0.24);
const SILVER = new Color(0.84, 0.87, 0.89);
const EDGE = new Color(0.82, 0.55, 0.22);

export interface Shape {
  /** 0 is a closed edge, 1 is the edge unrolled to a straight band. */
  unrolled: number;
  /** How much is cut off, for an order whose quantity lies between two steps. */
  clipped: number;
}

export class Coin {
  readonly group = new Group();
  readonly #front: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly #back: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly #edge: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly #frontRelief: FaceRelief;
  readonly #backRelief: FaceRelief;
  readonly #depths = new Float32Array(NOTCHES);
  readonly #wanted = new Float32Array(NOTCHES);
  #shape: Shape = { unrolled: 0, clipped: 0 };
  #stale = true;

  constructor(detail: number, anisotropy: number) {
    this.#frontRelief = new FaceRelief(detail, anisotropy);
    this.#backRelief = new FaceRelief(detail, anisotropy);
    this.#front = new Mesh(faceGeometry(), faceMaterial(this.#frontRelief, BRASS));
    this.#back = new Mesh(faceGeometry(), faceMaterial(this.#backRelief, SILVER));
    this.#front.position.z = THICKNESS / 2;
    this.#back.position.z = -THICKNESS / 2;
    this.#back.rotation.y = Math.PI;
    this.#edge = new Mesh(
      edgeGeometry(),
      new MeshStandardMaterial({ color: EDGE, metalness: 1, roughness: 0.32, vertexColors: true, side: DoubleSide }),
    );
    this.group.add(this.#front, this.#back, this.#edge);
  }

  strike(renderer: WebGLRenderer, press: Press, buy: FaceText, sell: FaceText): void {
    this.#frontRelief.strike(renderer, press, buy);
    this.#backRelief.strike(renderer, press, sell);
  }

  forgetFaces(): void {
    this.#frontRelief.forget();
    this.#backRelief.forget();
  }

  /** Shifts the picture on both faces, as when the blank lies askew in the press. */
  set offCentre(share: number) {
    for (const relief of [this.#frontRelief, this.#backRelief]) {
      for (const texture of [relief.normal, relief.patina]) texture.offset.set(-0.2 * share, 0.13 * share);
    }
  }

  /** Without a signature the edge stays smooth. */
  mill(signature: string | null): void {
    for (let i = 0; i < NOTCHES; i += 1) {
      this.#wanted[i] = signature ? 0.16 + (0.84 * Number.parseInt(signature[i]!, 16)) / 15 : 0;
    }
  }

  millAtOnce(signature: string | null): void {
    this.mill(signature);
    this.#depths.set(this.#wanted);
    this.#stale = true;
  }

  /** Moves the notches towards their new depth. Returns whether something still moves. */
  settle(seconds: number): boolean {
    const share = covered(seconds, 11);
    let moving = false;
    for (let i = 0; i < NOTCHES; i += 1) {
      const rest = this.#wanted[i]! - this.#depths[i]!;
      if (rest === 0) continue;
      this.#depths[i] = Math.abs(rest) < 0.004 ? this.#wanted[i]! : this.#depths[i]! + rest * share;
      moving = true;
    }
    this.#stale ||= moving;
    return moving;
  }

  shape(next: Shape): void {
    if (next.unrolled === this.#shape.unrolled && next.clipped === this.#shape.clipped && !this.#stale) return;
    const isCut = next.clipped !== this.#shape.clipped;
    this.#shape = { ...next };
    this.#stale = false;
    bendEdge(this.#edge.geometry, this.#depths, next);
    for (const face of [this.#front, this.#back]) {
      if (isCut) cutFace(face.geometry, next.clipped, face === this.#back);
      // The faces are seen from the side when the edge comes off, and make room for it.
      const size = Math.max(0.001, 1 - next.unrolled * 7);
      face.visible = size > 0.01;
      face.scale.set(size, size, 1);
    }
  }

  dispose(): void {
    this.#frontRelief.dispose();
    this.#backRelief.dispose();
    for (const mesh of [this.#front, this.#back, this.#edge]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

function faceMaterial(relief: FaceRelief, color: Color): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color,
    map: relief.patina,
    normalMap: relief.normal,
    metalness: 1,
    roughness: 0.27,
  });
  return material;
}

const FACE_RINGS = [0, 0.25, 0.5, 0.7, 0.85, 0.95, 0.98, 1];
const FACE_AROUND = 192;

function faceGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  const count = FACE_RINGS.length * (FACE_AROUND + 1);
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(count * 2), 2));
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) normals[i * 3 + 2] = 1;
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setIndex(grid(FACE_RINGS.length, FACE_AROUND + 1, false));
  cutFace(geometry, 0, false);
  return geometry;
}

function grid(rows: number, columns: number, turned: boolean): number[] {
  const index: number[] = [];
  for (let row = 0; row < rows - 1; row += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column;
      const b = a + columns;
      if (turned) index.push(a, a + 1, b, b, a + 1, b + 1);
      else index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return index;
}

/** A second circle bites into the coin, as when the punch overlaps the hole of the coin before. */
const BITE = { angle: -0.62, distance: 1.12, radius: 0.5 };

function radiusAt(angle: number, clipped: number): number {
  if (clipped <= 0) return 1;
  const along = Math.cos(angle - BITE.angle) * BITE.distance;
  const inside = along * along - (BITE.distance * BITE.distance - BITE.radius * BITE.radius);
  if (along <= 0 || inside <= 0) return 1;
  const bitten = Math.min(1, along - Math.sqrt(inside));
  return 1 - (1 - bitten) * clipped;
}

function cutFace(geometry: BufferGeometry, clipped: number, mirrored: boolean): void {
  const position = geometry.getAttribute("position") as BufferAttribute;
  const uv = geometry.getAttribute("uv") as BufferAttribute;
  let i = 0;
  for (const ring of FACE_RINGS) {
    for (let step = 0; step <= FACE_AROUND; step += 1) {
      const angle = (step / FACE_AROUND) * Math.PI * 2;
      const radius = ring * radiusAt(mirrored ? Math.PI - angle : angle, clipped);
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      position.setXYZ(i, x, y, ring === 1 ? -0.02 : 0);
      uv.setXY(i, x / 2 + 0.5, y / 2 + 0.5);
      i += 1;
    }
  }
  position.needsUpdate = true;
  uv.needsUpdate = true;
}

function edgeGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  const count = ROWS.length * (AROUND + 1);
  for (const name of ["position", "normal", "color"]) {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(count * 3), 3));
  }
  geometry.setIndex(grid(ROWS.length, AROUND + 1, true));
  return geometry;
}

const NOTCH_WIDTH = (Math.PI * 2) / NOTCHES;
const DEEPEST = NOTCH_WIDTH * 0.62;

/** Places the edge along an arc whose curvature goes from that of the coin to none. Its length stays the same. */
function bendEdge(geometry: BufferGeometry, depths: Float32Array, { unrolled, clipped }: Shape): void {
  const [position, normal, color] = ["position", "normal", "color"].map((name) => geometry.getAttribute(name) as BufferAttribute);
  const places = position!.array;
  const normals = normal!.array;
  const colors = color!.array;
  const curvature = Math.max(1 - unrolled, 1e-4);
  const columns = AROUND + 1;
  // On the closed coin the faces lie here. Two surfaces at the same height would flicker.
  const sunk = 0.05 * Math.max(0, 1 - unrolled * 7);

  for (let column = 0; column < columns; column += 1) {
    const along = (column / AROUND - 0.5) * Math.PI * 2;
    const angle = along * curvature;
    const notch = Math.min(NOTCHES - 1, Math.floor(column / PER_NOTCH));
    const within = (column - notch * PER_NOTCH) / PER_NOTCH;
    const depth = depths[notch]! * DEEPEST;
    const groove = depth * Math.sin(within * Math.PI) ** 2;
    const slope = (depth * Math.PI * Math.sin(within * Math.PI * 2)) / NOTCH_WIDTH;

    const outX = Math.sin(angle);
    const outY = -Math.cos(angle);
    // The same place on the closed coin, because the cut is given by the angle there.
    const radius = clipped > 0 ? 1 - (1 - radiusAt(along - Math.PI / 2, clipped)) * (1 - unrolled) : 1;
    const shrink = radius - 1 - groove;
    const x = Math.sin(angle) / curvature + outX * shrink;
    const y = (1 - Math.cos(angle)) / curvature - (1 - unrolled) + outY * shrink;

    const length = Math.hypot(1, slope);
    const normalX = (outX - outY * slope) / length;
    const normalY = (outY + outX * slope) / length;
    const shade = 1 - 0.86 * (groove / DEEPEST);
    for (let row = 0; row < ROWS.length; row += 1) {
      const [height, inside, lean] = ROWS[row]!;
      const i = (row * columns + column) * 3;
      // The groove runs out towards the inner side, so the top of the unrolled bar ends in a straight line.
      const level = inside > 0.1 ? groove : 0;
      const isTop = Math.abs(lean) === 1;
      places[i] = x - outX * (inside - level);
      places[i + 1] = y - outY * (inside - level);
      places[i + 2] = height * THICKNESS - (isTop ? lean * sunk : 0);
      const flat = 1 - Math.abs(lean);
      normals[i] = normalX * flat;
      normals[i + 1] = normalY * flat;
      normals[i + 2] = lean;
      colors[i] = colors[i + 1] = colors[i + 2] = isTop ? 1 : shade;
    }
  }
  for (const attribute of [position, normal, color]) attribute!.needsUpdate = true;
  geometry.computeBoundingSphere();
}
