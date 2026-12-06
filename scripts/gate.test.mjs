import test from 'node:test';
import assert from 'node:assert/strict';
import { gateTask, starsFor, stepLocks } from '../netlify/functions/_gate.ts';

const task = { id: 't', type: 'practice', pages: [42], problems: [{ n: 1, optional: false }, { n: 2, optional: false }, { n: 3, optional: true }, { n: 4, optional: false }] };
const base = { available: new Set([1, 2, 3, 4]), solved: new Set(), learnPages: new Set([42]), learned: false };
const reasons = (g) => Object.fromEntries([...gateTask(task, g)].map(([n, r]) => [n, r.reason + (r.need ?? '')]));

test('learn gates everything until finished', () => {
  assert.deepEqual(reasons(base), { 1: 'learn', 2: 'learn', 3: 'learn', 4: 'learn' });
});
test('after learn only the first problem is open', () => {
  assert.deepEqual(reasons({ ...base, learned: true }), { 2: 'previous1', 3: 'previous1', 4: 'previous1' });
});
test('solving opens the next; optional never blocks', () => {
  assert.deepEqual(reasons({ ...base, learned: true, solved: new Set([1]) }), { 3: 'previous2', 4: 'previous2' });
  // 2 solved, 3 (dashed) skipped -> 4 is open
  assert.deepEqual(reasons({ ...base, learned: true, solved: new Set([1, 2]) }), {});
});
test('a task with no Learn page has no learn gate', () => {
  assert.deepEqual(Object.fromEntries([...gateTask(task, { ...base, learnPages: new Set() })].map(([n, r]) => [n, r.reason])), { 2: 'previous', 3: 'previous', 4: 'previous' });
});
test('unscanned problems neither lock nor block', () => {
  const g = { ...base, learned: true, available: new Set([2, 4]) };
  assert.deepEqual(reasons(g), { 4: 'previous2' });
});

test('a card waiting for an earlier one locks all its unsolved problems (before the Learn rule)', () => {
  const all = { 1: 'step', 2: 'step', 3: 'step', 4: 'step' };
  const why = (g) => Object.fromEntries([...gateTask(task, g)].map(([n, r]) => [n, r.reason]));
  assert.deepEqual(why({ ...base, learned: true, waitingFor: 'c2-b1-online' }), all);
  assert.deepEqual(why({ ...base, waitingFor: 'c2-b1-online' }), all);
  // already-solved problems stay open
  assert.deepEqual(why({ ...base, learned: true, waitingFor: 'x', solved: new Set([1]) }), { 2: 'step', 3: 'step', 4: 'step' });
});

const chapter = { boxes: [{ tasks: [{ id: 'g1' }, { id: 'o1' }, { id: 'p1' }] }, { tasks: [{ id: 'o2' }, { id: 'p2' }] }] };
const locks = (...done) => Object.fromEntries(stepLocks(chapter, new Set(done)));

test('only the first card of a new chapter is open; the rest wait for it', () => {
  assert.deepEqual(locks(), { o1: 'g1', p1: 'g1', o2: 'g1', p2: 'g1' });
});
test('each tick opens exactly the next card, across boxes', () => {
  assert.deepEqual(locks('g1'), { p1: 'o1', o2: 'o1', p2: 'o1' });
  assert.deepEqual(locks('g1', 'o1', 'p1'), { p2: 'o2' });
  assert.deepEqual(locks('g1', 'o1', 'p1', 'o2', 'p2'), {});
});
test('cards done out of order stay done; the earliest gap is the open card', () => {
  assert.deepEqual(locks('o1', 'o2'), { p1: 'g1', p2: 'g1' });
});
test("another chapter's ticks neither lock nor unlock anything", () => {
  assert.deepEqual(locks('other-chapter-card'), { o1: 'g1', p1: 'g1', o2: 'g1', p2: 'g1' });
});
test('stars: 0-1 wrong = 3, 2 wrong = 2, 3+ wrong = 1', () => {
  assert.equal(starsFor(0), 3);
  assert.equal(starsFor(1), 3);
  assert.equal(starsFor(2), 2);
  assert.equal(starsFor(3), 1);
  assert.equal(starsFor(7), 1);
});

