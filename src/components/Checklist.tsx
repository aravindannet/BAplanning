import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LEVELS, PLANS, isBoxDone } from '../plans';
import type { Box, Chapter } from '../types';
import { Beast } from './icons';
import { LABEL, TaskRow } from './TaskRow';
import { stepLocks, type LockReason } from '../../netlify/functions/_gate';
import { isMusicWanted, setMusicWanted } from '../sound';

/** "Online practice", or "Online practice in box 2" when the card is in another box than the one on screen. */
export function cardName(chapter: Chapter, taskId: string, hereBoxId?: string): string {
  const i = chapter.boxes.findIndex((b) => b.tasks.some((t) => t.id === taskId));
  const task = chapter.boxes[i]?.tasks.find((t) => t.id === taskId);
  if (!task) return 'the earlier cards';
  return `${LABEL[task.type]}${chapter.boxes[i].id === hereBoxId ? '' : ` in box ${i + 1}`}`;
}

/**
 * One box. The right-hand panel must never scroll, so the box measures itself: if its content is
 * taller than the space it was given, it steps down a density level (smaller icons and type) until
 * everything fits, and re-measures when the window is resized.
 */
function BoxView({ box, index, total, complete, done, onToggle, available, solved, onOpenProblem, learn, onOpenLearn, learned, stars, lock, tried, onResetTask, waiting, onSkip, onLock, peeking }: { peeking: Set<string>; onLock: (taskId: string) => void; waiting: Record<string, string>; onSkip: (taskId: string) => void; tried: Set<number>; onResetTask: (taskId: string) => void; box: Box; index: number; total: number; complete: boolean; done: Set<string>; onToggle: (id: string) => void; available: Set<number>; solved: Set<number>; onOpenProblem: (n: number, list: { n: number; optional: boolean }[]) => void; learn: Set<number>; onOpenLearn: (pages: number[], taskId: string) => void; learned: Set<string>; stars: Record<string, number>; lock: Props['lock'] }) {
  const ref = useRef<HTMLElement>(null);
  const [density, setDensity] = useState(0);
  const [epoch, setEpoch] = useState(0);

  // fit again when the window changes, and once the web fonts arrive (they change the text size after the
  // first measurement on a fresh page load)
  useEffect(() => {
    let live = true;
    const refit = () => {
      if (!live) return;
      setDensity(0);
      setEpoch((e) => e + 1);
    };
    window.addEventListener('resize', refit);
    document.fonts?.addEventListener('loadingdone', refit);
    void document.fonts?.ready.then(refit);
    return () => {
      live = false;
      window.removeEventListener('resize', refit);
      document.fonts?.removeEventListener('loadingdone', refit);
    };
  }, []);

  // When the problem data arrives or changes (coins gain stars, locks open), the box's content changes
  // size, so start the fit again from the roomiest density.
  const contentKey = `${available.size}/${solved.size}/${tried.size}/${learn.size}/${learned.size}/${Object.keys(lock).length}/${Object.values(stars).join(',')}/${box.tasks.map((t) => `${done.has(t.id)}${peeking.has(t.id)}${waiting[t.id] ?? ''}`).join()}`;
  const firstKey = useRef(contentKey);
  useEffect(() => {
    if (firstKey.current === contentKey) return;
    firstKey.current = contentKey;
    setDensity(0);
    setEpoch((e) => e + 1);
  }, [contentKey]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // task cards clip their own content, so check each card body as well as the box itself
    const over =
      el.scrollHeight > el.clientHeight + 1 ||
      [...el.querySelectorAll<HTMLElement>('.task-body')].some((b) => b.scrollHeight > b.clientHeight + 1);
    if (over && density < 7) setDensity(density + 1);
  }, [density, epoch]);

  return (
    <section ref={ref} className={`box paper d${density}${complete ? ' complete' : ' current'}`}>
      <div className="box-head">
        <span className="box-count">Box {index + 1} of {total}</span>
        <h2>{box.title}</h2>
        {box.enrichment && <span className="tag">Enrichment</span>}
        {box.extra && <span className="tag extra">Extra</span>}
        {complete && <span className="done-flag">✓ Done!</span>}
        {box.standards.length > 0 && <span className="standards">{box.standards.join(', ')}</span>}
      </div>
      <div className="tasks" style={{ ['--cols' as string]: box.tasks.length }}>
        {box.tasks.map((t, i) => (
          <TaskRow key={t.id} task={t} index={i} done={done.has(t.id)} onToggle={() => onToggle(t.id)} available={available} solved={solved} onOpenProblem={onOpenProblem} learn={learn} onOpenLearn={onOpenLearn} learned={learned} stars={stars} lock={lock} tried={tried} onReset={() => onResetTask(t.id)} waiting={waiting[t.id]} onSkip={() => onSkip(t.id)} peeking={peeking.has(t.id)} onLock={() => onLock(t.id)} />
        ))}
      </div>
    </section>
  );
}

