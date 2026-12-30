import test from 'node:test';
import assert from 'node:assert/strict';
import { highest, moveDown, pageLooks, roomAbove, smooth, snapToGrid, straighten, tidy, writingSize } from '../src/ink.ts';

// strokes in "units" (thousandths of the page width) -> the saved form
const stroke = (pts, w = 4.5) => ({ c: '#1e2a3a', w, p: pts.flatMap(([x, y]) => [x / 1000, y / 1000, 0.5]) });
const along = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const wobble = (pts, a) => pts.map(([x, y], i) => [x + a * Math.sin(i * 1.9), y + a * Math.cos(i * 2.3)]);
const toLine = (q, a, b) => Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
const near = (q, pts) => Math.min(...pts.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1])));
const digit = (x, h) => stroke(along(30, (t) => [x + h * 0.3 * Math.sin(t * 6.283), 100 + h / 2 - (h / 2) * Math.cos(t * 6.283)]));

test('smoothing removes the shake but keeps the writing in place', () => {
  const circle = along(60, (t) => [200 + 18 * Math.cos(t * 6), 200 + 18 * Math.sin(t * 6)]);
  const shaky = wobble(circle, 1.2);
  const out = smooth(shaky, 2.7);
  const rough = (p) => p.reduce((m, q) => Math.max(m, Math.abs(Math.hypot(q[0] - 200, q[1] - 200) - 18)), 0);
  assert.ok(rough(out.slice(4, -4)) < rough(shaky) * 0.7);
  assert.ok(out.every((q) => near(q, circle) < 2), 'never more than 2 units away');
  assert.deepEqual(out[0], shaky[0]);
  assert.deepEqual(out.at(-1), shaky.at(-1));
});
test('sharp corners stay sharp (7)', () => {
  const seven = [...along(12, (t) => [100 + 24 * t, 100]), ...along(20, (t) => [124 - 14 * t, 100 + 38 * t])];
  assert.ok(near([124, 100], smooth(seven, 2.7)) < 1);
});
test('a nearly straight line is pulled straight between its own ends', () => {
  const bar = wobble(along(60, (t) => [100 + 90 * t, 300 + 3 * Math.sin(t * Math.PI)]), 0.8);
  const { pts } = tidy(stroke(bar), 38);
  assert.ok(pts.every((q) => toLine(q, pts[0], pts.at(-1)) < 1));
  assert.ok(near(pts[0], [bar[0]]) < 0.1 && near(pts.at(-1), [bar.at(-1)]) < 0.1, 'the ends (so the tilt) are the kid’s own');
});
test('a long bowed line only moves a few units, and loses its ripple', () => {
  const long = along(700, (t) => [100 + 700 * t, 300 + 30 * Math.sin(t * Math.PI)]);
  const out = straighten(long);
  long.forEach((p, i) => assert.ok(Math.hypot(p[0] - out[i][0], p[1] - out[i][1]) <= 7));
  const rippled = straighten(long.map(([x, y], i) => [x, y + 1.5 * Math.sin(i / 4)]));
  rippled.slice(40, -40).forEach((p, i) => assert.ok(Math.abs(p[1] - out[i + 40][1]) < 0.6));
});
test('brackets, < and curves are not straightened', () => {
  const bracket = along(40, (t) => [100 - 7 * Math.sin(t * Math.PI), 100 + 40 * t]);
  assert.equal(straighten(bracket), bracket);
  const less = [...along(15, (t) => [120 - 20 * t, 100 + 10 * t]), ...along(15, (t) => [100 + 20 * t, 110 + 10 * t])];
  assert.equal(straighten(less), less);
});
test('a line is not straightened while it is still being written', () => {
  const bowed = stroke(along(60, (t) => [100 + 90 * t, 300 + 4 * Math.sin(t * Math.PI)]));
  const mid = (ink) => Math.max(...ink.pts.map((q) => q[1]));
  assert.ok(mid(tidy(bowed, 38, true)) > 303);
  assert.ok(mid(tidy(bowed, 38)) < 301.5);
});
test('small writing gets a thinner line, big writing keeps the pen, dots stay visible', () => {
  const big = tidy(digit(100, 45), 45).w, small = tidy(digit(100, 22), 22).w;
  assert.ok(big > 4.2 && small < 2.8 && small >= 2.25);
  assert.ok(tidy(digit(100, 12), 12).w >= 2.25, 'never under half the pen');
  assert.ok(tidy(digit(100, 45, 2.2), 45).w <= 4.5);
  const dot = tidy(stroke([[100, 100], [101, 100.5]]), 22);
  assert.ok(dot.dot && dot.w > small);
});
test('writing size ignores dots, minus signs, fraction bars and drawings', () => {
  const extras = [stroke([[5, 5]]), stroke([[10, 50], [30, 50]]), stroke([[10, 50], [400, 62]]), stroke([[10, 50], [200, 600]])];
  assert.equal(writingSize(extras), null);
  const size = writingSize([...extras, digit(100, 24), digit(140, 24), digit(180, 24)]);
  assert.ok(Math.abs(size - 24) < 0.5);
});
test('erasing a stroke does not change how its neighbours look', () => {
  const page = [digit(100, 24), digit(140, 24), digit(180, 24), digit(220, 60), digit(300, 60), digit(380, 60)];
  const before = pageLooks(page);
  const after = pageLooks(page.slice(2));
  assert.deepEqual(after, before.slice(2));
});
test('the saved strokes are never changed', () => {
  const s = digit(100, 30), copy = structuredClone(s);
  tidy(s, 30);
  pageLooks([s]);
  assert.deepEqual(s, copy);
});
test('odd strokes draw without errors', () => {
  for (const pts of [[[0, 0]], [[5, 5], [5, 5]], [[5, 5], [5, 5], [5, 5]], [[0, 0], [1000, 4900]], [[5, 5], [60, 5], [5, 5]]]) {
    for (const live of [true, false]) assert.ok(tidy(stroke(pts), 40, live).pts.flat().every(Number.isFinite));
  }
});
test('writing near the top gets four blank squares above, once', () => {
  const sq = 1 / 16;
  const at = (y) => [stroke([[100, y], [120, y + 30]])];
  assert.equal(roomAbove([], sq, 0, 4.9), 0, 'an empty page stays as it is');
  assert.equal(roomAbove(at(300), sq, 0.33, 4.9), 0);
  const page = at(20), before = pageLooks(page)[0];
  const add = roomAbove(page, sq, 0.05, 4.9);
  assert.equal(add, 4);
  moveDown(page, add * sq);
  assert.ok(Math.abs(highest(page) - (0.02 + 4 * sq)) < 1e-4);
  assert.equal(roomAbove(page, sq, 0.3, 4.9), 0, 'not again');
  const after = pageLooks(page)[0];
  after.pts.forEach((q, i) => assert.ok(q[0] === before.pts[i][0] && Math.abs(q[1] - before.pts[i][1] - 250) < 1e-6));
  assert.equal(roomAbove(at(20), sq, 4.8, 4.9), 0, 'a full page cannot grow');
});

