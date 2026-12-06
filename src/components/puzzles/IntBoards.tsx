import { useEffect, useState } from 'react';
import { key, type Cells, type PuzzleSpec } from '../../../netlify/functions/_puzzle';
import { applyIntKey } from '../../pad';
import { NumberPad } from '../NumberPad';

type P<T extends PuzzleSpec['type']> = { spec: Extract<PuzzleSpec, { type: T }>; cells: Cells; bad: Set<string>; readOnly: boolean; onChange: (c: Cells) => void };

/** Typing into the selected square from a real keyboard too (digits, "-" for the sign, Backspace). */
function useIntKeys(selected: string | null, pick: (k: string) => void) {
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (/^\d$/.test(e.key)) pick(e.key);
      else if (e.key === '-' || e.key === '−') pick('−');
      else if (e.key === 'Backspace' || e.key === 'Delete') pick('⌫');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, pick]);
}

/**
 * Sum Squares, Cross-Number puzzles and the Magic Square: a 3×3 grid of integers typed on the number pad
 * (digits, a − key for the sign, erase). Squares that break a rule glow red; the rules, never the answer.
 */
export function IntGrid({ spec, cells, bad, readOnly, onChange }: P<'sumsq' | 'crossnum' | 'magic'>) {
  const [sel, setSel] = useState<string | null>(null);
  const givens: Cells = 'givens' in spec ? spec.givens : {};
  const maxDigits = spec.type === 'crossnum' ? 2 : 1;
  const pick = (k: string) => { if (sel && !readOnly) onChange({ ...cells, [sel]: applyIntKey(cells[sel] ?? '', k, maxDigits) }); };
  useIntKeys(readOnly ? null : sel, pick);

  const square = (r: number, c: number) => {
    const k = key(r, c);
    const given = givens[k];
    const v = given ?? cells[k] ?? '';
    const cls = ['pz-cell', 'ig-cell', given ? 'given' : '', sel === k && !readOnly ? 'sel' : '', bad.has(k) ? 'bad' : ''].filter(Boolean).join(' ');
    return (
      <button key={k} type="button" className={cls} disabled={readOnly || !!given} onClick={() => setSel(k)} aria-label={`row ${r + 1} column ${c + 1}${v ? `, ${v}` : ', empty'}`}>
        <span className="v">{v}</span>
      </button>
    );
  };

  let body;
  if (spec.type === 'crossnum') {
    // 5 × 5: numbers at even rows / columns, then the sign between them. Rows: a op b = c; columns: top op middle = bottom.
    body = (
      <div className="ig-cross" role="grid" style={{ ['--n' as string]: 3 }}>
        {[0, 1, 2, 3, 4].map((gr) => [0, 1, 2, 3, 4].map((gc) => {
          const r = gr / 2, c = gc / 2;
          if (gr % 2 === 0 && gc % 2 === 0) return square(r, c);
          let sym = '';
          if (gr % 2 === 0 && gc === 1) sym = spec.rowOps[r];
          else if (gr % 2 === 0 && gc === 3) sym = '=';
          else if (gr === 1 && gc % 2 === 0) sym = spec.colOps[c];
          else if (gr === 3 && gc % 2 === 0) sym = '=';
          return <span key={`${gr}-${gc}`} className="ig-sym" aria-hidden="true">{sym}</span>;
        }))}
      </div>
    );
  } else if (spec.type === 'sumsq') {
    body = (
      <div className="ig-sums" style={{ ['--n' as string]: 3 }}>
        <div className="ig-row">
          <span className="pz-clue corner" />
          {spec.cols.map((v, c) => <span key={c} className="pz-clue top">{v}</span>)}
        </div>
        {[0, 1, 2].map((r) => (
          <div className="ig-row" key={r}>
            <span className="pz-clue left">{spec.rows[r]}</span>
            {[0, 1, 2].map((c) => square(r, c))}
          </div>
        ))}
      </div>
    );
  } else {
    body = (
      <div className="ig-magic" role="grid" style={{ ['--n' as string]: 3 }}>
        {[0, 1, 2].map((r) => <div className="ig-row" key={r}>{[0, 1, 2].map((c) => square(r, c))}</div>)}
        <p className="ig-pool">Use each of these once: {[...spec.nums].sort((a, b) => a - b).join(', ')}</p>
      </div>
    );
  }
  return (
    <div className={`pz pz-int pz-${spec.type}`}>
      {body}
      {!readOnly && <NumberPad keys={['−']} disabled={!sel} onKey={pick} />}
      {!readOnly && <p className="pz-help">{sel ? 'Type the number. The − key makes it negative.' : 'Tap a square, then type a number.'}</p>}
    </div>
  );
}

