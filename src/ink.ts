// Quiet handwriting cleanup for the Rough note. Every stroke is DRAWN a little tidier than it was written: the
// shake is smoothed out, nearly straight lines are pulled straight, the thickness is even and gets thinner for
// small writing (so the loops of 6, 8 and 9 stay open). It never guesses which digit it is, and it never moves the
// writing. The saved strokes stay exactly as the kid wrote them: this only changes how they are painted.
//
// All lengths here are in thousandths of the page width ("units": the page is 682 px wide on the iPad in
// landscape, so 1 unit is about 0.7 px).
import type { Stroke } from '../netlify/functions/_scratch';

export type Pt = [number, number];
/** How one stroke is drawn: its line (or a dot) and its thickness. */
export interface Ink { pts: Pt[]; w: number; dot: boolean }

export const DEFAULT_SIZE = 50; // writing height assumed until some has been seen
const FULL = 0.95; // pen thickness used for normal-size writing
const LOOPS = 8.5; // the line is never thicker than 1/8.5 of the writing height…
const FLOOR = 0.5; // …but never thinner than half the chosen pen
const SHAKE = 0.072; // smoothing distance, as a share of the writing height
const CORNER = 1.25; // a turn sharper than this (radians) is a corner: 7, 4, <, > keep theirs
const BOW = 0.06; // a line that bows less than this share of its length counts as straight (brackets bow more)
const MAX_SHIFT = 6; // a line is never pulled further than this (4 px on the iPad)
const BIGGEST = 180; // taller strokes are drawings, not writing
const LEVEL = 0.2; // a line steeper than this (about 11 degrees) is not a level line
const SNAP_BOW = 0.1; // a level line that bows less than this may still be pulled onto the grid
const DOT = 4; // anything smaller is a dot (decimal point, ÷)

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const points = (s: Stroke): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < s.p.length; i += 3) out.push([s.p[i] * 1000, s.p[i + 1] * 1000]);
  return out;
};
const box = (p: Pt[]) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { w: x1 - x0, h: y1 - y0, x0, x1, y0, y1 };
};

/** Evenly spaced points (1 unit apart) along the line; the first and last points are kept. */
function even(p: Pt[]): Pt[] {
  const out: Pt[] = [p[0]];
  let need = 1; // distance left to the next point
  for (let i = 1; i < p.length; i++) {
    const d = dist(p[i - 1], p[i]);
    let at = need;
    for (; at <= d; at += 1) out.push([p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * at) / d, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * at) / d]);
    need = at - d;
  }
  const last = p[p.length - 1];
  if (out.length > 1 && dist(out[out.length - 1], last) < 0.5) out[out.length - 1] = last;
  else out.push(last);
  return out;
}

/** Averages each point with its neighbours along the line, inside each stretch between two cuts; the cuts stay put. */
function blur(q: Pt[], sigma: number, cuts: number[]): Pt[] {
  const reach = Math.ceil(sigma * 2.5);
  const g = Array.from({ length: reach + 1 }, (_, j) => Math.exp((-j * j) / (2 * sigma * sigma)));
  const out = q.slice();
  for (let c = 1; c < cuts.length; c++) {
    const lo = cuts[c - 1], hi = cuts[c];
    for (let i = lo + 1; i < hi; i++) {
      const r = Math.min(reach, i - lo, hi - i);
      let x = 0, y = 0, sum = 0;
      for (let j = -r; j <= r; j++) {
        const k = g[Math.abs(j)];
        x += q[i + j][0] * k;
        y += q[i + j][1] * k;
        sum += k;
      }
      out[i] = [x / sum, y / sum];
    }
  }
  return out;
}

/** Smooths the shake out of a line. The two ends and sharp corners stay where they are. */
export function smooth(p: Pt[], sigma: number): Pt[] {
  if (p.length < 3) return p;
  const q = even(p), n = q.length;
  // corners are looked for on a lightly smoothed copy, or a fast shake would count as one
  const calm = blur(q, sigma * 0.6, [0, n - 1]);
  const arm = Math.max(3, Math.round(sigma * 1.6));
  const cuts = [0];
  let best = -1, sharpest = 0;
  for (let i = arm; i < n - arm; i++) {
    const ax = calm[i][0] - calm[i - arm][0], ay = calm[i][1] - calm[i - arm][1], bx = calm[i + arm][0] - calm[i][0], by = calm[i + arm][1] - calm[i][1];
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    if (turn > CORNER) {
      if (turn > sharpest) { sharpest = turn; best = i; }
    } else if (best > 0) {
      cuts.push(best);
      best = -1;
      sharpest = 0;
    }
  }
  if (best > 0) cuts.push(best);
  cuts.push(n - 1);
  return blur(q, sigma, cuts);
}

