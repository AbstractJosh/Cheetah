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

module.exports = { placeOverlay };
