// Dev tool: brute-force solver for the Logic-chapter puzzles. Used to compute (and prove unique) the
// stored solution of each transcribed puzzle, so a transcription slip shows up as 0 or 2+ solutions.
import { editableCells, conflicts, fracOf, validateSolution } from '../netlify/functions/_puzzle.ts';

function options(spec) {
  switch (spec.type) {
    case 'sudoku':
    case 'sumdoku':
      return [...Array(spec.size)].map((_, i) => String(i + 1));
    case 'timesout':
      return ['', ...[...Array(spec.digits)].map((_, i) => String(i + 1))];
    case 'minesweeper':
      return ['M', 'X'];
    case 'tents':
      return ['T', 'X'];
    case 'hive':
      return [...Array(spec.max)].map((_, i) => String(i + 1));
    default:
      return [];
  }
}

/** Up to `limit` solutions (cell maps of the editable cells). */
export function solve(spec, limit = 2) {
  const open = editableCells(spec);
  const opts = options(spec);
  const found = [];
  const cells = {};
  const rec = (i) => {
    if (found.length >= limit) return;
    if (i === open.length) {
      if (validateSolution(spec, cells).length === 0) found.push({ ...cells });
      return;
    }
    for (const o of opts) {
      cells[open[i]] = o;
      const bad = conflicts(spec, cells);
      // only prune on cells already decided (and on clue cells for minesweeper)
      if (![...bad].some((k) => k in cells || spec.type === 'minesweeper')) rec(i + 1);
      delete cells[open[i]];
    }
  };
  rec(0);
  return found;
}

/**
 * The stored solution for a puzzle: the unique full solution, or for "shaded square" (`ask`) and
 * "fill in the 3's" (`fill`) sudokus, the cells that are the same in every possible completion.
 * Throws if the puzzle has no solution or the asked cells aren't forced.
 */
export function derive(spec) {
  const partial = spec.type === 'sudoku' && (spec.ask?.length || spec.fill?.length);
  const all = solve(spec, partial ? 400 : 2);
  if (!all.length) throw new Error('no solution');
  if (!partial) {
    if (all.length > 1) throw new Error('more than one solution');
    return all[0];
  }
  const out = {};
  if (spec.ask?.length) {
    for (const k of spec.ask) {
      const vals = new Set(all.map((s) => s[k]));
      if (vals.size !== 1) throw new Error(`cell ${k} is not forced: ${[...vals]}`);
      out[k] = all[0][k];
    }
  } else {
    const where = (s) => Object.keys(s).filter((k) => spec.fill.includes(s[k])).sort().map((k) => `${k}=${s[k]}`).join(' ');
    const shapes = new Set(all.map(where));
    if (shapes.size !== 1) throw new Error(`fill digits not forced: ${[...shapes].slice(0, 3).join(' | ')}`);
    for (const k of Object.keys(all[0])) if (spec.fill.includes(all[0][k])) out[k] = all[0][k];
  }
  return out;
}

// ---- Chapter 7 types ----
const k2 = (r, c) => `${r},${c}`;
const divisors = (n) => { const d = []; for (let i = 1; i <= n; i++) if (n % i === 0) d.push(i); return d; };

