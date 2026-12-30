import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fetchScratch, saveScratch } from '../api';
import { newer, thin, type ScratchData, type Stroke } from '../../netlify/functions/_scratch';
import { DEFAULT_SIZE, highest, keepLook, levelled, moveDown, pageLooks, roomAbove, setLook, snapToGrid, tidy, writingSize, type Ink } from '../ink';

const COLORS = [
  { c: '#1e2a3a', name: 'Navy' },
  { c: '#d13b3b', name: 'Red' },
  { c: '#2955a5', name: 'Blue' },
];
const WIDTHS = [{ w: 2.2, name: 'Thin' }, { w: 4.5, name: 'Thick' }];
const SAVE_DELAY = 1500;
const GLIDE = 220; // ms for a line to slide onto the grid
const KEEPALIVE_LIMIT = 60_000; // browsers refuse keepalive bodies over 64 KB; the local copy covers bigger pages
const MAX_Y = 4.9; // the page can grow to 4.9 page-widths tall (the server accepts up to 5)
/** The grid: 16 squares across, so one digit fits in one square on the iPad (never under 28 px on phones). */
const squarePx = (w: number) => Math.max(28, Math.round(w / 16));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Lowest point of any stroke, in page-width units. */
const lowest = (strokes: Stroke[]) => strokes.reduce((m, s) => { for (let i = 1; i < s.p.length; i += 3) if (s.p[i] > m) m = s.p[i]; return m; }, 0);

const localKey = (id: string) => `ba.scratch.${id}`;
const readLocal = (id: string): ScratchData | null => {
  try {
    const raw = localStorage.getItem(localKey(id));
    return raw ? (JSON.parse(raw) as ScratchData) : null;
  } catch {
    return null;
  }
};
const writeLocal = (id: string, d: ScratchData) => {
  try {
    localStorage.setItem(localKey(id), JSON.stringify(d));
  } catch {
    /* storage full or blocked: the server copy still saves */
  }
};

// the kid's usual writing size on this device: a new page starts with the right line thickness
const SIZE_KEY = 'ba.ink.size';
const readSize = () => {
  try {
    const v = Number(localStorage.getItem(SIZE_KEY));
    return v >= 10 && v <= 180 ? v : DEFAULT_SIZE;
  } catch {
    return DEFAULT_SIZE;
  }
};
const writeSize = (v: number) => {
  try {
    localStorage.setItem(SIZE_KEY, String(Math.round(v)));
  } catch {
    /* only a convenience */
  }
};

/** Draws strokes, tidied (see ink.ts), onto a canvas whose CSS width is `cssW`. */
function paint(ctx: CanvasRenderingContext2D, strokes: Stroke[], cssW: number) {
  const looks = pageLooks(strokes, readSize());
  strokes.forEach((s, i) => drawInk(ctx, looks[i], s.c, cssW));
}
function drawInk(ctx: CanvasRenderingContext2D, { pts: p, w, dot }: Ink, color: string, cssW: number) {
  const k = cssW / 1000;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.beginPath();
  if (dot) {
    ctx.arc(p[0][0] * k, p[0][1] * k, (w * k) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.lineWidth = w * k;
  ctx.moveTo(p[0][0] * k, p[0][1] * k);
  for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0] * k, p[i][1] * k, ((p[i][0] + p[i + 1][0]) / 2) * k, ((p[i][1] + p[i + 1][1]) / 2) * k);
  const end = p[p.length - 1];
  ctx.lineTo(end[0] * k, end[1] * k);
  ctx.stroke();
}

type Action = { add: Stroke } | { erased: { i: number; s: Stroke }[] };

/**
 * A blank rough-work page for one problem. Apple Pencil draws (with pressure); once a pencil has touched
 * the page, fingers no longer draw (palm rejection). Every change is kept on the iPad at once and saved to
 * the server shortly after, and again when the page is closed or hidden. Nothing ever clears the page.
 */