interface Props {
  level: number;
  chapterNo: number;
  boxNo: number | null;
  done: Record<number, Set<string>>;
  onToggle: (box: Box, taskId: string) => void;
  onChapterAll: (chapterNo: number, done: boolean) => void;
  onNavigate: (level: number | null, chapter?: number, box?: number) => void;
  available: Set<number>;
  solved: Set<number>;
  tried: Set<number>;
  onResetTask: (taskId: string) => void;
  unlockAll: boolean; // local testing: no card locks
  onSkip: (taskId: string) => void; // grown-up: skip to a locked card
  peeking: string[]; // locked cards a grown-up has opened for looking
  onLock: (taskId: string) => void; // grown-up: end a look
  onOpenProblem: (n: number, list: { n: number; optional: boolean }[]) => void;
  learn: Set<number>;
  onOpenLearn: (pages: number[], taskId: string) => void;
  learned: Set<string>;
  stars: Record<string, number>;
  lock: Record<string, LockReason>;
}

/** Background music on/off. Only the music: click and answer sounds keep playing. Remembered on this device. */
function MusicButton() {
  const [on, setOn] = useState(isMusicWanted);
  return (
    <button
      type="button"
      className={`music-btn${on ? '' : ' off'}`}
      aria-pressed={on}
      aria-label={on ? 'Music is on. Tap to turn the music off.' : 'Music is off. Tap to turn the music on.'}
      onClick={() => {
        setMusicWanted(!on);
        setOn(!on);
      }}
    >
      <svg viewBox="0 0 40 40" width="26" height="26" aria-hidden="true">
        <path d="M15 29V9l17-4v19" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
        <ellipse cx="10.5" cy="29.5" rx="5.5" ry="4.3" fill="currentColor" />
        <ellipse cx="27.5" cy="24.5" rx="5.5" ry="4.3" fill="currentColor" />
        {!on && <path d="M5 5 L35 35" stroke="#D13B3B" strokeWidth="4.5" strokeLinecap="round" />}
      </svg>
    </button>
  );
}