/** Times Table: every way to fill the factors (positive whole numbers) consistent with the given products. */
export function solveTimesTable(spec, limit = 5) {
  const { rows, cols, givens } = spec;
  const g = (r, c) => (givens[k2(r, c)] ? Number(givens[k2(r, c)]) : null);
  const out = [];
  const A = Array(rows + 1).fill(null), C = Array(cols + 1).fill(null);
  for (let r = 1; r <= rows; r++) A[r] = g(r, 0);
  for (let c = 1; c <= cols; c++) C[c] = g(0, c);
  const rec = () => {
    if (out.length >= limit) return;
    // propagate
    let changed = true;
    const sa = [...A], sc = [...C];
    while (changed) {
      changed = false;
      for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) {
        const p = g(r, c);
        if (p == null) continue;
        if (A[r] && !C[c]) { if (p % A[r]) return restore(sa, sc); C[c] = p / A[r]; changed = true; }
        else if (C[c] && !A[r]) { if (p % C[c]) return restore(sa, sc); A[r] = p / C[c]; changed = true; }
        else if (A[r] && C[c] && A[r] * C[c] !== p) return restore(sa, sc);
      }
    }
    const fr = A.findIndex((x, i) => i > 0 && !x), fc = C.findIndex((x, i) => i > 0 && !x);
    if (fr < 0 && fc < 0) {
      const sol = {};
      for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) if ((r || c) && !givens[k2(r, c)]) sol[k2(r, c)] = String(r === 0 ? C[c] : c === 0 ? A[r] : A[r] * C[c]);
      out.push(sol);
      return restore(sa, sc);
    }
    // branch on a free row factor using a product in its row
    const r = fr > 0 ? fr : null;
    if (r) {
      const p = [...Array(cols)].map((_, i) => g(r, i + 1)).find((x) => x != null);
      for (const d of p ? divisors(p) : []) { A[r] = d; rec(); A[r] = null; }
    } else {
      const c = fc;
      const p = [...Array(rows)].map((_, i) => g(i + 1, c)).find((x) => x != null);
      for (const d of p ? divisors(p) : []) { C[c] = d; rec(); C[c] = null; }
    }
    restore(sa, sc);
  };
  const restore = (sa, sc) => { sa.forEach((v, i) => (A[i] = v)); sc.forEach((v, i) => (C[i] = v)); };
  rec();
  return out;
}

/** Pyramid Descent: every path (as a cell map) whose product is the target. */
export function solvePyramid(spec) {
  const out = [];
  if (spec.divisor) {
    // Division Pyramid: from the top block, step to a touching block below that holds the quotient
    const rec = (r, c, path) => {
      const np = [...path, k2(r, c)];
      if (r === spec.rows.length - 1) { out.push(Object.fromEntries(np.map((k) => [k, 'P']))); return; }
      for (const cc of [c, c + 1]) if (spec.rows[r + 1][cc] * spec.divisor === spec.rows[r][c]) rec(r + 1, cc, np);
    };
    rec(0, 0, []);
    return out;
  }
  const rec = (r, c, p, path) => {
    const v = spec.rows[r][c];
    const np = p * v, np2 = [...path, k2(r, c)];
    if (spec.target % np) return;
    if (r === spec.rows.length - 1) { if (np === spec.target) out.push(Object.fromEntries(np2.map((k) => [k, 'P']))); return; }
    rec(r + 1, c, np, np2); rec(r + 1, c + 1, np, np2);
  };
  rec(0, 0, 1, []);
  return out;
}

/** Factor Blobs: every way to split the grid into connected blobs of 2+ squares with product = target. */
export function solveBlobs(spec, limit = 20) {
  const R = spec.nums.length, Cn = spec.nums[0].length, T = spec.target;
  const owner = spec.nums.map((row) => row.map(() => 0));
  const out = [];
  let id = 0;
  const firstFree = () => { for (let r = 0; r < R; r++) for (let c = 0; c < Cn; c++) if (!owner[r][c]) return [r, c]; return null; };
  const place = () => {
    if (out.length >= limit) return;
    const f = firstFree();
    if (!f) { out.push(Object.fromEntries(owner.flatMap((row, r) => row.map((v, c) => [k2(r, c), String(v)])))); return; }
    id++;
    const myId = id;
    const grow = (cells, p, frontierSeen) => {
      if (out.length >= limit) return;
      if (p === T && cells.length >= 2) place();
      if (p >= T) return;
      // extend with a free orthogonal neighbour that comes after the first cell (avoid duplicates by canonical order)
      const cand = new Set();
      for (const [r, c] of cells) for (const [a, b] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]])
        if (a >= 0 && b >= 0 && a < R && b < Cn && !owner[a][b] && (a * Cn + b) > (f[0] * Cn + f[1])) cand.add(a * Cn + b);
      for (const k of [...cand].sort((x, y) => x - y)) {
        if (frontierSeen.has(k)) continue;
        const a = Math.floor(k / Cn), b = k % Cn, v = spec.nums[a][b];
        if (T % (p * v)) continue;
        owner[a][b] = myId;
        grow([...cells, [a, b]], p * v, new Set([...frontierSeen, ...[...cand].filter((x) => x < k)]));
        owner[a][b] = 0;
      }
    };
    owner[f[0]][f[1]] = myId;
    grow([f], spec.nums[f[0]][f[1]], new Set());
    owner[f[0]][f[1]] = 0;
    id--;
  };
  place();
  return out;
}

