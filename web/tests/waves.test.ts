import assert from "node:assert/strict";
import { test } from "node:test";
import { type Hand, Waves } from "../src/scene/waves.ts";

const COLUMNS = 200;
const ROWS = 33;
const EDGE = ROWS - 1;
const RATES = [30, 60, 144, 360];

const at = (waves: Waves, column: number) => waves.shown[EDGE * COLUMNS + column]!;
const most = (waves: Waves) => waves.shown.reduce((sum, height) => Math.max(sum, Math.abs(height)), 0);

function run(seconds: number, hand: (time: number) => Hand, rate = 60, waves = new Waves(COLUMNS, ROWS)): Waves {
  for (let picture = 1; picture <= seconds * rate; picture += 1) waves.move(1 / rate, hand(picture / rate));
  return waves;
}

const resting = (column: number, force = 1, lift = 0.6) => (): Hand => ({ column, row: EDGE, lift, force });
/** It comes, goes over half of the relief, stays for a second and leaves. */
const passing = (time: number): Hand => ({
  column: 50 + 100 * Math.min(1, time),
  row: EDGE,
  lift: 0.6 - 0.9 * Math.min(1, time),
  force: Math.max(0, Math.min(1, time * 2, (2.5 - time) * 2)),
});

test("the waves are the same at 30, 60, 144 and 360 pictures a second", () => {
  for (const seconds of [0.5, 1, 2.5, 4]) {
    const wanted = run(seconds, passing, 360);
    for (const rate of RATES) {
      const waves = run(seconds, passing, rate);
      const away = waves.shown.reduce((sum, height, i) => Math.max(sum, Math.abs(height - wanted.shown[i]!)), 0);
      assert.ok(away < 0.01, `${away} after ${seconds} s at ${rate} pictures a second`);
    }
  }
});

test("the pointer holds the relief where it rests, up or down, and with less force it holds it less", () => {
  const up = run(4, resting(100));
  assert.ok(at(up, 100) > 0.45 && at(up, 100) < 0.6, String(at(up, 100)));
  assert.ok(at(up, 100) > 3 * at(up, 130), `${at(up, 130)} thirty columns away`);
  const down = run(4, resting(100, 1, -0.6));
  assert.ok(Math.abs(at(down, 100) + at(up, 100)) < 1e-6, String(at(down, 100)));
  const weak = run(4, resting(100, 0.1));
  assert.ok(at(weak, 100) > 0.01 && at(weak, 100) < at(up, 100) * 0.8, String(at(weak, 100)));
});

test("when the pointer leaves, waves run out to both sides and everything comes to rest", () => {
  const waves = run(2, resting(100));
  const before = [at(waves, 60), at(waves, 140)];
  let moved = 0;
  for (let picture = 0; picture < 90; picture += 1) {
    run(1 / 60, resting(100, 0), 60, waves);
    moved = Math.max(moved, Math.min(Math.abs(at(waves, 60) - before[0]!), Math.abs(at(waves, 140) - before[1]!)));
  }
  assert.ok(moved > 0.01, `${moved} forty columns away`);
  run(12, resting(100, 0), 60, waves);
  assert.equal(most(waves), 0);
  assert.equal(waves.move(1 / 60, resting(100, 0)()), false);
});

test("however somebody shakes the pointer, the relief stays in its strip", () => {
  const shaking = (time: number): Hand => ({
    column: 100 + 60 * Math.sin(time * 9),
    row: EDGE * Math.abs(Math.cos(time * 7)),
    lift: 0.66 * Math.sign(Math.sin(time * 13)),
    force: Math.round(time * 5) % 2,
  });
  const waves = new Waves(COLUMNS, ROWS);
  for (let picture = 1; picture < 1200; picture += 1) {
    waves.move(1 / 60, shaking(picture / 60));
    assert.ok(most(waves) < 1, `${most(waves)} after ${picture} pictures`);
  }
});