export function RoughNote({ level, chapter, n, hint, onBack }: { level: number; chapter: number; n: number; hint?: string; onBack: () => void }) {
  const id = `${level}-c${chapter}-${n}`;
  const wrap = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null); // on top: only the stroke being written, redrawn as it is smoothed
  const strokes = useRef<Stroke[]>([]);
  const updatedAt = useRef(0);
  const undo = useRef<Action[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState(COLORS[0].c);
  const [width, setWidth] = useState(WIDTHS[1].w); // thick by default (easier to read on the iPad)
  const [status, setStatus] = useState<'loading' | 'saved' | 'saving' | 'local'>('loading');
  const penSeen = useRef(false);
  const drawing = useRef<{ id: number; s: Stroke | null; size: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const size = useRef({ w: 0, h: 0 }); // the visible part of the page
  // The page is taller than the screen and scrolls. The canvas only covers the visible part (a canvas the size
  // of the whole page would be too big for iPad Safari) and is redrawn shifted by the scroll position.
  const [pageH, setPageH] = useState(0);
  const [edge, setEdge] = useState({ top: true, bottom: true });
  const [showHint, setShowHint] = useState(false);
  const touches = useRef(new Map<number, number>()); // finger id -> last y, for finger scrolling
  const scrolling = useRef(false);
  const glide = useRef<{ frame: number; end: () => void } | null>(null); // a line sliding onto the grid

  /** A cleared layer, shifted by the scroll position. */
  const layer = useCallback((cv: HTMLCanvasElement) => {
    const ctx = cv.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.current.w, size.current.h);
    ctx.translate(0, -(wrap.current?.scrollTop ?? 0));
    return ctx;
  }, []);
  const redrawLive = useCallback(() => {
    if (!live.current) return;
    const ctx = layer(live.current);
    const d = drawing.current;
    if (d?.s) drawInk(ctx, tidy(d.s, d.size, true), d.s.c, size.current.w);
  }, [layer]);
  const redraw = useCallback(() => {
    if (!canvas.current) return;
    paint(layer(canvas.current), strokes.current, size.current.w);
    redrawLive();
  }, [layer, redrawLive]);

  // always a blank screen of room below the lowest stroke (up to the page limit)
  const pageHeight = () => {
    const { w, h } = size.current;
    return Math.round(Math.min(MAX_Y * w, Math.max(h, lowest(strokes.current) * w + h)));
  };
  const grow = useCallback(() => {
    if (size.current.w) setPageH(pageHeight());
  }, []);

  const onScroll = useCallback(() => {
    const el = wrap.current;
    if (!el) return;
    redraw();
    setEdge({ top: el.scrollTop <= 1, bottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 1 });
  }, [redraw]);
  useLayoutEffect(onScroll, [pageH, onScroll]);

  /** Adds blank squares above when the writing is close to the top: everything moves down the page. */
  const makeRoom = useCallback(() => {
    const { w } = size.current;
    if (!w) return 0;
    const sq = squarePx(w);
    const px = roomAbove(strokes.current, sq / w, lowest(strokes.current), MAX_Y) * sq;
    if (px) {
      const all = new Set(strokes.current);
      for (const a of undo.current) for (const s of 'add' in a ? [a.add] : a.erased.map((x) => x.s)) all.add(s);
      moveDown(all, px / w);
    }
    return px;
  }, []);

  // size the canvas to the visible page (sharp on retina)
  useLayoutEffect(() => {
    const el = wrap.current, cv = canvas.current;
    if (!el || !cv) return;
    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w, h };
      el.style.setProperty('--sq', `${squarePx(w)}px`);
      for (const c of [cv, live.current!]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      grow();
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [redraw, grow]);

  const scrollBy = (dy: number) => wrap.current?.scrollBy({ top: dy, behavior: 'smooth' });

  // iPad Safari starts a text selection / magnifier on a long press unless the touch itself is cancelled.
  // (React's touch listeners are passive, so this one is added by hand.) Pointer events still fire.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const stop = (e: Event) => e.preventDefault();
    cv.addEventListener('touchstart', stop, { passive: false });
    cv.addEventListener('touchmove', stop, { passive: false });
    document.addEventListener('selectstart', stop);
    return () => {
      cv.removeEventListener('touchstart', stop);
      cv.removeEventListener('touchmove', stop);
      document.removeEventListener('selectstart', stop);
    };
  }, []);

  const push = useCallback(
    async (keepalive = false) => {
      if (!dirty.current) return;
      const data: ScratchData = { strokes: strokes.current, updatedAt: updatedAt.current };
      const big = JSON.stringify(data).length > KEEPALIVE_LIMIT;
      setStatus('saving');
      try {
        await saveScratch(level, chapter, n, data, keepalive && !big);
        if (updatedAt.current === data.updatedAt) {
          dirty.current = false;
          setStatus('saved');
        }
      } catch {
        setStatus('local'); // kept on this device; uploaded next time
      }
    },
    [level, chapter, n],
  );

  // load: the newer of this iPad's copy and the server's copy; upload the local one if it is newer
  useEffect(() => {
    let live = true;
    const local = readLocal(id);
    fetchScratch(level, chapter, n)
      .catch(() => null)
      .then((server) => {
        if (!live) return;
        const best = newer(server && server.updatedAt ? server : null, local);
        strokes.current = best?.strokes ?? [];
        updatedAt.current = best?.updatedAt ?? 0;
        makeRoom(); // a note from before pages had room above
        grow();
        redraw();
        if (best && best === local && (!server || local!.updatedAt > server.updatedAt)) {
          dirty.current = true;
          void push();
        } else setStatus(server ? 'saved' : 'local');
      });
    return () => {
      live = false;
    };
  }, [id, level, chapter, n, redraw, grow, makeRoom, push]);

  const changed = useCallback(() => {
    updatedAt.current = Math.max(Date.now(), updatedAt.current + 1);
    dirty.current = true;
    grow();
    writeLocal(id, { strokes: strokes.current, updatedAt: updatedAt.current });
    setStatus('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void push(), SAVE_DELAY);
  }, [id, push, grow]);

  // save straight away when the page is hidden (app switch, lock) or the note is closed
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && void push(true);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      window.clearTimeout(timer.current);
      void push(true);
    };
  }, [push]);

  const pos = (e: PointerEvent | React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const w = size.current.w || 1;
    const pressure = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;
    const top = wrap.current?.scrollTop ?? 0;
    // clamped: a point dragged off the page would make the server refuse the whole save
    return [clamp((e.clientX - r.left) / w, 0, 1), clamp((e.clientY - r.top + top) / w, 0, MAX_Y), pressure];
  };

  const eraseAt = (x: number, y: number) => {
    const rad = 14 / (size.current.w || 1);
    const gone: { i: number; s: Stroke }[] = [];
    const looks = pageLooks(strokes.current, readSize()); // rub out what is seen: a snapped line is not where it was drawn
    strokes.current = strokes.current.filter((s, i) => {
      if (!looks[i].pts.some((q) => (q[0] / 1000 - x) ** 2 + (q[1] / 1000 - y) ** 2 <= rad * rad)) return true;
      gone.push({ i, s });
      return false;
    });
    if (gone.length) {
      undo.current.push({ erased: gone });
      setCanUndo(true);
      redraw();
      changed();
    }
  };

  /** A long level line slides softly onto the grid; it is saved there at once. */
  const snap = (s: Stroke) => {
    const { w } = size.current;
    const all = pageLooks(strokes.current, readSize());
    const from = all[all.length - 1];
    const y = snapToGrid(from, all.slice(0, -1), squarePx(w) / w);
    if (y === null) return;
    s.y = y;
    const to = levelled(from.pts, y);
    const draw = (k: number) => {
      setLook(s, { ...from, pts: k === 1 ? to : from.pts.map((q, i) => [q[0], q[1] + (to[i][1] - q[1]) * k]) });
      redraw();
    };
    const end = () => {
      if (glide.current) cancelAnimationFrame(glide.current.frame);
      glide.current = null;
      draw(1);
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return end();
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.max(0, now - start) / GLIDE;
      if (t >= 1) return end();
      draw(1 - (1 - t) ** 3);
      glide.current = { frame: requestAnimationFrame(step), end };
    };
    glide.current = { frame: requestAnimationFrame(step), end };
  };
  useEffect(() => () => void (glide.current && cancelAnimationFrame(glide.current.frame)), []);

  const capture = (e: React.PointerEvent) => {
    try {
      canvas.current!.setPointerCapture(e.pointerId);
    } catch {
      /* not a real pointer (tests) */
    }
  };
  const down = (e: React.PointerEvent) => {
    if (e.pointerType === 'pen') penSeen.current = true;
    else if (e.pointerType === 'touch') {
      // Fingers scroll: one finger once a pencil has been used (palm rejection), otherwise two fingers.
      touches.current.set(e.pointerId, e.clientY);
      if (penSeen.current || touches.current.size >= 2) {
        e.preventDefault();
        capture(e);
        const d = drawing.current;
        if (d && d.s && d.id !== e.pointerId) {
          drawing.current = null; // the first finger had started a line: it was the start of a scroll
          redraw();
        }
        scrolling.current = true;
        return;
      }
    }
    if (drawing.current) return;
    e.preventDefault();
    glide.current?.end(); // the next stroke never waits for a line to arrive
    capture(e);
    const [x, y, pr] = pos(e);
    if (tool === 'eraser') {
      drawing.current = { id: e.pointerId, s: null, size: 0 };
      eraseAt(x, y);
      return;
    }
    const s: Stroke = { c: color, w: width, p: [x, y, pr] };
    // the line thickness follows the size of the writing just before this stroke
    drawing.current = { id: e.pointerId, s, size: writingSize(strokes.current.slice(-10)) ?? readSize() };
    redrawLive();
  };
  const move = (e: React.PointerEvent) => {
    const t = touches.current;
    if (scrolling.current && t.has(e.pointerId)) {
      const dy = e.clientY - t.get(e.pointerId)!;
      t.set(e.pointerId, e.clientY);
      if (wrap.current) wrap.current.scrollTop -= dy / t.size;
      return;
    }
    if (t.has(e.pointerId)) t.set(e.pointerId, e.clientY);
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const [x, y, pr] = pos(ev);
      if (!d.s) {
        eraseAt(x, y);
        continue;
      }
      d.s.p.push(x, y, pr);
    }
    if (d.s) redrawLive();
  };
  const up = (e: React.PointerEvent) => {
    if (touches.current.delete(e.pointerId) && touches.current.size === 0) scrolling.current = false;
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    drawing.current = null;
    if (!d.s) return;
    const s = { ...d.s, p: thin(d.s.p) };
    keepLook(s, d.size); // the same size as while writing, so nothing jumps when the pencil lifts
    strokes.current = [...strokes.current, s];
    const usual = writingSize(strokes.current.slice(-10));
    if (usual) writeSize(usual);
    undo.current.push({ add: s });
    setCanUndo(true);
    const added = makeRoom();
    if (added && wrap.current && spacer.current) {
      // the page grew above: scroll down by the same amount in the same frame, so nothing moves on the screen
      spacer.current.style.height = `${Math.max(0, pageHeight() - size.current.h)}px`;
      wrap.current.scrollTop += added;
    }
    redraw();
    snap(s);
    changed();
  };

  const doUndo = () => {
    glide.current?.end();
    const a = undo.current.pop();
    if (!a) return;
    if ('add' in a) strokes.current = strokes.current.filter((s) => s !== a.add);
    else {
      const next = [...strokes.current];
      for (const { i, s } of [...a.erased].reverse()) next.splice(Math.min(i, next.length), 0, s);
      strokes.current = next;
    }
    setCanUndo(undo.current.length > 0);
    redraw();
    changed();
  };

  return (
    <div className="rough">
      <div className="rough-bar">
        <button type="button" className="rough-back" onClick={onBack}>↩ Question</button>
        <div className="rough-tools" role="toolbar" aria-label="Rough note tools">
          <button type="button" className={`rt${tool === 'pen' ? ' on' : ''}`} aria-pressed={tool === 'pen'} onClick={() => setTool('pen')}>✏️ Pen</button>
          <button type="button" className={`rt${tool === 'eraser' ? ' on' : ''}`} aria-pressed={tool === 'eraser'} onClick={() => setTool('eraser')}>🧽 Eraser</button>
          <button type="button" className="rt" disabled={!canUndo} onClick={doUndo}>↶ Undo</button>
          <span className="rt-sep" />
          {COLORS.map((k) => (
            <button key={k.c} type="button" className={`rt-color${color === k.c && tool === 'pen' ? ' on' : ''}`} style={{ background: k.c }} aria-label={`${k.name} ink`} aria-pressed={color === k.c} onClick={() => { setColor(k.c); setTool('pen'); }} />
          ))}
          {WIDTHS.map((k) => (
            <button key={k.w} type="button" className={`rt-width${width === k.w && tool === 'pen' ? ' on' : ''}`} aria-label={`${k.name} line`} aria-pressed={width === k.w} onClick={() => { setWidth(k.w); setTool('pen'); }}>
              <span style={{ height: k.w * 1.6 }} />
            </button>
          ))}
        </div>
        <span className={`rough-status rs-${status}`} aria-live="polite">
          {status === 'saved' ? 'Saved ✓' : status === 'saving' ? 'Saving…' : status === 'local' ? 'Saved on this device' : 'Loading…'}
        </span>
        {hint && (
          <button type="button" className={`rt rough-hint-btn${showHint ? ' on' : ''}`} aria-expanded={showHint} onClick={() => setShowHint((v) => !v)}>💡 Hint</button>
        )}
      </div>
      <div className="rough-area">
        <div className="rough-page" ref={wrap} onScroll={onScroll}>
          <div className="rough-sheet">
            <canvas
              ref={canvas}
              className={tool === 'eraser' ? 'erasing' : ''}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              aria-label="Rough note page. Draw here."
            />
            <canvas ref={live} className="rough-live" aria-hidden="true" />
          </div>
          <div className="rough-spacer" ref={spacer} style={{ height: Math.max(0, pageH - size.current.h) }} />
        </div>
        <div className="rough-scroll">
          <button type="button" aria-label="Scroll up" disabled={edge.top} onClick={() => scrollBy(-size.current.h * 0.8)}>▲</button>
          <button type="button" aria-label="More paper below" disabled={edge.bottom} onClick={() => scrollBy(size.current.h * 0.8)}>▼</button>
        </div>
        {hint && showHint && (
          <button type="button" className="rough-hint" onClick={() => setShowHint(false)} aria-label="Hint. Tap to close.">
            <b>💡 Hint</b> {hint}
          </button>
        )}
      </div>
    </div>
  );
}

