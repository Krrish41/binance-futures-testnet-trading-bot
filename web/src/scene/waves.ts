/** The skin of the relief. The pointer pulls it along like a string, and where it lets go, waves run out and fade. */

/** It always moves in steps of this length, so it looks the same on every screen. */
const STEP = 1 / 120;
/** In columns a second. */
const SPEED = 46;
const FADES = 1.1;
const RETURNS = 2.4;
/** How far the pointer reaches, in columns and in rows. */
const REACH = { columns: 8, rows: 9 };
const HOLDS = 26;
/** While it holds the relief, it also takes this much of the speed away, or the relief would fall too deep afterwards. */
const BRAKES = 0.6;
/** The outermost columns lie outside of the window and swallow the waves, or they would come back from there. */
const SHORE = 12;
const SWALLOWS = 0.14;
const STILL = 2e-4;

export interface Hand {
  column: number;
  row: number;
  /** Where to: up to 1, or down to -1. */
  lift: number;
  /** From 0, not there, to 1. */
  force: number;
}

export class Waves {
  /** How far each place is lifted, up to 1, or lowered, down to -1. */
  readonly shown: Float32Array;
  readonly #columns: number;
  readonly #rows: number;
  readonly #height: Float32Array;
  readonly #speed: Float32Array;
  /** The heights one step ago, because a fast screen shows several pictures in one step. */
  readonly #before: Float32Array;
  #hand: Hand = { column: 0, row: 0, lift: 0, force: 0 };
  #rest = 0;
  #isStill = true;

  constructor(columns: number, rows: number) {
    this.#columns = columns;
    this.#rows = rows;
    const sheet = () => new Float32Array(columns * rows);
    [this.shown, this.#height, this.#speed, this.#before] = [sheet(), sheet(), sheet(), sheet()];
  }

  /** The pointer goes to this place in this time. Returns whether anything has moved. */
  move(seconds: number, to: Hand): boolean {
    // A pointer that comes from outside begins where it is, and doesn't sweep over the relief from the place where it left.
    const from = this.#hand.force < STILL ? { ...to, force: 0 } : this.#hand;
    this.#hand = to;
    if (seconds <= 0 || (this.#isStill && to.force < STILL)) return false;
    const passed = this.#rest + seconds;
    const steps = Math.floor(passed / STEP);
    for (let step = 1; step <= steps; step += 1) {
      const share = (step * STEP - this.#rest) / seconds;
      const between = (key: keyof Hand) => from[key] + (to[key] - from[key]) * share;
      this.#step();
      this.#pull({ column: between("column"), row: between("row"), lift: between("lift"), force: between("force") });
    }
    this.#rest = passed - steps * STEP;
    const part = this.#rest / STEP;
    let most = to.force;
    for (let i = 0; i < this.shown.length; i += 1) {
      const before = this.#before[i]!;
      this.shown[i] = before + (this.#height[i]! - before) * part;
      most = Math.max(most, Math.abs(this.#height[i]!), Math.abs(before));
    }
    this.#isStill = most < STILL;
    if (this.#isStill) for (const sheet of [this.shown, this.#height, this.#speed, this.#before]) sheet.fill(0);
    return true;
  }

  #step(): void {
    const [columns, rows, height, speed] = [this.#columns, this.#rows, this.#height, this.#speed];
    const pull = (SPEED * STEP) ** 2;
    const returns = (RETURNS * STEP) ** 2;
    const keeps = Math.exp(-FADES * STEP);
    for (let row = 0; row < rows; row += 1) {
      // The first and the last row have only one neighbour and move freely, because the last one is the edge that is seen.
      const nearer = row > 0 ? -columns : 0;
      const further = row < rows - 1 ? columns : 0;
      for (let column = 1; column < columns - 1; column += 1) {
        const i = row * columns + column;
        const here = height[i]!;
        const around = height[i - 1]! + height[i + 1]! + height[i + nearer]! + height[i + further]! - 4 * here;
        const shore = Math.max(0, 1 - Math.min(column, columns - 1 - column) / SHORE);
        speed[i] = (speed[i]! + around * pull - here * returns) * keeps * (1 - SWALLOWS * shore);
      }
    }
    this.#before.set(height);
    for (let i = 0; i < height.length; i += 1) height[i]! += speed[i]!;
  }

  /** Towards a soft hill or a soft hollow at the pointer. */
  #pull({ column, row, lift, force }: Hand): void {
    if (force <= 0) return;
    const from = (middle: number, reach: number, least: number) => Math.max(least, Math.ceil(middle - 3 * reach));
    const until = (middle: number, reach: number, most: number) => Math.min(most, Math.floor(middle + 3 * reach));
    for (let y = from(row, REACH.rows, 0); y <= until(row, REACH.rows, this.#rows - 1); y += 1) {
      for (let x = from(column, REACH.columns, 1); x <= until(column, REACH.columns, this.#columns - 2); x += 1) {
        const near = Math.exp(-(((x - column) / REACH.columns) ** 2 + ((y - row) / REACH.rows) ** 2) / 2);
        const i = y * this.#columns + x;
        const holds = near * force * HOLDS * STEP;
        this.#height[i]! += (lift * near - this.#height[i]!) * holds;
        this.#speed[i]! *= 1 - BRAKES * holds;
      }
    }
  }
}