export function deriveC7(spec) {
  if (spec.type === 'timestable') { const s = solveTimesTable(spec); if (s.length !== 1) throw new Error(`${s.length} solutions`); return s[0]; }
  if (spec.type === 'pyramid') { const s = solvePyramid(spec); if (!s.length) throw new Error('no path'); if (s.length > 1) throw new Error(`${s.length} paths`); return s[0]; }
  if (spec.type === 'blobs') { const s = solveBlobs(spec); if (!s.length) throw new Error('no solution'); return Object.assign(s[0], { __count: s.length }); }
  if (spec.type === 'sieve') { const out = {}; for (let n = spec.from; n <= spec.to; n++) { let p = n > 1; for (let d = 2; d * d <= n; d++) if (n % d === 0) p = false; out[n] = p ? 'O' : 'X'; } return out; }
  return derive(spec);
}

// ---- Chapter 8 types ----
const fsub = (a, b) => [a[0] * b[1] - b[0] * a[1], a[1] * b[1]];
const feq = (a, b) => a[0] * b[1] === b[0] * a[1];

/** Maze Escape: every skip-counting path from `start` (or from any square if start is null) to the exit. */
export function solveMaze(spec, start = spec.start) {
  const R = spec.nums.length, C = spec.nums[0].length;
  const v = (r, c) => fracOf(spec.nums[r][c]);
  const out = [];
  const starts = start ? [start.split(',').map(Number)] : [...Array(R * C)].map((_, i) => [Math.floor(i / C), i % C]);
  for (const [sr, sc] of starts) {
    const rec = (path, step) => {
      const [r, c] = path[path.length - 1];
      if (k2(r, c) === spec.exit && path.length >= 3) out.push(path.map(([a, b]) => k2(a, b)));
      for (const [a, b] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
        if (a < 0 || b < 0 || a >= R || b >= C || path.some(([x, y]) => x === a && y === b)) continue;
        const d = fsub(v(a, b), v(r, c));
        if (d[0] === 0) continue;
        if (step && !feq(d, step)) continue;
        rec([...path, [a, b]], step ?? d);
      }
    };
    rec([[sr, sc]], null);
  }
  return out;
}

/** Fraction-Sum Link: one way to draw every pair (paths found pair by pair, shortest first, with backtracking). */
export function solveSumLink(spec) {
  const nums = Object.entries(spec.nums);
  const target = [spec.target, 1];
  const add = (a, b) => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]];
  // the pairing: every number must have exactly one partner that adds to the target
  const pairs = [];
  const used = new Set();
  for (const [k, v] of nums) {
    if (used.has(k)) continue;
    const partners = nums.filter(([k2_, v2]) => k2_ !== k && !used.has(k2_) && feq(add(fracOf(v), fracOf(v2)), target));
    if (partners.length !== 1) throw new Error(`${v} has ${partners.length} possible partners`);
    used.add(k); used.add(partners[0][0]);
    pairs.push([k, partners[0][0]]);
  }
  const taken = new Set(nums.map(([k]) => k));
  const cells = {};
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  // all simple routes between a pair's two numbers (bounded length), shortest first
  const routes = (a, b, limit = 4000) => {
    const out = [];
    const [ar, ac] = a.split(',').map(Number);
    const rec = (path, seen) => {
      if (out.length >= limit) return;
      const [r, c] = path[path.length - 1].split(',').map(Number);
      for (const [x, y] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
        if (x < 0 || y < 0 || x >= spec.rows || y >= spec.cols) continue;
        const k = k2(x, y);
        if (k === b) { out.push([...path, k]); continue; }
        if (taken.has(k) || seen.has(k)) continue;
        seen.add(k); rec([...path, k], seen); seen.delete(k);
      }
    };
    rec([k2(ar, ac)], new Set([a]));
    return out.sort((p, q) => p.length - q.length);
  };
  const place = (i) => {
    if (i === pairs.length) return true;
    for (const route of routes(...pairs[i])) {
      if (route.slice(1, -1).some((k) => taken.has(k))) continue;
      route.slice(1, -1).forEach((k) => taken.add(k));
      route.forEach((k, s) => (cells[k] = `${letters[i]}${s}`));
      if (place(i + 1)) return true;
      route.slice(1, -1).forEach((k) => { taken.delete(k); delete cells[k]; });
    }
    return false;
  };
  if (!place(0)) throw new Error('no way to draw every pair');
  return cells;
}

