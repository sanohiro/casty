// Small alpha masks keep the tab curves and default icon independent of the terminal font.
// Computed lazily on first tab-strip render so single-tab sessions pay zero startup cost.
function mask(width, height, rgb, inside) {
  let cached;
  return {
    width, height,
    get data() {
      if (cached !== undefined) return cached;
      const pixels = Buffer.alloc(width * height * 4);
      const [r, g, b] = rgb;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let coverage = 0;
          for (let sy = 0; sy < 4; sy++)
            for (let sx = 0; sx < 4; sx++)
              coverage += inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4);
          const p = (y * width + x) * 4;
          pixels[p] = r;
          pixels[p + 1] = g;
          pixels[p + 2] = b;
          pixels[p + 3] = Math.round(255 * coverage / 16);
        }
      }
      cached = pixels.toString('base64');
      return cached;
    },
  };
}

// The upper corner flares into the page-side rail, and the lower corner rounds inward.
function tabEdge(x, y) {
  if (y < 2) return true;
  if (y < 9) return Math.hypot(x, y - 9) >= 7;
  if (y <= 20) return x >= 7;
  return Math.hypot(x - 16, y - 20) <= 9;
}

function palette(strip, selected, ink, separator, icon) {
  let railData;
  const rail = {
    width: 1, height: 32,
    get data() {
      if (railData) return railData;
      const border = Buffer.alloc(32 * 4);
      border.fill(Buffer.from([...selected, 255]), 0, 2 * 4);
      border.fill(Buffer.from([...strip, 255]), 29 * 4);
      border.set(selected, 2 * 4);
      border.set(strip, 28 * 4);
      railData = border.toString('base64');
      return railData;
    },
  };
  return {
    base: strip.join(';'), selectedBg: selected.join(';'), ink, rail,
    divider: mask(16, 32, separator, (x, y) => x > 14 && y > 9 && y < 23),
    leftEdge: mask(16, 32, selected, tabEdge),
    rightEdge: mask(16, 32, selected, (x, y) => tabEdge(16 - x, y)),
    globe: mask(24, 24, icon, (x, y) => {
      x -= 12;
      y -= 12;
      const r = Math.hypot(x, y);
      const meridian = Math.hypot(x / 4.8, y / 9.75) <= 1 && Math.hypot(x / 3.1, y / 8.55) >= 1;
      return r <= 9.75 && (r >= 8 || Math.abs(y) < 0.95 || meridian);
    }),
  };
}

export const light = palette([199, 207, 217], [255, 255, 255], '33;46;61', [156, 166, 178], [104, 104, 104]);
export const dark = palette([32, 33, 36], [53, 54, 58], '232;234;237', [95, 99, 104], [189, 193, 198]);
