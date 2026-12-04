const { test } = require("node:test");
const assert = require("node:assert/strict");
const { shouldClaimPlayerSwipe, expandedAfterPlayerSwipe } = require("./load-typescript.cjs")("src/lib/playerGestures.ts");
const swipe = (dx, dy, vy = 0, numberActiveTouches = 1) => ({ dx, dy, vy, numberActiveTouches });

test("only deliberate vertical movement in the available direction captures the dock", () => {
  assert.equal(shouldClaimPlayerSwipe(false, swipe(2, -12)), true);
  assert.equal(shouldClaimPlayerSwipe(true, swipe(2, 12)), true);
  for (const gesture of [swipe(0, -3), swipe(60, -30), swipe(0, -60, -1, 2), swipe(NaN, -60)]) {
    assert.equal(shouldClaimPlayerSwipe(false, gesture), false);
  }
  assert.equal(shouldClaimPlayerSwipe(false, swipe(0, 60)), false);
  assert.equal(shouldClaimPlayerSwipe(true, swipe(0, -60)), false);
});

test("distance and deliberate flicks work in both directions including zero-touch release", () => {
  assert.equal(expandedAfterPlayerSwipe(false, swipe(0, -48, 0, 0)), true);
  assert.equal(expandedAfterPlayerSwipe(true, swipe(0, 48, 0, 0)), false);
  assert.equal(expandedAfterPlayerSwipe(false, swipe(0, -20, -0.7, 0)), true);
  assert.equal(expandedAfterPlayerSwipe(true, swipe(0, 20, 0.7, 0)), false);
});

test("short, sideways, opposite, multi-touch and invalid releases leave presentation unchanged", () => {
  for (const [expanded, gesture] of [
    [false, swipe(0, -19, -2, 0)], [true, swipe(0, 30, 0.1, 0)],
    [false, swipe(90, -60, -2, 0)], [false, swipe(0, 60, 1, 0)],
    [true, swipe(0, -60, -1, 0)], [false, swipe(0, -60, -1, 2)],
    [false, swipe(0, NaN)], [true, swipe(Infinity, 60)],
  ]) assert.equal(expandedAfterPlayerSwipe(expanded, gesture), expanded);
});