/** Constellation: one path order per group of equal values so that no lines cross or pass through a dot. */
export function solveConstellation(spec) {
  const groups = [];
  spec.dots.forEach((d, i) => { const g = groups.find((gg) => feq(fracOf(spec.dots[gg[0]].v), fracOf(d.v))); if (g) g.push(i); else groups.push([i]); });
  const perms = (xs) => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  const orders = groups.map((g) => perms(g).filter((p) => p[0] < p[p.length - 1])); // a path and its reverse are the same
  const found = [];
  const rec = (i, lines) => {
    if (i === groups.length) {
      const cells = Object.fromEntries(lines.map(([a, b]) => [`${Math.min(a, b)}-${Math.max(a, b)}`, '1']));
      if (!validateSolution(spec, cells).length) found.push(cells);
      return;
    }
    for (const p of orders[i].length ? orders[i] : [groups[i]]) rec(i + 1, [...lines, ...p.slice(1).map((x, j) => [p[j], x])]);
  };
  rec(0, []);
  if (!found.length) throw new Error('no drawing without crossings');
  return Object.assign(found[0], { __count: found.length });
}

export function deriveC8(spec) {
  if (spec.type === 'maze') { const s = solveMaze(spec); if (s.length !== 1) throw new Error(`${s.length} escape paths`); return Object.fromEntries(s[0].map((k, i) => [k, String(i + 1)])); }
  if (spec.type === 'sumlink') return solveSumLink(spec);
  if (spec.type === 'constellation') return solveConstellation(spec);
  throw new Error(`not a Ch 8 type: ${spec.type}`);
}

// ---- Chapter 9 (Integers) ----
import { hexNeighbours, intOf, LINES3 } from '../netlify/functions/_puzzle.ts';