/** Pulls a nearly straight line (fraction bar, minus, the strokes of + and =) straight between its own two ends. */
export function straighten(p: Pt[]): Pt[] {
  const a = p[0], b = p[p.length - 1], chord = dist(a, b);
  if (chord < 8) return p;
  let long = 0, off = 0;
  const dx = (b[0] - a[0]) / chord, dy = (b[1] - a[1]) / chord;
  for (let i = 0; i < p.length; i++) {
    if (i) long += dist(p[i - 1], p[i]);
    off = Math.max(off, Math.abs(dx * (p[i][1] - a[1]) - dy * (p[i][0] - a[0])));
  }
  if (off > chord * BOW || long > chord * 1.12) return p;
  const k = Math.min(0.85, MAX_SHIFT / Math.max(off, 1e-6));
  // a long bowed line is only pulled part of the way, so its ripple is calmed first
  return blur(p, clamp(chord * 0.05, 1.3, 16), [0, p.length - 1]).map(([x, y]) => {
    const t = (x - a[0]) * dx + (y - a[1]) * dy;
    return [x + (a[0] + t * dx - x) * k, y + (a[1] + t * dy - y) * k];
  });
}

/** The height of the writing in these strokes (the middle one), or null if there is too little to tell. */
export function writingSize(strokes: Stroke[]): number | null {
  const hs: number[] = [];
  for (const s of strokes) {
    const { w, h } = box(points(s));
    if (h >= 10 && h <= BIGGEST && w < h * 2.5) hs.push(h); // not dots, minus signs, fraction bars or drawings
  }
  if (hs.length < 3) return null;
  hs.sort((a, b) => a - b);
  return hs[hs.length >> 1];
}

/** One stroke, tidied, for writing of this size. `live`: still being written, so lines are not straightened yet. */
export function tidy(s: Stroke, size: number, live = false): Ink {
  const w = clamp(size / LOOPS, s.w * FLOOR, s.w * FULL);
  const p = points(s);
  const b = box(p);
  if (Math.max(b.w, b.h) < DOT) return { pts: [p[0]], w: live ? w : w * 1.25, dot: true };
  const line = smooth(p, clamp(size * SHAKE, 1.3, 5));
  if (live) return { pts: line, w, dot: false };
  const pts = straighten(line);
  return { pts: s.y === undefined ? pts : levelled(pts, s.y), w, dot: false };
}

/** The line drawn flat at this height (page-width units). */
export const levelled = (p: Pt[], y: number): Pt[] => p.map(([x]) => [x, y * 1000]);

/**
 * Where a long level line (under a subtraction, an underline, a number line) goes so that it lies on the grid: the
 * nearest of the two grid lines around it that does not cut through any writing, in page-width units, or null to leave
 * the line alone. Hand-drawn lines tilt and bow a lot (measured on 3,700 real ones), so the limits are generous.
 * Left alone: short lines (−, =, short fraction bars), clearly slanted or curved ones, cross-outs, and lines whose end
 * meets an upright or another line (a division bar, the side of a box). `others`: how everything else is drawn.
 */