// ---- lines pulled onto the grid (squares of 60 units: grid lines at 240, 300, 360…) ----
const SQ = 0.06;
const look = (pts) => tidy(stroke(pts), 45);
const level = (x0, x1, y0, y1 = y0) => look(along(80, (t) => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]));
const num = (x, top, h = 45) => look(along(40, (t) => [x + h * 0.3 * Math.sin(t * 6.283), top + h / 2 - (h / 2) * Math.cos(t * 6.283)]));
test('a long line in the middle of a square goes to the nearest free grid line', () => {
  assert.equal(snapToGrid(level(100, 350, 275), [], SQ), 0.3);
  assert.equal(snapToGrid(level(100, 350, 262), [], SQ), 0.24);
  assert.equal(snapToGrid(level(100, 350, 255, 275), [], SQ), 0.24, 'slightly tilted');
});
test('it never cuts through the digits above or below', () => {
  const above = [num(150, 210), num(210, 210), num(270, 212)]; // down to about 255, past the grid line at 240
  assert.equal(snapToGrid(level(100, 350, 268), above, SQ), 0.3, 'down, although up is nearer');
  assert.equal(snapToGrid(level(100, 350, 268), [...above, num(200, 280)], SQ), null, 'writing on both sides: stays');
  assert.equal(snapToGrid(level(100, 350, 256), [num(150, 194), num(210, 194)], SQ), 0.24, 'digits may rest on it');
  assert.equal(snapToGrid(level(100, 350, 268), [num(600, 215)], SQ), 0.24, 'writing further along does not matter');
});
test('short lines, slanted lines, curves and cross-outs are not snapped', () => {
  assert.equal(snapToGrid(level(100, 220, 268), [], SQ), null);
  assert.equal(snapToGrid(level(100, 350, 240, 300), [], SQ), null);
  assert.equal(snapToGrid(look(along(80, (t) => [100 + 250 * t, 270 + 40 * Math.sin(t * 3.14)])), [], SQ), null);
  assert.equal(snapToGrid(level(100, 350, 270), [num(150, 248), num(210, 248), num(270, 248)], SQ), null);
});
test('lines drawn by a real hand snap too: tilted, bowed, with a hook where the pencil lands', () => {
  assert.equal(snapToGrid(level(100, 350, 250, 285), [], SQ), 0.24, 'tilted 8 degrees');
  assert.equal(snapToGrid(look(along(80, (t) => [100 + 250 * t, 270 + 16 * Math.sin(t * 3.14)])), [], SQ), 0.3, 'bowed');
  const hook = [...along(8, (t) => [106 - 6 * t, 272 + 8 * t]), ...along(80, (t) => [100 + 250 * t, 280 + 6 * t])];
  assert.equal(snapToGrid(look(hook), [], SQ), 0.3, 'hook at the start');
  assert.equal(snapToGrid(level(100, 350, 270), [num(330, 278)], SQ), 0.24, 'a digit close to its end does not hold it');
});
test('a line joined to another stroke stays joined (division bar on its upright)', () => {
  const upright = look(along(30, (t) => [100, 272 + 60 * t]));
  assert.equal(snapToGrid(level(102, 350, 270), [upright], SQ), null);
});
test('two lines never land on top of each other', () => {
  assert.equal(snapToGrid(level(100, 350, 312), [level(100, 350, 300)], SQ), 0.36, 'the next grid line');
  assert.equal(snapToGrid(level(100, 350, 312), [level(100, 350, 300), level(100, 350, 360)], SQ), null, 'both taken: stays');
  assert.equal(snapToGrid(level(100, 350, 325), [level(100, 350, 300)], SQ), 0.36);
});
test('a snapped line is drawn flat at its saved height, and moves with the page', () => {
  const s = { ...stroke(along(80, (t) => [100 + 250 * t, 265 + 8 * t])), y: 0.3 };
  assert.ok(pageLooks([s])[0].pts.every((q) => q[1] === 300));
  moveDown([s], 0.24);
  assert.equal(s.y, 0.54);
  assert.ok(pageLooks([s])[0].pts.every((q) => Math.abs(q[1] - 540) < 1e-6));
  assert.ok(Math.abs(s.p[1] - 0.505) < 1e-9, 'the line as drawn is kept too');
});
