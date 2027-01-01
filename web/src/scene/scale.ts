/** The price scale along the lower edge of the plates: painted on a strip that the plates look into, and carved there. */
import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from "three";

/** How much of the scale is on the strip, in steps of the price. It is painted anew before its end comes into view. */
export const SCALE_STEPS = 320;
const LATEST = 60;
/** Its height on the plates, in the same unit. */
export const SCALE_HEIGHT = 3.6;
export const SCALE_FOOT = 0.7;
export const SCALE_TOP = SCALE_HEIGHT + SCALE_FOOT;
/** A plate has to be that high to carry it. */
export const SCALE_LEAST = SCALE_TOP + 0.6;
const WIDTH = 4096;
const HEIGHT = 96;
const LEAST_STEPS = 15;

export interface PriceScale {
  /** One step in USDT. */
  step: number;
  places: number;
}

export class Scale {
  readonly texture: CanvasTexture;
  /** From one written price to the next, and half the width of one, in steps. */
  every = 1;
  half = 0;
  readonly #canvas = document.createElement("canvas");
  #first = 0;
  #written = "";

  constructor(anisotropy: number) {
    this.#canvas.width = WIDTH;
    this.#canvas.height = HEIGHT;
    this.texture = new CanvasTexture(this.#canvas);
    this.texture.colorSpace = NoColorSpace;
    this.texture.minFilter = LinearMipmapLinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.anisotropy = anisotropy;
  }

  /** Returns where the strip begins, in steps. */
  follow(middle: number, { step, places }: PriceScale): number {
    const key = `${step} ${places}`;
    if (key !== this.#written || Math.abs(middle - (this.#first + SCALE_STEPS / 2)) > LATEST) {
      this.#written = key;
      this.#first = Math.round(middle - SCALE_STEPS / 2);
      this.#paint(step, places);
    }
    return this.#first;
  }

  #paint(step: number, places: number): void {
    const pen = this.#canvas.getContext("2d")!;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, WIDTH, HEIGHT);
    pen.fillStyle = "#fff";
    // From here on the unit is one step of the price, and it points up.
    const across = WIDTH / SCALE_STEPS;
    const up = HEIGHT / SCALE_HEIGHT;
    const every = handy(step * LEAST_STEPS);
    const shown = every >= 1 ? 0 : places;
    this.every = every / step;
    this.half = 0;
    for (let mark = Math.ceil((this.#first * step) / every); mark * every < (this.#first + SCALE_STEPS) * step; mark += 1) {
      const place = (mark * every) / step - this.#first;
      pen.setTransform(across, 0, 0, -up, 0, HEIGHT);
      for (let part = 0; part < 5; part += 1) {
        pen.fillRect(place + (part * every) / step / 5 - 0.07, 0, 0.14, part === 0 ? 0.85 : 0.5);
      }
      pen.setTransform(across / 100, 0, 0, up / 100, place * across, HEIGHT - 1.45 * up);
      pen.font = "800 235px Besley, Georgia, serif";
      pen.textAlign = "center";
      const price = (mark * every).toLocaleString("en-US", { minimumFractionDigits: shown, maximumFractionDigits: shown });
      pen.fillText(price, 0, 0);
      this.half = Math.max(this.half, pen.measureText(price).width / 200);
    }
    this.texture.needsUpdate = true;
  }
}

/** The next round number: 1, 2 or 5 and some zeros. */
function handy(least: number): number {
  const tens = 10 ** Math.floor(Math.log10(least));
  for (const factor of [1, 2, 5]) if (factor * tens >= least) return factor * tens;
  return 10 * tens;
}
