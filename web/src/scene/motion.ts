/** Movements that look the same on every screen, whether it shows 30 or 360 pictures a second. */

/** The share of the way to a goal that is covered in this time. */
export const covered = (seconds: number, speed: number) => 1 - Math.exp(-seconds * speed);

const STIFFNESS = 4.6;
const DAMPING = 0.96;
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

/** One side of the coin belongs to each part of the page: 0 and 2 are the front, 1 is the back. */
export interface Stop {
  /** Where the part begins, in CSS pixels from the top of the page. */
  at: number;
  halfTurns: number;
}

/** How far the coin is turned at this place of the page, in radians. It turns between two parts and rests where one begins. */
export function turnAt(scrolled: number, stops: readonly Stop[]): number {
  const after = stops.findIndex(({ at }) => at > scrolled);
  const to = stops.at(after)!;
  const from = after > 0 ? stops[after - 1]! : to;
  const way = to === from ? 0 : Math.min(1, Math.max(0, ((scrolled - from.at) / (to.at - from.at) - 0.15) / 0.7));
  return (from.halfTurns + (to.halfTurns - from.halfTurns) * way * way * (3 - 2 * way)) * Math.PI;
}

const WINDOW_MS = 2000;
/** A covered window gets one picture a second. That is no slow computer, so such a pause doesn't count. */
const PAUSE_MS = 400;
const FEWEST_PICTURES = 5;
const SLOW_MS = 24;
const VERY_SLOW_MS = 120;
const LEAST = 0.6;

/** How many pixels are drawn for one CSS pixel: as many as the screen has, and fewer if the graphics card can't keep up. */
export class Sharpness {
  most = 1;
  #share = 1;
  #usualAtFirst = 0;
  #isDecided = false;
  #spent = 0;
  #times: number[] = [];

  get value(): number {
    return Math.max(LEAST, this.most * this.#share);
  }

  /** Takes the time since the last picture, and returns whether the value has changed. */
  watch(milliseconds: number): boolean {
    if (this.#isDecided || milliseconds > PAUSE_MS) return false;
    this.#spent += milliseconds;
    this.#times.push(milliseconds);
    if (this.#spent < WINDOW_MS || this.#times.length < FEWEST_PICTURES) return false;
    // The picture in the middle counts and not the average, because a pause of the browser is no slow picture.
    const usual = this.#times.sort((a, b) => a - b)[this.#times.length >> 1]!;
    this.#spent = 0;
    this.#times = [];
    if (usual <= SLOW_MS) return false;
    if (this.value > LEAST) {
      this.#usualAtFirst ||= usual;
      this.#share *= usual > VERY_SLOW_MS ? 0 : 0.7;
      return true;
    }
    this.#isDecided = true;
    if (usual < this.#usualAtFirst * 0.9) return false;
    // Fewer pixels made it no faster, so an energy saver or the screen sets the pace. Then all of them come back.
    this.#share = 1;
    return true;
  }
}
