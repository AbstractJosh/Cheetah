const MARGIN = 24;
const DEFAULT_SIZE = { width: 480, height: 320 };

// Where to open the overlay. `areas` are the usable parts of each screen, main screen first.
function placeOverlay(saved, areas) {
  const gripped = saved && areas.some((area) => (
    // Enough of the top bar must be on a screen to drag the window.
    saved.x + 80 <= area.x + area.width && saved.x + saved.width - 80 >= area.x
    && saved.y >= area.y && saved.y + 40 <= area.y + area.height));
  if (gripped) return saved;
  const [main] = areas;
  const width = Math.min(saved?.width ?? DEFAULT_SIZE.width, main.width - 2 * MARGIN);
  const height = Math.min(saved?.height ?? DEFAULT_SIZE.height, main.height - 2 * MARGIN);
  return { x: main.x + main.width - width - MARGIN, y: main.y + MARGIN, width, height };
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const grown = ({ x, y, width, height }, by) => ({ x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by });
const touch = (a, b) => overlap(grown(a, 1), b) && !overlap(a, b);

// Where a popped-out answer goes: against an edge of the overlay, without covering it or anything in `taken`.
function placeBeside(overlay, { width, height }, area, taken = []) {
  const spots = [
    { x: overlay.x + overlay.width, y: overlay.y },
    { x: overlay.x - width, y: overlay.y },
    { x: overlay.x, y: overlay.y + overlay.height },
    { x: overlay.x, y: overlay.y - height },
  ].map(({ x, y }) => ({
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height,
  }));
  return spots.find((spot) => ![overlay, ...taken].some((other) => overlap(spot, other))) ?? spots[0];
}

// Where a docked answer goes when the overlay changes from `was` to `now`: along with the edge it is on, while that is on the screen.
function follow(bounds, was, now, area, taken) {
  const spot = {
    ...bounds,
    x: bounds.x + now.x - was.x + (bounds.x >= was.x + was.width ? now.width - was.width : 0),
    y: bounds.y + now.y - was.y + (bounds.y >= was.y + was.height ? now.height - was.height : 0),
  };
  const onScreen = spot.x >= area.x && spot.y >= area.y && spot.x + spot.width <= area.x + area.width && spot.y + spot.height <= area.y + area.height;
  return onScreen ? spot : placeBeside(now, bounds, area, taken);
}

// Where a window being dragged lands: next to, or in line with, any edge of `others` that is within `reach`.
function snap(bounds, others, reach) {
  const near = others.filter((other) => overlap(grown(bounds, reach + 1), other));
  const closest = (from, lines) => lines
    .filter((line) => Math.abs(line - from) <= reach)
    .sort((a, b) => Math.abs(a - from) - Math.abs(b - from))[0] ?? from;
  const { x, y, width, height } = bounds;
  return {
    x: closest(x, near.flatMap((other) => [other.x - width, other.x, other.x + other.width - width, other.x + other.width])),
    y: closest(y, near.flatMap((other) => [other.y - height, other.y, other.y + other.height - height, other.y + other.height])),
    width,
    height,
  };
}

// The popped-out answers that touch the overlay, directly or through each other.
function attached(overlay, popouts) {
  const group = [{ bounds: overlay }];
  // The loop also visits what it adds.
  for (const { bounds } of group) group.push(...popouts.filter((popout) => !group.includes(popout) && touch(bounds, popout.bounds)));
  return group.slice(1);
}

module.exports = { attached, follow, placeBeside, placeOverlay, snap };