export function Checklist({ level, chapterNo, boxNo, done, onToggle, onChapterAll, onNavigate, available, solved, onOpenProblem, learn, onOpenLearn, learned, stars, lock, tried, onResetTask, unlockAll, onSkip, peeking, onLock }: Props) {
  const plan = PLANS[level];
  const chapter = plan.chapters.find((c) => c.number === chapterNo) ?? plan.chapters[0];
  const d = done[level];
  const doneCount = chapter.boxes.filter((b) => isBoxDone(b, d)).length;

  // Which box is on screen: the one in the URL, else the first unfinished box, else the last one.
  const firstOpen = chapter.boxes.findIndex((b) => !isBoxDone(b, d));
  const idx = boxNo && boxNo >= 1 && boxNo <= chapter.boxes.length ? boxNo - 1 : firstOpen === -1 ? chapter.boxes.length - 1 : firstOpen;
  const box = chapter.boxes[idx];
  const complete = isBoxDone(box, d);
  // cards are done in order: for each locked card of this chapter, the name of the card to finish first
  const waiting: Record<string, string> = {};
  if (!unlockAll) {
    for (const [id, first] of stepLocks(chapter, d)) waiting[id] = `Finish ${cardName(chapter, first, box.id)} first`;
  }

  // NB: braces matter. An effect must return nothing or a cleanup function, and Chrome's scrollTo
  // returns a value, which makes React throw and blanks the whole page.
  // A phone swipe keeps the page where it is (`keepScroll`); the Back / Next buttons start the new box at the top.
  const keepScroll = useRef(false);
  useEffect(() => {
    if (keepScroll.current) { keepScroll.current = false; return; }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [box.id]);

  // Pin the resolved box into the URL, so finishing a box never silently flips the view to the next
  // one (the celebration dialog's "Next box" button does that on purpose).
  useEffect(() => {
    if (boxNo === null) location.replace(`#/L${level}/c${chapter.number}/b${idx + 1}`);
  }, [boxNo, level, chapter.number, idx]);

  // previous / next box, flowing across chapter boundaries
  const chapters = plan.chapters;
  const ci = chapters.indexOf(chapter);
  const prev = idx > 0 ? { c: chapter.number, b: idx } : ci > 0 ? { c: chapters[ci - 1].number, b: chapters[ci - 1].boxes.length } : null;
  const next = idx < chapter.boxes.length - 1 ? { c: chapter.number, b: idx + 2 } : ci < chapters.length - 1 ? { c: chapters[ci + 1].number, b: 1 } : null;

  const pct = (doneCount / chapter.boxes.length) * 100;

  // Back / Next (buttons and swipes); `back` makes the new box slide in from the left
  const [back, setBack] = useState(false);
  const go = (dir: -1 | 1, swipe = false) => {
    const t = dir < 0 ? prev : next;
    if (!t) return;
    keepScroll.current = swipe;
    setBack(dir < 0);
    onNavigate(level, t.c, t.b);
  };
  const goRef = useRef(go);
  goRef.current = go;

  // Phones and the iPad (any touch screen): swipe left for the next box, right for the previous one (across chapters, like the buttons).
  // Only a quick, mostly sideways swipe counts, so scrolling the page up and down is never taken for one.
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = mainRef.current;
    if (!el || typeof matchMedia !== 'function') return;
    const phone = matchMedia('(max-width: 600px), (max-height: 500px), (hover: none) and (pointer: coarse)');
    let x0 = 0, y0 = 0, t0 = 0, on = false;
    const start = (e: TouchEvent) => {
      on = phone.matches && e.touches.length === 1
        && !(e.target as Element | null)?.closest?.('nav, .strip, .pz, input, textarea, select, .overlay');
      if (!on) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    };
    const end = (e: TouchEvent) => {
      if (!on) return;
      on = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - x0, dy = t.clientY - y0;
      if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - t0 > 700) return;
      goRef.current(dx < 0 ? 1 : -1, true);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchend', end); };
  }, []);

  // On narrow screens the chapter list is a sideways-scrolling strip: bring the current chapter to the middle,
  // so the next chapters show without scrolling by hand. (Only scrolls the strip, never the page.)
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = navRef.current;
    const on = strip?.querySelector<HTMLElement>('.chapter.active');
    if (!strip || !on || strip.scrollWidth <= strip.clientWidth + 1) return;
    const s = strip.getBoundingClientRect(), a = on.getBoundingClientRect();
    strip.scrollBy({ left: a.left + a.width / 2 - (s.left + s.width / 2), behavior: 'smooth' });
  }, [level, chapter.number]);
  const allDone = doneCount === chapter.boxes.length;

  return (
    <div className="shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => onNavigate(null)} aria-label="Back to levels">
          <span>Beast</span>
          <span>Academy</span>
        </button>
        <div className="switch" role="tablist">
          {LEVELS.map((l) => (
            <button key={l} role="tab" aria-selected={l === level} className={l === level ? 'active' : ''} onClick={() => onNavigate(l, 1)}>
              Level {l}
            </button>
          ))}
        </div>
        <div className="side-label">CHAPTERS</div>
        <nav ref={navRef}>
          {plan.chapters.map((c) => {
            const n = c.boxes.filter((b) => isBoxDone(b, d)).length;
            const full = n === c.boxes.length;
            return (
              <button
                key={c.id}
                className={`chapter${c.number === chapter.number ? ' active' : ''}${full ? ' full' : n > 0 ? ' part' : ''}`}
                style={{ ['--p' as string]: `${(n / c.boxes.length) * 100}%` }}
                data-tip={`${n} of ${c.boxes.length} boxes done`}
                onClick={() => onNavigate(level, c.number)}
              >
                <span className="num">{full ? '✓' : c.number}</span>
                <span className="name">{c.title}</span>
                {n > 0 && <span className="count">{full ? 'Done!' : `${n}/${c.boxes.length}`}</span>}
              </button>
            );
          })}
        </nav>
        <Beast className="side-beast" />
      </aside>

      <main className="main" ref={mainRef}>
        <div className={`content${back ? ' from-left' : ''}`}>
          <header className="banner">
            <button className="menu-ic" onClick={() => onNavigate(null)} aria-label="Back to levels">☰</button>
            <div className="banner-titles">
              <div className="eyebrow">Level {level} · Chapter {chapter.number}</div>
              <h1>{chapter.title}</h1>
            </div>
            <MusicButton />
            <button className={`all-btn${allDone ? ' undo' : ''}`} onClick={() => onChapterAll(chapter.number, !allDone)}>
              {allDone ? '↺ Undo all' : '✓ Complete whole chapter'}
            </button>
            <div className="xp" role="progressbar" aria-valuemin={0} aria-valuemax={chapter.boxes.length} aria-valuenow={doneCount}>
              <div className="xp-fill" style={{ width: `${pct}%` }} />
              <span key={doneCount}>{doneCount} / {chapter.boxes.length}</span>
            </div>
          </header>

          <div className="strip-row">
            <div className="strip" role="tablist" aria-label="Boxes in this chapter">
              {chapter.boxes.map((b, i) => {
                const isDone = isBoxDone(b, d);
                return (
                  <button
                    key={b.id}
                    role="tab"
                    aria-selected={i === idx}
                    aria-label={`Box ${i + 1}: ${b.title}${isDone ? ' (done)' : ''}`}
                    data-tip={b.title}
                    className={`dot${isDone ? ' done' : ''}${i === idx ? ' on' : ''}`}
                    onClick={() => onNavigate(level, chapter.number, i + 1)}
                  >
                    {isDone ? '✓' : i + 1}
                  </button>
                );
              })}
            </div>
          </div>

          <BoxView key={box.id} box={box} index={idx} total={chapter.boxes.length} complete={complete} done={d} onToggle={(id) => onToggle(box, id)} available={available} solved={solved} onOpenProblem={onOpenProblem} learn={learn} onOpenLearn={onOpenLearn} learned={learned} stars={stars} lock={lock} tried={tried} onResetTask={onResetTask} waiting={waiting} onSkip={onSkip} onLock={onLock} peeking={new Set(peeking)} />
        </div>

        <div className="track">
          <button className="bn" disabled={!prev} onClick={() => go(-1)}>‹ Back</button>
          <button className={`bn next${complete ? ' go' : ''}`} disabled={!next} onClick={() => go(1)}>
            Next box ›
          </button>
        </div>
      </main>
    </div>
  );
}