/** Integer-Tac-Toe: tap an empty square and pick the number to place there. */
export function TttBoard({ spec, cells, bad, readOnly, onChange }: P<'ttt'>) {
  const [sel, setSel] = useState<string | null>(null);
  const values = spec.mover === 'pos' ? ['1', '2', '3'] : ['-1', '-2', '-3'];
  const place = (v: string) => { if (sel && !readOnly) onChange({ ...cells, [sel]: v }); };
  return (
    <div className="pz pz-ttt">
      <div className="ttt-grid" role="grid">
        {spec.board.map((row, r) => row.map((given, c) => {
          const k = key(r, c);
          const v = given || cells[k] || '';
          const cls = ['ttt-cell', given ? 'given' : '', !given && v ? 'mine' : '', sel === k && !readOnly ? 'sel' : '', bad.has(k) ? 'bad' : ''].filter(Boolean).join(' ');
          return (
            <button key={k} type="button" className={cls} disabled={readOnly || !!given} onClick={() => setSel(k)} aria-label={`row ${r + 1} column ${c + 1}${v ? `, ${v}` : ', empty'}`}>
              <span className="v">{v}</span>
            </button>
          );
        }))}
      </div>
      {!readOnly && (
        <div className="numpad ttt-pad" role="group" aria-label="Pick a number">
          {values.map((v) => (
            <button key={v} type="button" className={`numkey${sel && cells[sel] === v ? ' on' : ''}`} disabled={!sel} onClick={() => place(v)}>{v}</button>
          ))}
          <button type="button" className="numkey erase" disabled={!sel} onClick={() => place('')} aria-label="Erase">⌫</button>
        </div>
      )}
      {!readOnly && <p className="pz-help">{sel ? `Pick the number to place there (${spec.mover === 'pos' ? '1, 2 or 3' : '-1, -2 or -3'}).` : 'Tap an empty square. You place just one number.'}</p>}
    </div>
  );
}

/** Integer Path Puzzle: tap the hexagons from the least number to the greatest. */
export function HexPathBoard({ spec, cells, bad, readOnly, onChange }: P<'hexpath'>) {
  const n = spec.hexes.length;
  const path = Object.entries(cells).filter(([k, v]) => /^\d+$/.test(k) && Number(k) < n && /^\d+$/.test((v ?? '').trim())).sort((a, b) => Number(a[1]) - Number(b[1])).map(([k]) => Number(k));
  const toPath = (xs: number[]) => onChange(Object.fromEntries(xs.map((h, i) => [String(h), String(i + 1)])));
  const tap = (i: number) => {
    if (readOnly) return;
    const at = path.indexOf(i);
    if (at >= 0) { toPath(path.slice(0, at === path.length - 1 ? at : at + 1)); return; } // back up
    toPath([...path, i]);
  };
  const R = 34, W = Math.sqrt(3) * R;
  const pos = spec.hexes.map(([r, x]) => [x * (W / 2), r * 1.5 * R]);
  const minX = Math.min(...pos.map((p) => p[0])), minY = Math.min(...pos.map((p) => p[1]));
  const cxy = (i: number): [number, number] => [pos[i][0] - minX + W / 2 + 4, pos[i][1] - minY + R + 4];
  const pts = (x0: number, y0: number) => [...Array(6)].map((_, i) => { const a = (Math.PI / 180) * (60 * i - 90); return `${(x0 + R * Math.cos(a)).toFixed(1)},${(y0 + R * Math.sin(a)).toFixed(1)}`; }).join(' ');
  const width = Math.max(...pos.map((p) => p[0])) - minX + 2 * (W / 2) + 8;
  const height = Math.max(...pos.map((p) => p[1])) - minY + 2 * R + 8;
  const line = path.map((h) => cxy(h).map((v) => v.toFixed(1)).join(',')).join(' ');
  return (
    <div className="pz pz-hexpath">
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: `calc(${width * 1.25}px * var(--ps, 1))`, height: `calc(${height * 1.25}px * var(--ps, 1))` }} role="grid" aria-label="Integer path puzzle">
        {spec.hexes.map((_, i) => {
          const [x0, y0] = cxy(i);
          const step = path.indexOf(i) + 1;
          const cls = ['hex', 'hp', step ? 'in' : '', step && step === path.length ? 'cur' : '', bad.has(String(i)) ? 'bad' : ''].filter(Boolean).join(' ');
          return (
            <g key={i} className={cls} onClick={() => tap(i)} role="button" aria-label={`${spec.vals[i]}${step ? `, step ${step}` : ''}`}>
              <polygon points={pts(x0, y0)} />
              <text x={x0} y={y0 + 1} textAnchor="middle" dominantBaseline="central">{spec.vals[i]}</text>
            </g>
          );
        })}
        {path.length > 1 && <polyline className="hp-line" points={line} fill="none" />}
        {path.map((h, s) => { const [x0, y0] = cxy(h); return <circle key={`d${h}`} className={`hp-dot${s === path.length - 1 ? ' cur' : ''}`} cx={x0} cy={y0 + R * 0.62} r={5} />; })}
      </svg>
      {!readOnly && <p className="pz-help">{path.length ? `${path.length} of ${n}. Tap the next-greatest number (a touching hexagon). Tap the last hexagon to take it back.` : 'Start by tapping the least number in the grid.'}</p>}
    </div>
  );
}