/** Integer Path: the only possible path visits the numbers least to greatest; prove each step touches the next. */
export function solveHexPath(spec) {
  const order = spec.vals.map((v, i) => [Number(v), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  if (new Set(spec.vals).size !== spec.vals.length) throw new Error('hexagon numbers repeat');
  for (let i = 1; i < order.length; i++) if (!hexNeighbours(spec.hexes, order[i - 1]).includes(order[i])) throw new Error(`${spec.vals[order[i - 1]]} and ${spec.vals[order[i]]} do not touch`);
  return Object.fromEntries(order.map((hex, i) => [String(hex), String(i + 1)]));
}

/** All Sum Squares: digits 1-9 once each, any signs, rows / columns summing as asked. */
export function solveSumSquare(spec, limit = 5) {
  const out = [];
  const grid = Array(9).fill(null);
  const used = new Set();
  const rec = (i) => {
    if (out.length >= limit) return;
    if (i === 9) { out.push([...grid]); return; }
    const r = Math.floor(i / 3), c = i % 3, k = `${r},${c}`;
    const opts = spec.givens[k] !== undefined ? [Number(spec.givens[k])] : [...Array(9)].flatMap((_, d) => [d + 1, -(d + 1)]);
    for (const v of opts) {
      if (used.has(Math.abs(v))) continue;
      grid[i] = v;
      if (c === 2 && grid[i - 2] + grid[i - 1] + v !== spec.rows[r]) continue;
      if (r === 2 && grid[c] + grid[3 + c] + v !== spec.cols[c]) continue;
      used.add(Math.abs(v));
      rec(i + 1);
      used.delete(Math.abs(v));
    }
    grid[i] = null;
  };
  rec(0);
  return out.map((g) => Object.fromEntries(g.map((v, i) => [`${Math.floor(i / 3)},${i % 3}`, String(v)])));
}

/** All Cross-Number fillings (values -60..60) that make the six equations true. */
export function solveCrossNumber(spec, limit = 5) {
  const out = [];
  const N = [...Array(9)].map((_, i) => { const g = spec.givens[`${Math.floor(i / 3)},${i % 3}`]; return g === undefined ? null : Number(g); });
  const at = (r, c) => r * 3 + c;
  const ap = (op, a, b) => (op === '+' ? a + b : a - b);
  const eqs = [];
  for (let i = 0; i < 3; i++) { eqs.push([at(i, 0), spec.rowOps[i], at(i, 1), at(i, 2)]); eqs.push([at(0, i), spec.colOps[i], at(1, i), at(2, i)]); }
  const propagate = (v) => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [a, op, b, c] of eqs) {
        const known = [a, b, c].filter((x) => v[x] !== null).length;
        if (known === 3 && ap(op, v[a], v[b]) !== v[c]) return false;
        if (known === 2) {
          if (v[c] === null) v[c] = ap(op, v[a], v[b]);
          else if (v[b] === null) v[b] = op === '+' ? v[c] - v[a] : v[a] - v[c];
          else v[a] = op === '+' ? v[c] - v[b] : v[c] + v[b];
          changed = true;
        }
      }
    }
    return true;
  };
  const rec = (v) => {
    if (out.length >= limit) return;
    if (!propagate(v)) return;
    const i = v.indexOf(null);
    if (i < 0) { out.push(v); return; }
    for (let x = -60; x <= 60; x++) { const w = [...v]; w[i] = x; rec(w); }
  };
  rec(N);
  return out.map((v) => Object.fromEntries(v.map((x, i) => [`${Math.floor(i / 3)},${i % 3}`, String(x)])));
}

/** All Magic Squares (lines sum to target) from the given numbers. */
export function solveMagic(spec) {
  const out = [];
  const nums = spec.nums, used = Array(9).fill(false), g = Array(9).fill(0);
  const rec = (i) => {
    if (i === 9) { if (LINES3.every((ln) => ln.reduce((t, [r, c]) => t + g[r * 3 + c], 0) === spec.target)) out.push([...g]); return; }
    for (let j = 0; j < 9; j++) { if (used[j]) continue; used[j] = true; g[i] = nums[j]; rec(i + 1); used[j] = false; }
  };
  rec(0);
  return out.map((v) => Object.fromEntries(v.map((x, i) => [`${Math.floor(i / 3)},${i % 3}`, String(x)])));
}

/** Every single placement that satisfies an Integer-Tac-Toe puzzle's goal. */
export function solveTtt(spec) {
  const vals = spec.mover === 'pos' ? [1, 2, 3] : [-1, -2, -3];
  const out = [];
  spec.board.forEach((row, r) => row.forEach((v, c) => {
    if (v !== '') return;
    for (const x of vals) { const sol = { [`${r},${c}`]: String(x) }; if (validateSolution(spec, sol).length === 0) out.push(sol); }
  }));
  return out;
}

export function deriveC9(spec) {
  if (spec.type === 'hexpath') return solveHexPath(spec);
  if (spec.type === 'sumsq') { const s = solveSumSquare(spec); if (s.length !== 1) throw new Error(`${s.length} Sum Square answers`); return s[0]; }
  if (spec.type === 'crossnum') { const s = solveCrossNumber(spec); if (s.length < 1) throw new Error('no cross-number answer'); return { ...s[0], __count: s.length }; }
  if (spec.type === 'magic') { const s = solveMagic(spec); if (!s.length) throw new Error('no magic square'); return { ...s[0], __count: s.length }; }
  if (spec.type === 'ttt') { const s = solveTtt(spec); if (s.length !== 1) throw new Error(`${s.length} Tic-Tac-Toe answers`); return s[0]; }
  throw new Error(`not a Ch 9 type: ${spec.type}`);
}
