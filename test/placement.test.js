const test = require('node:test');
const assert = require('node:assert/strict');
const { placeOverlay } = require('../src/placement');

const main = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 1280, height: 1000 };

test('first time: top right of the main screen', () => {
  assert.deepEqual(placeOverlay(null, [main, second]), { x: 1416, y: 24, width: 480, height: 320 });
});

test('it comes back where it was left, on any screen that is still there', () => {
  const left = { x: 2000, y: 100, width: 500, height: 300 };
  assert.deepEqual(placeOverlay(left, [main, second]), left);
});

test('if that screen is gone, it returns to the main screen at the same size', () => {
  assert.deepEqual(placeOverlay({ x: 2000, y: 100, width: 500, height: 300 }, [main]), { x: 1396, y: 24, width: 500, height: 300 });
});

test('a window whose top bar cannot be reached counts as gone', () => {
  assert.equal(placeOverlay({ x: 100, y: -200, width: 500, height: 300 }, [main]).y, 24);
  assert.equal(placeOverlay({ x: 1900, y: 100, width: 500, height: 300 }, [main]).x, 1396);
});

test('it never opens larger than the screen', () => {
  const placed = placeOverlay({ x: 5000, y: 0, width: 4000, height: 3000 }, [main]);
  assert.deepEqual(placed, { x: 24, y: 24, width: 1872, height: 992 });
});
