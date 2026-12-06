// Builds src/data/ba-online.json: for every Online practice card, the Beast Academy Online lessons it names,
// as [BA lesson name, BA lesson number]. Input: a JSON dump of BA's chapters (from the logged-in site's
// /api/trainer/chapter/byID, Level 4 = chapter ids 14–25, Level 5 = 52–63), shaped
//   [{ grade, ch, blocks: [[id, displayName, ...], ...] }, ...]
// Usage: node scripts/ba-online-build.mjs <dump.json> [more dumps...]
import { readFileSync, writeFileSync } from 'node:fs';

const dump = process.argv.slice(2).flatMap((f) => { const s = readFileSync(f, 'utf8'); return JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1)); });
const norm = (s) => s.toLowerCase().replace(/×/g, 'x').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
// the plan's spelling → BA's
const FIX = { 'product of powers': 'products of powers', 'venn diagrams introduction': 'venn diagram introduction', 'subtracting integer 1': 'subtracting integers 1', 'gcf and lcm in venn diagrams': 'gcf lcm venn diagrams', 'simplifying first': 'simplify first' };

const out = {}; const problems = [];
for (const level of [4, 5]) {
  const plan = JSON.parse(readFileSync(new URL(`../src/data/level${level}.json`, import.meta.url), 'utf8'));
  for (const c of plan.chapters) {
    const blocks = dump.find((x) => x.grade === level && x.ch === c.number)?.blocks;
    if (!blocks) { problems.push(`L${level} Ch ${c.number}: no BA data`); continue; }
    const find = (name) => {
      const n = FIX[norm(name)] ?? norm(name);
      return blocks.find((b) => norm(b[1]) === n) ?? blocks.find((b) => norm(b[1]) === n.replace(/ (\d)$/, ' part $1'));
    };
    for (const box of c.boxes) for (const t of box.tasks) {
      if (t.type !== 'online') continue;
      // "Lines, Rays, and Segments; Naming Angles": split on ; and , then re-join pieces that only make sense together
      const parts = (t.text ?? t.raw).split(/[;,]\s*/).map((s) => s.trim()).filter(Boolean);
      const names = [];
      for (let i = 0; i < parts.length; i++) {
        let j = parts.length;
        while (j > i + 1 && !find(parts.slice(i, j).join(', '))) j--;
        names.push(parts.slice(i, j).join(', '));
        i = j - 1;
      }
      const lessons = [];
      for (const name of names) {
        const both = !find(name) && /^(.*) (\d) and (\d)$/.exec(name); // "Median 1 and 2" (but "Divisibility by 9 and 3" is one lesson)
        const tries = both ? [`${both[1]} ${both[2]}`, `${both[1]} ${both[3]}`] : [name];
        for (const n of tries) {
          // "Special Quotients" in a box titled "Special Quotients 2" is lesson 2
          const boxNo = /(\d)$/.exec(box.title)?.[1];
          const b = (!/\d$/.test(n) && boxNo && find(`${n} ${boxNo}`)) || find(n) || (!/\d$/.test(n) && find(`${n} 1`));
          if (b) lessons.push([b[1], b[0]]);
          else problems.push(`${t.id}: "${n}" not found`);
        }
      }
      if (lessons.length) out[t.id] = lessons;
    }
  }
}
writeFileSync(new URL('../src/data/ba-online.json', import.meta.url), JSON.stringify(out, null, 0).replace(/\],"/g, '],\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}\n'));
console.log(`${Object.keys(out).length} cards linked`);
if (problems.length) console.log(problems.join('\n'));
