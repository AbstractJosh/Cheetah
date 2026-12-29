const test = require('node:test');
const assert = require('node:assert/strict');
const { attached, follow, placeBeside, placeOverlay, snap } = require('../src/placement');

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

const overlay = { x: 700, y: 300, width: 480, height: 320 };
const size = { width: 400, height: 300 };

test('a popped-out answer goes against the right edge of the overlay', () => {
  assert.deepEqual(placeBeside(overlay, size, main), { x: 1180, y: 300, ...size });
});

test('with no room on the right, it goes to the left', () => {
  assert.deepEqual(placeBeside({ ...overlay, x: 1416, y: 24 }, size, main), { x: 1016, y: 24, ...size });
});

test('it does not cover answers that were popped out before', () => {
  const taken = [];
  for (let i = 0; i < 4; i++) taken.push(placeBeside(overlay, size, main, taken));
  assert.deepEqual(taken.map(({ x, y }) => [x, y]), [[1180, 300], [300, 300], [700, 620], [700, 0]]);
});

test('it is always on the screen, even when nothing is free', () => {
  assert.deepEqual(placeBeside(main, size, main), { x: 1520, y: 0, ...size });
  assert.equal(placeBeside({ ...overlay, y: 900 }, size, main).y, 740);
});

const at = (x, y) => ({ x, y, ...size });

test('a docked answer keeps its spot when the overlay moves or changes size', () => {
  const moved = { ...overlay, x: 650, y: 340 };
  assert.deepEqual(follow(at(1180, 350), overlay, moved, main), at(1130, 390));
  const larger = { x: 650, y: 300, width: 580, height: 370 }; // 50 more on the left, right and bottom
  assert.deepEqual(follow(at(1180, 350), overlay, larger, main), at(1230, 350));
  assert.deepEqual(follow(at(300, 350), overlay, larger, main), at(250, 350));
  assert.deepEqual(follow(at(700, 620), overlay, larger, main), at(650, 670));
});

test('a docked answer that would leave the screen goes to another edge', () => {
  const moved = { ...overlay, x: 390 };
  assert.deepEqual(follow(at(300, 300), overlay, moved, main), at(870, 300));
  assert.deepEqual(follow(at(300, 300), overlay, moved, main, [at(870, 300)]), at(390, 620));
});

test('a dragged answer snaps to nearby edges, sideways and up and down', () => {
  assert.deepEqual(snap(at(1190, 310), [overlay], 20), at(1180, 300)); // against the right edge, tops in line
  assert.deepEqual(snap(at(290, 325), [overlay], 20), at(300, 320)); // against the left edge, bottoms in line
  assert.deepEqual(snap(at(710, 630), [overlay], 20), at(700, 620)); // underneath, left edges in line
  assert.deepEqual(snap(at(1190, 420), [overlay], 20), at(1180, 420)); // only the near edge counts
});

test('it does not snap from further away than the setting, or when that is 0', () => {
  assert.deepEqual(snap(at(1201, 310), [overlay], 20), at(1201, 310));
  assert.deepEqual(snap(at(1201, 310), [overlay], 21), at(1180, 300));
  assert.deepEqual(snap(at(1181, 301), [overlay], 0), at(1181, 301));
});

test('it snaps to other answers too, and the closest edge wins', () => {
  assert.deepEqual(snap(at(1585, 300), [overlay, at(1180, 300)], 20), at(1580, 300));
  assert.equal(snap(at(1190, 300), [overlay, { ...at(700, 620), width: 492 }], 20).x, 1192);
});

test('answers that touch the overlay, directly or through each other, belong to it', () => {
  const [beside, further, loose, covering] = [at(1180, 350), at(1580, 350), at(100, 700), at(900, 400)].map((bounds) => ({ bounds }));
  assert.deepEqual(attached(overlay, [further, loose, covering, beside]), [beside, further]);
});
