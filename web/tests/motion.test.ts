import assert from "node:assert/strict";
import { test } from "node:test";
import { Sharpness, type Swing, covered, swing, viewAt } from "../src/scene/motion.ts";

const RATES = [30, 60, 144, 360];

test("the coin turns the same at 30, 60, 144 and 360 pictures a second", () => {
  const after = (rate: number, seconds: number) => {
    let coin: Swing = { place: 0, speed: 3 };
    for (let picture = 0; picture < rate * seconds; picture += 1) coin = swing(coin, Math.PI, 1 / rate);
    return coin.place;
  };
  for (const rate of RATES) {
    assert.ok(Math.abs(after(rate, 0.5) - after(360, 0.5)) < 1e-9, `${rate} pictures a second`);
    assert.ok(Math.abs(after(rate, 6) - Math.PI) < 1e-6, `comes to rest at ${rate} pictures a second`);
  }
});

test("the spring is a spring: its speed is the change of its place", () => {
  const start: Swing = { place: 0.4, speed: -2 };
  const tiny = 1e-6;
  for (const seconds of [0, 0.1, 0.4]) {
    const now = swing(start, 2, seconds);
    const next = swing(start, 2, seconds + tiny);
    assert.ok(Math.abs((next.place - now.place) / tiny - now.speed) < 1e-3);
  }
  const still = swing(start, 2, 0);
  assert.ok(Math.abs(still.place - start.place) < 1e-12 && Math.abs(still.speed - start.speed) < 1e-12);
});

test("coin and relief have one view at the beginning of each part, and move only between two parts", () => {
  const stops = [
    { at: 0, halfTurns: 0, priceAt: 0.75 },
    { at: 900, halfTurns: 1, priceAt: 0.25 },
    { at: 1900, halfTurns: 1, priceAt: 0.5 },
    { at: 2800, halfTurns: 2, priceAt: 0.75 },
  ];
  const views = (...places: number[]) => places.map((place) => viewAt(place, stops));
  const places = [0, 100, 450, 850, 900, 1400, 1900, 2750, 2800, 3500];
  assert.deepEqual(views(...places).map(({ halfTurns }) => halfTurns), [0, 0, 0.5, 1, 1, 1, 1, 2, 2, 2]);
  assert.deepEqual(views(...places).map(({ priceAt }) => priceAt), [0.75, 0.75, 0.5, 0.25, 0.25, 0.375, 0.5, 0.75, 0.75, 0.75]);
  // Safari scrolls a little over the end of the page.
  assert.deepEqual(views(-80), [{ halfTurns: 0, priceAt: 0.75 }]);
  assert.deepEqual(viewAt(300, [{ at: 0, halfTurns: 0, priceAt: 0.5 }]), { halfTurns: 0, priceAt: 0.5 });
  for (let place = 1; place < 3000; place += 1) assert.ok(viewAt(place, stops).halfTurns >= viewAt(place - 1, stops).halfTurns);
});

test("everything else that moves covers the same way in the same time", () => {
  for (const rate of RATES) {
    let place = 0;
    for (let picture = 0; picture < rate; picture += 1) place += (1 - place) * covered(1 / rate, 5);
    assert.ok(Math.abs(place - covered(1, 5)) < 1e-9, `${rate} pictures a second`);
  }
});

/** A scene on a graphics card that needs the time `work` for all pixels, on a screen that waits at least `pause`. */
function sceneAfter(seconds: number, pause: number, work = 0, most = 2): Sharpness {
  const sharpness = new Sharpness();
  sharpness.most = most;
  for (let spent = 0; spent < seconds * 1000; ) {
    const time = Math.max(pause, work * (sharpness.value / most) ** 2);
    sharpness.watch(time);
    spent += time;
  }
  return sharpness;
}

test("no screen loses pixels only because of its rate", () => {
  for (const rate of [60, 144, 360]) assert.equal(sceneAfter(60, 1000 / rate).value, 2);
  // An energy saver shows 30 pictures a second, however few pixels there are.
  assert.equal(sceneAfter(60, 1000 / 30).value, 2);
  assert.equal(sceneAfter(60, 1000 / 30, 0, 1).value, 1);
});

test("a slow graphics card gets fewer pixels", () => {
  const slow = sceneAfter(60, 1000 / 60, 60);
  assert.ok(slow.value < 2 && slow.value >= 0.6, String(slow.value));
});

test("a covered window gets one picture a second, and that costs no pixels", () => {
  assert.equal(sceneAfter(60, 1000).value, 2);
});

test("short hiccups and long pauses cost no pixels", () => {
  for (const rate of [60, 360]) {
    const sharpness = new Sharpness();
    sharpness.most = 2;
    for (let round = 0; round < 10; round += 1) {
      sharpness.watch(4000);
      for (let picture = 0; picture < 5; picture += 1) sharpness.watch(140);
      for (let picture = 0; picture < rate * 2; picture += 1) sharpness.watch(1000 / rate);
    }
    assert.equal(sharpness.value, 2);
  }
});
