import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lessonLinks, guideLink } from '../src/baLinks.ts';

const read = (f) => JSON.parse(readFileSync(new URL(`../src/data/${f}`, import.meta.url), 'utf8'));
const data = read('ba-online.json');
const tasks = [4, 5].flatMap((l) => read(`level${l}.json`).chapters.flatMap((c) => c.boxes.flatMap((b) => b.tasks)));
const byId = new Map(tasks.map((t) => [t.id, t]));

test('every card in ba-online.json is an Online card of the plan, with real lesson numbers', () => {
  for (const [id, lessons] of Object.entries(data)) {
    assert.equal(byId.get(id)?.type, 'online', `${id} is not an online card`);
    assert.ok(lessons.length > 0);
    for (const [name, n] of lessons) assert.ok(name && Number.isInteger(n) && n > 0, `${id}: ${name}`);
  }
});

test('every Online card has its lessons', () => {
  const missing = tasks.filter((t) => t.type === 'online' && !data[t.id]).map((t) => t.id);
  assert.deepEqual(missing, []);
});

test('links: lesson, two lessons, chapter map fallback, guide', () => {
  assert.deepEqual(lessonLinks(data, byId.get('4-c5-b1-online')), [{ name: 'Division Basics', url: 'https://beastacademy.com/school/classroom/4/5/533' }]);
  assert.deepEqual(lessonLinks(data, byId.get('4-c5-b9-online')).map((l) => l.name), ['Clever Division 1', 'Clever Division 2']);
  assert.deepEqual(lessonLinks({}, byId.get('4-c5-b1-online')), [{ name: 'Division Basics', url: 'https://beastacademy.com/school/classroom/4/5' }]);
  assert.equal(guideLink(byId.get('4-c5-b7-guide')), 'https://beastacademy.com/school/library/4/5/p60'); // Woodshop, 4B pg. 60-64
  assert.equal(guideLink({ id: '4-c5-b1-guide', type: 'guide' }), 'https://beastacademy.com/school/library/4/5');
  assert.equal(guideLink(byId.get('4-c5-b1-online')), null);
});
