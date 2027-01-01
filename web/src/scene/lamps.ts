/** What the coin mirrors: a few large, soft lamps in a warm room, because gold in a green one looks like brass. */
import { BackSide, BoxGeometry, Color, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, type Texture, type WebGLRenderer } from "three";

export function lampsFor(renderer: WebGLRenderer): Texture {
  const room = new Scene();
  const box = new BoxGeometry();
  const warm = (strength: number) => new Color(1, 0.94, 0.84).multiplyScalar(strength);
  const lamp = (x: number, y: number, z: number, width: number, height: number, strength: number) => {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color: warm(strength) }));
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, 0.1);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
  };
  const walls = new Mesh(box, new MeshBasicMaterial({ color: new Color(0.34, 0.24, 0.12), side: BackSide }));
  walls.scale.setScalar(20);
  room.add(walls);
  lamp(-3, 7, 6, 12, 4, 6);
  lamp(-8, 1, 4, 5, 9, 2.4);
  lamp(8, 2, 5, 3, 9, 2.2);
  lamp(0, -2, 9.6, 9, 5, 0.9);
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(room, 0.04);
  generator.dispose();
  return texture;
}
