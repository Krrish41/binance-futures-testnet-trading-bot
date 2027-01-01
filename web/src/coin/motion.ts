/** Movements that look the same on every screen, whether it shows 30 or 360 pictures a second. */

/** The share of the way to a goal that is covered in this time. */
export const covered = (seconds: number, speed: number) => 1 - Math.exp(-seconds * speed);

const STIFFNESS = 8.5;
const DAMPING = 0.86;
const DECAY = STIFFNESS * DAMPING;
const WAVE = STIFFNESS * Math.sqrt(1 - DAMPING * DAMPING);

export interface Swing {
  place: number;
  speed: number;
}

/** A damped spring that pulls towards the goal. This is its exact solution, so the length of a step makes no difference. */
export function swing({ place, speed }: Swing, goal: number, seconds: number): Swing {
  const away = place - goal;
  const fading = Math.exp(-DECAY * seconds);
  const cos = Math.cos(WAVE * seconds);
  const sin = Math.sin(WAVE * seconds) / WAVE;
  return {
    place: goal + fading * (away * cos + (speed + DECAY * away) * sin),
    speed: fading * (speed * cos - (DECAY * speed + STIFFNESS * STIFFNESS * away) * sin),
  };
}

const WINDOW_MS = 2000;
const LONGEST_MS = 500;
const FEWEST_PICTURES = 5;
const SLOW_MS = 24;
const HOPELESS_MS = 120;
const LEAST = 0.6;

/** How many pixels are drawn for one CSS pixel: as many as the screen has, and fewer if the graphics card can't keep up. */
export class Sharpness {
  most = 1;
  /** Even with the fewest pixels it stutters so much that a still picture is better. */
  isHopeless = false;
  #share = 1;
  #usualAtFirst = 0;
  #isDecided = false;
  #spent = 0;
  #times: number[] = [];

  get value(): number {
    return Math.max(LEAST, this.most * this.#share);
  }

  /** The device is slow, so nothing should be drawn that isn't needed. */
  get isSaving(): boolean {
    return this.#share < 1;
  }

  /** Takes the time since the last picture, and returns whether the value has changed. */
  watch(milliseconds: number): boolean {
    if (this.#isDecided) return false;
    this.#spent += Math.min(milliseconds, LONGEST_MS);
    this.#times.push(milliseconds);
    if (this.#spent < WINDOW_MS || this.#times.length < FEWEST_PICTURES) return false;
    // The picture in the middle counts and not the average, because a pause of the browser is no slow picture.
    const usual = this.#times.sort((a, b) => a - b)[this.#times.length >> 1]!;
    this.#spent = 0;
    this.#times = [];
    if (usual <= SLOW_MS) return false;
    if (this.value > LEAST) {
      this.#usualAtFirst ||= usual;
      this.#share *= usual > HOPELESS_MS ? 0 : 0.7;
      return true;
    }
    this.#isDecided = true;
    this.isHopeless = usual > HOPELESS_MS;
    if (this.isHopeless || usual < this.#usualAtFirst * 0.9) return false;
    // Fewer pixels made it no faster, so an energy saver or the screen sets the pace. Then all of them come back.
    this.#share = 1;
    return true;
  }
}
