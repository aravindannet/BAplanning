// Negative numbers (Chapter 9 Integers): the typographic minus, units, the signed pad, and lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer, padKeys } from '../netlify/functions/_answer.ts';
import { applyKey } from '../src/pad.ts';

test('minus signs: hyphen and U+2212 are the same', () => {
  assert.ok(checkAnswer('−5', ['-5']));
  assert.ok(checkAnswer('-5', ['−5']));
  assert.ok(checkAnswer('–5', ['-5'])); // en dash
  assert.ok(!checkAnswer('5', ['-5']));
  assert.ok(!checkAnswer('-5', ['5']));
  assert.ok(checkAnswer('-1,032', ['-1032']));
  assert.ok(checkAnswer('-3/4', ['-0.75']));
  assert.ok(checkAnswer('-2.5', ['-5/2']));
});
test('temperatures and units keep the sign', () => {
  assert.ok(checkAnswer('-5°F', ['-5']));
  assert.ok(checkAnswer('−12 °C', ['-12']));
  assert.ok(checkAnswer('-12 degrees', ['-12']));
  assert.ok(!checkAnswer('12°C', ['-12']));
});
test('lists of integers match in any order, with signs', () => {
  assert.ok(checkAnswer('15, -15', ['-15, 15']));
  assert.ok(checkAnswer('−15 and 15', ['-15, 15']));
  assert.ok(checkAnswer('15 −15', ['-15, 15']));
  assert.ok(!checkAnswer('15', ['-15, 15']));
  assert.ok(!checkAnswer('-15, -15', ['-15, 15']));
  assert.ok(checkAnswer('-9, -3, 2', ['-3, 2, -9']));
});
test('"impossible" still works as a word answer', () => {
  assert.ok(checkAnswer('Impossible', ['impossible']));
  assert.ok(!checkAnswer('-4', ['impossible']));
});
test('the signed pad always has a minus key; an unsigned one only when needed', () => {
  assert.deepEqual(padKeys('11', true), ['−']);
  assert.deepEqual(padKeys('-11', true), ['−']);
  assert.deepEqual(padKeys('-3, 5', true), [',', '−']);
  assert.deepEqual(padKeys('11'), []);
  assert.deepEqual(padKeys('-11'), ['−']);
});
test('typing a negative on the pad is marked right', () => {
  const type = (keys) => keys.reduce((s, k) => applyKey(s.text, s.caret, k), { text: '', caret: 0 }).text;
  assert.ok(checkAnswer(type(['−', '1', '2']), ['-12']));
  assert.ok(checkAnswer(type(['−', '3', ',', '5']), ['5, -3']));
  assert.equal(type(['−', '1', '⌫', '⌫']), '');
});

import { applyIntKey } from '../src/pad.ts';
test('board squares: digits, sign flip, erase', () => {
  const type = (maxDigits, ...keys) => keys.reduce((s, k) => applyIntKey(s, k, maxDigits), '');
  assert.equal(type(1, '3', '5'), '5'); // one digit squares: a new digit replaces
  assert.equal(type(1, '−', '4'), '-4');
  assert.equal(type(1, '4', '−'), '-4');
  assert.equal(type(1, '4', '−', '−'), '4');
  assert.equal(type(2, '1', '2'), '12');
  assert.equal(type(2, '−', '1', '3'), '-13');
  assert.equal(type(2, '1', '2', '3'), '3'); // third digit starts again
  assert.equal(type(2, '0', '5'), '5'); // no leading zero
  assert.equal(type(2, '−', '⌫'), '');
  assert.equal(type(2, '−', '7', '⌫'), ''); // a lone minus sign is not left behind
  assert.equal(type(2, '−', '1', '2', '⌫'), '-1');
});
