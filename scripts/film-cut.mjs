// The demo clip, as data: where the camera is, what hour it is and how wide the lens is, for every second of it.
// Positions are local metres around Downtown (x east, y north, h up), the same frame blender/downtown/ uses.
// scripts/film.mjs draws it.
export const FPS = 60;
export const SECONDS = 24;

const world = (x, y, h) => [7754 + x, h + 1.5, -(5782.5 + y)];
const ease = (k) => k * k * (3 - 2 * k);
/** Monotone cubic through [seconds, value...] rows, at rest at both ends: no overshoot, no kink. */
function curve(rows, s) {
  const n = rows.length;
  if (s <= rows[0][0]) return rows[0].slice(1);
  if (s >= rows[n - 1][0]) return rows[n - 1].slice(1);
  let i = 0;
  while (s > rows[i + 1][0]) i++;
  const h = rows[i + 1][0] - rows[i][0], u = (s - rows[i][0]) / h;
  return rows[i].slice(1).map((_, c) => {
    const v = (k) => rows[k][c + 1], d = (k) => (v(k + 1) - v(k)) / (rows[k + 1][0] - rows[k][0]);
    const m = (k) => { if (k === 0 || k === n - 1) return 0; const a = d(k - 1), b = d(k); return a * b <= 0 ? 0 : (2 * a * b) / (a + b); };
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * v(i) + (u3 - 2 * u2 + u) * h * m(i) + (3 * u2 - 2 * u3) * v(i + 1) + (u3 - u2) * h * m(i + 1);
  });
}

// The same, from metres east and north on the city's own map (as in src/camera/tour.js), for places outside Downtown.
const map = (s, e, n, h, te, tn, th, fov) => [s, e - 7754, n - 5782.5, h, te - 7754, tn - 5782.5, th, fov];

// seconds, camera x y h, target x y h, vertical field of view
const CUTS = {
  wide: [
    [0, 736, -977, 370, -15, 10, 374, 51],
    [2.4, 712, -962, 360, -15, 10, 374, 51],
    [8, 560, -935, 315, -22, 4, 374, 55],
    [14, 380, -960, 290, -25, 0, 374, 56],
    [19.6, 270, -985, 300, -25, 0, 374, 56],
    [23, 235, -990, 305, -330, -60, 374, 56],
    [24, 232, -990, 305, -345, -63, 374, 56],
  ],
  // The other places in the full video (scripts/film-full.py).
  lake: [
    [0, 330, -800, 150, -25, 0, 345, 57],
    [6.5, 215, -790, 120, -25, 0, 350, 59],
  ],
  close: [
    [0, 330, -560, 215, -60, -70, 95, 50],
    [6, 190, -640, 185, -50, -60, 130, 50],
  ],
  sail: [
    map(0, -1890, -40, 95, -1262, -372, 150, 46),
    map(5.5, -1800, 110, 85, -1262, -372, 150, 46),
  ],
  // One picture each, for the README and the link preview.
  hero: [[0, 380, -960, 290, -25, 0, 374, 55]],
  day: [[0, 736, -977, 370, -15, 10, 374, 51]],
  night: [[0, 736, -977, 370, -15, 10, 374, 51]],
  card: [[0, 330, -985, 290, -350, -40, 372, 56]],
  tall: [
    [0, 736, -977, 370, -25, 5, 372, 58],
    [2.4, 712, -962, 360, -25, 5, 372, 58],
    [8, 560, -935, 305, -25, 2, 360, 61],
    [14, 380, -960, 270, -25, 0, 345, 63],
    [19.6, 270, -985, 285, -25, 0, 325, 65],
    [24, 240, -990, 290, -25, 0, 305, 67],
  ],
};
const STILL_HOURS = { hero: 0.7, day: 0.3, night: 0.92, card: 0.72, lake: 0.92, close: 0.3, sail: 0.62 };
// seconds, hour of the slider (0 noon, 1 night)
const HOURS = [[0, 0.3], [5.5, 0.32], [9.5, 0.56], [13, 0.7], [17, 0.86], [20, 0.93], [24, 0.94]];

/** @param {'wide' | 'tall' | 'hero' | 'day' | 'night' | 'card'} cut  @param {number} s seconds
 *  @returns {{ position: number[], target: number[], fov: number, hour: number, clock: number }} */
export function pose(cut, s) {
  const [x, y, h, tx, ty, th, fov] = curve(CUTS[cut], s);
  return { position: world(x, y, h), target: world(tx, ty, th), fov, hour: STILL_HOURS[cut] ?? curve(HOURS, s)[0], clock: 40 + s };
}