export function snapToGrid(line: Ink, others: Ink[], square: number): number | null {
  const sq = square * 1000, p = line.pts, n = p.length;
  if (line.dot || n < 20) return null;
  const cut = Math.round(n * 0.06); // the little hooks where the pencil lands and lifts say nothing about the line
  const a = p[cut], b = p[n - 1 - cut], chord = dist(a, b), rise = Math.abs(b[1] - a[1]);
  if (dist(p[0], p[n - 1]) < sq * 2.2 || rise > chord * LEVEL || rise > sq * 1.2) return null;
  let long = 0, sum = 0, off = 0;
  for (let i = cut; i < n - cut; i++) {
    if (i > cut) long += dist(p[i - 1], p[i]);
    sum += p[i][1];
    off = Math.max(off, Math.abs((b[0] - a[0]) * (p[i][1] - a[1]) - (b[1] - a[1]) * (p[i][0] - a[0])) / chord);
  }
  if (off > Math.min(chord * SNAP_BOW, sq * 0.6) || long > chord * 1.15) return null;
  const y = sum / (n - 2 * cut), { x0, x1 } = box(p);
  const near: { top: number; bottom: number; middle: number; flat: boolean }[] = [];
  for (const o of others) {
    const c = box(o.pts), flat = c.h <= sq * 0.25;
    const joins = flat ? c.w > sq : (c.h > sq * 0.9 && c.w < c.h * 0.35) || c.h > sq * 1.6;
    if (joins && o.pts.some((q) => dist(q, p[0]) < 10 || dist(q, p[n - 1]) < 10)) return null;
    if (c.x1 < x0 - 2 || c.x0 > x1 + 2) continue;
    const here = a[1] + ((b[1] - a[1]) * (clamp((c.x0 + c.x1) / 2, x0, x1) - a[0])) / (b[0] - a[0]); // the line's height at this stroke
    if (!flat && here > c.y0 + c.h * 0.2 && here < c.y1 - c.h * 0.2) return null; // it crosses it out
    near.push({ top: c.y0, bottom: c.y1, middle: (c.y0 + c.y1) / 2 + (y - here), flat });
  }
  const up = Math.floor(y / sq) * sq;
  for (const to of [up, up + sq].sort((m, k) => Math.abs(m - y) - Math.abs(k - y))) {
    if (to <= 0) continue;
    // writing stays on its own side of the line: at most its edge touches it. Other lines and dots keep a small gap.
    const clear = near.every((o) => {
      const gap = o.flat ? 8 : -4;
      return o.middle < y ? o.bottom + gap <= to : o.top - gap >= to;
    });
    if (clear) return Math.round(to * 10) / 10000;
  }
  return null;
}

const ROOM = 2, ROOM_ADD = 4; // squares
/** Highest point of any stroke, in page-width units (Infinity on an empty page). */
export const highest = (strokes: Stroke[]) => strokes.reduce((m, s) => { for (let i = 1; i < s.p.length; i += 3) if (s.p[i] < m) m = s.p[i]; return m; }, Infinity);
/**
 * How many blank squares to add above the writing: when it is less than 2 squares from the top of the page, enough
 * to leave 4 (the answer of a long division goes above the first line). 0 when there is room or the page is full.
 */
export function roomAbove(strokes: Stroke[], square: number, lowest: number, maxY: number): number {
  const top = highest(strokes) / square;
  if (!(top < ROOM)) return 0;
  const add = Math.ceil(ROOM_ADD - top);
  return lowest + add * square <= maxY ? add : 0;
}
/** Moves strokes down the page (their looks too), in place: the undo list holds the same strokes. */
export function moveDown(strokes: Iterable<Stroke>, dy: number) {
  for (const s of strokes) {
    s.p = s.p.map((v, i) => (i % 3 === 1 ? Math.round((v + dy) * 10000) / 10000 : v));
    if (s.y !== undefined) s.y = Math.round((s.y + dy) * 10000) / 10000;
    const ink = looks.get(s);
    if (ink) looks.set(s, { ...ink, pts: ink.pts.map(([x, y]) => [x, y + dy * 1000]) });
  }
}

// A stroke keeps the look it got when it was written (or loaded), so erasing or undoing never changes its neighbours.
const looks = new WeakMap<Stroke, Ink>();
export const keepLook = (s: Stroke, size: number) => {
  const ink = tidy(s, size);
  looks.set(s, ink);
  return ink;
};
/** Changes how a stroke is drawn from now on (a line gliding to the grid). */
export const setLook = (s: Stroke, ink: Ink) => void looks.set(s, ink);
/** The looks of a whole page. A stroke seen for the first time is sized by the writing just before and after it. */
export function pageLooks(strokes: Stroke[], fallback = DEFAULT_SIZE): Ink[] {
  let whole: number | null | undefined;
  return strokes.map((s, i) => {
    let ink = looks.get(s);
    if (!ink) {
      const size = writingSize(strokes.slice(Math.max(0, i - 8), i + 9)) ?? (whole === undefined ? (whole = writingSize(strokes)) : whole) ?? fallback;
      ink = tidy(s, size);
      looks.set(s, ink);
    }
    return ink;
  });
}