/** A small read-only picture of a problem's rough page (for the solved-problem review). */
export function RoughThumb({ level, chapter, n }: { level: number; chapter: number; n: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [has, setHas] = useState(false);
  useEffect(() => {
    let live = true;
    const local = readLocal(`${level}-c${chapter}-${n}`);
    fetchScratch(level, chapter, n)
      .catch(() => null)
      .then((server) => {
        const best = newer(server && server.updatedAt ? server : null, local);
        if (!live || !best?.strokes.length || !cv.current) return;
        setHas(true);
        const top = highest(best.strokes) - 0.03; // without the blank rows above the writing
        const maxY = Math.max(0.4, lowest(best.strokes) - top) + 0.03;
        const W = Math.round(360 * Math.min(1, 480 / (360 * maxY))); // a tall page is shrunk to fit, not cut off
        const H = Math.round(W * maxY);
        const dpr = window.devicePixelRatio || 1;
        cv.current.width = W * dpr;
        cv.current.height = H * dpr;
        cv.current.style.width = `${W}px`;
        cv.current.style.height = `${H}px`;
        const ctx = cv.current.getContext('2d')!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, -top * W * dpr);
        paint(ctx, best.strokes, W);
      });
    return () => {
      live = false;
    };
  }, [level, chapter, n]);
  return (
    <div className={has ? 'rough-thumb-wrap' : 'rough-thumb none'}>
      {has && <h4>Rough work</h4>}
      <div className={`rough-thumb${has ? '' : ' none'}`}>
        <canvas ref={cv} />
      </div>
    </div>
  );
}
