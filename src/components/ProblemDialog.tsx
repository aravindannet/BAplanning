import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PinRequired, checkProblem, fetchProblem, fetchReview, problemImageUrl, solutionImageUrl, type GivenHint, type ProblemView, type Review } from '../api';
import { Beast, Medal, Star, Heart, Bulb } from './icons';
import { Confetti } from './CompleteDialog';
import { PuzzleBoard } from './puzzles/PuzzleBoard';
import { ChoicePicker } from './puzzles/ChoicePicker';
import { NumberPad } from './NumberPad';
import { EMPTY_FRAC, applyIntKey, applyKey, eqText, fracText, isFracPad, type FracBoxes } from '../pad';
import { MathText, copyPlainFractions } from './MathText';
import { play, useWindowSound } from '../sound';
import { RoughNote, RoughThumb } from './RoughNote';
import { useSwipeToClose } from '../swipeClose';
import type { Cells } from '../../netlify/functions/_puzzle';

interface Props {
  level: number;
  chapter: number;
  n: number;
  list: { n: number; optional: boolean }[]; // problems of this task that have content, in order
  onSolved: () => void;
  onReset: () => void; // ask a grown-up to reset this problem
  version: number; // goes up after a reset, to load the problem afresh
  onOpen: (n: number) => void;
  onClose: () => void;
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtAnswers = (a?: Record<string, string>, cells?: Cells) => {
  const text = Object.entries(a ?? {}).map(([k, v]) => (k === 'answer' ? v : `${k}: ${v}`)).join(' · ');
  if (!cells) return text;
  const filled = Object.values(cells).filter((v) => v && v.toUpperCase() !== 'X').length;
  return `${text ? `${text} · ` : ''}board with ${filled} square${filled === 1 ? '' : 's'} filled`;
};
/** Short choices become big buttons; long lists become a dropdown. */
const asButtons = (choices: string[]) => choices.length <= 6 && choices.every((c) => c.length <= 14);

/**
 * One practice problem. Wrong answers keep the kid on the problem; from the second wrong answer
 * a hint (written from the official Beast Academy solution) is shown.
 */
export function ProblemDialog({ level, chapter, n, list, onSolved, onReset, version, onOpen, onClose }: Props) {
  const [p, setP] = useState<ProblemView | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [solved, setSolved] = useState(false);
  const [stars, setStars] = useState(3);
  const [shake, setShake] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  // every hint given for this problem (oldest first); the newest is shown, the rest behind "Earlier hints"
  const [hints, setHints] = useState<GivenHint[]>([]);
  const [showEarlier, setShowEarlier] = useState(false);
  // lives: every wrong answer breaks one of 2 hearts; every hint lights one of 3 bulbs
  const [wrong, setWrong] = useState(0);
  const [bump, setBump] = useState<{ heart: boolean; bulb: boolean } | null>(null); // the icons that just changed animate
  const latest = hints.length ? hints[hints.length - 1] : null;
  const [cells, setCells] = useState<Cells>({});
  const [wrongParts, setWrongParts] = useState<Set<string>>(new Set());
  const first = useRef<HTMLInputElement>(null);
  // number-pad answers: the pad types into the box last tapped (the first one to start with)
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [active, setActive] = useState<string | null>(null);
  // fraction answers: three boxes per part (whole, top, bottom); the pad types into the box last tapped
  const [frac, setFrac] = useState<Record<string, FracBoxes>>({});
  const [fracBox, setFracBox] = useState<keyof FracBoxes>('w');
  const setFracPart = (label: string, b: FracBoxes) => {
    setFrac((f) => ({ ...f, [label]: b }));
    setAnswers((a) => ({ ...a, [label]: fracText(b) }));
  };
  // "find two ways" answers: two rows of ☐ − ☐ = ☐ (six boxes); the pad types into the box last tapped
  const [eqVals, setEqVals] = useState<Record<string, string[]>>({});
  const [eqBox, setEqBox] = useState(0);
  const setEqPart = (label: string, v: string[]) => {
    setEqVals((e) => ({ ...e, [label]: v }));
    setAnswers((a) => ({ ...a, [label]: eqText(v) }));
  };
  const eqInput = (label: string, i: number) => {
    const v = eqVals[label] ?? [];
    const on = (active ?? padParts[0]?.label) === label && eqBox === i;
    return (
      <input
        ref={i === 0 ? (el) => { first.current = el; } : undefined}
        className={`frac-box eq-box${on ? ' on' : ''}`}
        value={(v[i] ?? '').replace('-', '−')}
        onChange={(e) => {
          const t = e.target.value.replace(/−/g, '-');
          if (!/^-?\d{0,2}$/.test(t)) return;
          const nv = [...v]; nv[i] = t; setEqPart(label, nv);
        }}
        onFocus={() => { setActive(label); setEqBox(i); }}
        inputMode="none"
        autoComplete="off"
        aria-label={`${i < 3 ? 'first' : 'second'} equation, box ${(i % 3) + 1}`}
      />
    );
  };
  /** One of the three boxes of a fraction answer (the pad types into the one last tapped; a real keyboard types too). */
  const fracInput = (label: string, box: keyof FracBoxes, isFirst = false) => {
    const b = frac[label] ?? EMPTY_FRAC;
    const on = (active ?? padParts[0]?.label) === label && fracBox === box;
    return (
      <input
        ref={isFirst ? (el) => { first.current = el; } : undefined}
        className={`frac-box ${box}${on ? ' on' : ''}`}
        value={b[box]}
        onChange={(e) => setFracPart(label, { ...b, [box]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
        onFocus={() => {
          setActive(label);
          setFracBox(box);
        }}
        inputMode="none"
        autoComplete="off"
        aria-label={box === 'w' ? 'whole number' : box === 'n' ? 'top of the fraction' : 'bottom of the fraction'}
      />
    );
  };
  // The problem must fit on screen without scrolling: step the size down until it does (the solution
  // panel, once opened, may scroll). Re-fit when the content or the window changes.
  const dlg = useRef<HTMLDivElement>(null);
  useSwipeToClose(dlg, onClose); // phones and iPad: pull the window down to close it
  const [fit, setFit] = useState(0);
  const [fitEpoch, setFitEpoch] = useState(0);
  // rough-note page: the window flips over like a card
  const [notes, setNotes] = useState(false);
  const [flip, setFlip] = useState<'out' | 'in' | null>(null);
  const [flipped, setFlipped] = useState(false); // after the first flip, the opening animation must not replay
  useWindowSound(n); // pop on open and on moving to the next problem, pop-down on close
  const flipTo = (show: boolean) => {
    if (flip) return;
    play('flip');
    setFlip('out');
    setFlipped(true);
    window.setTimeout(() => {
      setNotes(show);
      setFlip('in');
      window.setTimeout(() => setFlip(null), 190);
    }, 190);
  };
  const [justSolved, setJustSolved] = useState(false); // confetti only for a fresh solve, not when re-opening
  const [showReview, setShowReview] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [reviewErr, setReviewErr] = useState(false);

  useEffect(() => {
    let live = true;
    setP(null);
    setAnswers({});
    setCells({});
    setSolved(false);
    setMsg(null);
    setHints([]);
    setShowEarlier(false);
    setActive(null);
    setFrac({});
    setFracBox('w');
    setEqVals({});
    setEqBox(0);
    setWrong(0);
    setBump(null);
    setWrongParts(new Set());
    setJustSolved(false);
    setShowReview(false);
    setReview(null);
    setReviewErr(false);
    fetchProblem(level, chapter, n)
      .then((v) => {
        if (!live) return;
        setP(v);
        setSolved(v.solved);
        setHints(v.hints ?? []);
        setWrong(v.attempts ?? 0);
        if (v.solved) setShowReview(true); // opening a solved problem shows its solution and history right away
      })
      .catch((e) => {
        if (live) setMsg(e instanceof PinRequired ? 'Please reload and enter the PIN.' : (e as Error).message === 'locked' ? 'This one is locked. Finish the earlier cards and problems (and Learn) first!' : 'Could not load this problem.');
      });
    return () => {
      live = false;
    };
  }, [level, chapter, n, version]);

  // load the official solution + every try once it is asked for (the server only gives it for solved problems)
  useEffect(() => {
    if (!showReview || !solved || review) return;
    let live = true;
    fetchReview(level, chapter, n)
      .then((r) => {
        if (!live) return;
        setReview(r);
        setStars(r.stars);
      })
      .catch(() => live && setReviewErr(true));
    return () => {
      live = false;
    };
  }, [showReview, solved, review, level, chapter, n]);

  useEffect(() => {
    first.current?.focus();
    first.current?.select(); // after a wrong answer the kid can just type over it
  }, [p?.n, solved, shake]);

  const SCALES = [1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6, 0.55];
  const contentKey = `${p?.n}|${solved}|${hints.length}|${showEarlier}|${msg ?? ''}|${showReview}|${wrongParts.size}|${notes}`;
  useEffect(() => {
    setFit(0);
    setFitEpoch((e) => e + 1);
  }, [contentKey]);
  useEffect(() => {
    const onResize = () => {
      setFit(0);
      setFitEpoch((e) => e + 1);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // the opened solution scrolls: a drawn scrollbar (the native one is hidden) follows the scroll position
  const barTrack = useRef<HTMLDivElement>(null);
  const barThumb = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dlg.current;
    const track = barTrack.current;
    const thumb = barThumb.current;
    if (!el || !track || !thumb || !(solved && showReview) || notes) return;
    // the rail starts below the close button (top) and stops above the window's bottom edge
    const TOP = 66, BOTTOM = 18; // px
    const measure = () => {
      const { scrollTop, scrollHeight, clientHeight } = el;
      const room = scrollHeight - clientHeight;
      track.style.display = room > 1 ? '' : 'none';
      if (room <= 1) return;
      const railH = clientHeight - TOP - BOTTOM;
      const thumbH = Math.max(48, (railH * clientHeight) / scrollHeight);
      track.style.top = `${scrollTop + TOP}px`;
      track.style.height = `${railH}px`;
      thumb.style.height = `${thumbH}px`;
      thumb.style.transform = `translateY(${(scrollTop / room) * (railH - thumbH)}px)`;
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild); // the content grows when the solution opens
    return () => {
      el.removeEventListener('scroll', measure);
      ro.disconnect();
    };
  }, [solved, showReview, notes, review]);

  useLayoutEffect(() => {
    const el = dlg.current;
    if (!el || notes || (solved && showReview)) return;
    if (el.scrollHeight > el.clientHeight + 1 && fit < SCALES.length - 1) setFit(fit + 1);
  }, [fit, fitEpoch, solved, showReview, notes]);

  const idx = list.findIndex((x) => x.n === n);
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
  const afterNext = next?.optional && idx + 2 < list.length ? list[idx + 2] : null; // dashed problems may be skipped
  const board = p?.kind === 'puzzle' && p.puzzle && p.puzzle.type !== 'logicgrid';
  const allFilled = p ? (board ? Object.values(cells).some((v) => v) : true) && p.parts.every((x) => (answers[x.label] ?? '').trim()) : false;

  const padParts = p?.parts.filter((x) => x.pad) ?? [];
  const padPart = padParts.find((x) => x.label === active) ?? padParts[0];
  const pressKey = (k: string) => {
    if (!padPart) return;
    if (padPart.eq) {
      const v = [...(eqVals[padPart.label] ?? [])];
      v[eqBox] = applyIntKey(v[eqBox] ?? '', k, 2);
      setEqPart(padPart.label, v);
      return;
    }
    if (isFracPad(padPart.pad)) {
      const b = frac[padPart.label] ?? EMPTY_FRAC;
      const cur = b[fracBox];
      setFracPart(padPart.label, { ...b, [fracBox]: k === '⌫' ? cur.slice(0, -1) : (cur + k).slice(0, 4) });
      return;
    }
    const el = inputs.current[padPart.label];
    const cur = answers[padPart.label] ?? '';
    let start = el?.selectionStart ?? cur.length, end = el?.selectionEnd ?? cur.length;
    if (document.activeElement !== el) start = end = cur.length; // not focused: add at the end
    let text = cur.slice(0, start) + cur.slice(end), caret = start; // typing replaces a selection
    if (!(k === '⌫' && start !== end)) ({ text, caret } = applyKey(text, caret, k));
    setAnswers((a) => ({ ...a, [padPart.label]: text }));
    requestAnimationFrame(() => {
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(caret, caret);
    });
  };

  // Blanks printed in the prompt as {label}: a box to type in (or, for a < / > choice, a circle that cycles when tapped),
  // drawn right where the book has the blank line or circle. Parts with a blank there get no separate answer row.
  const blankLabels = new Set([...(p?.prompt ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((l) => p?.parts.some((x) => x.label === l)));
  const promptView = (() => {
    if (!p) return null;
    if (!blankLabels.size) return <MathText text={p.prompt} />;
    let seen = 0;
    return p.prompt.split(/\{(\w+)\}/).map((bit, k) => {
      if (k % 2 === 0) return <MathText key={k} text={bit} />;
      const part = p.parts.find((x) => x.label === bit);
      if (!part) return bit;
      const at = seen++;
      const v = answers[bit] ?? '';
      if (solved) return <span key={k} className={`blank-done${part.choices ? ' circle' : ''}`}>{v || (part.choices ? '' : '\u2002')}</span>;
      if (isFracPad(part.pad)) {
        return (
          <span key={k} className={`frac-in blank-frac${padPart?.label === bit ? ' pad-active' : ''}`} role="group" aria-label={`blank ${at + 1}`}>
            {fracInput(bit, 'w', at === 0)}
            <span className="frac-stack">
              {fracInput(bit, 'n')}
              {fracInput(bit, 'd')}
            </span>
          </span>
        );
      }
      if (part.choices) {
        const order = ['', ...part.choices];
        return (
          <button key={k} type="button" className={`blank-circle${wrongParts.has(bit) ? ' bad' : ''}`} aria-label={`blank ${at + 1}: ${v || 'empty'}. Tap to change.`} onClick={() => setAnswers({ ...answers, [bit]: order[(order.indexOf(v) + 1) % order.length] })}>{v}</button>
        );
      }
      return (
        <input
          key={k}
          ref={(el) => { inputs.current[bit] = el; if (at === 0) first.current = el; }}
          className={`blank-box${wrongParts.has(bit) ? ' bad' : ''}${part.pad && (padPart?.label === bit) ? ' on' : ''}`}
          value={v}
          onChange={(e) => setAnswers({ ...answers, [bit]: e.target.value })}
          onFocus={() => setActive(bit)}
          inputMode={part.pad ? 'none' : 'text'}
          autoComplete="off"
          autoCapitalize="off"
          aria-label={`blank ${at + 1}`}
        />
      );
    });
  })();

  const submit = async () => {
    if (!p || busy || !allFilled || p.peek) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await checkProblem(level, chapter, n, answers, p.kind === 'puzzle' ? cells : undefined);
      if (r.correct) {
        play('correct');
        setStars(r.stars ?? 3);
        setSolved(true);
        setJustSolved(true);
        setReview(null);
        setHints([]);
        onSolved();
      } else {
        play('wrong');
        setShake((s) => s + 1);
        setWrong((w) => w + 1);
        setBump({ heart: wrong + 1 <= 2, bulb: Boolean(r.hint) && hints.length < 3 });
        window.setTimeout(() => setBump(null), 1200);
        setWrongParts(new Set((r.results ?? []).filter((x) => !x.ok).map((x) => x.label)));
        setMsg(p.kind === 'explain' ? 'Not quite yet. Look at the hint and try again!' : 'Not quite. Try again!');
        if (r.hint) {
          const given = { hint: r.hint, hintFrom: r.hintFrom, at: new Date().toISOString() };
          window.setTimeout(() => play('hint'), 550); // after the wrong-answer boop
          setHints((h) => [...h, given]);
        }
        else if (r.hintsLeft === false) setMsg('Not quite. You have used all of today’s hints for this one. Ask a grown-up for help!');
      }
    } catch {
      setMsg('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  // Enter: the first one checks the answer; once it is right, the next Enter goes to the next problem.
  // Not in a written explanation (Enter is a new line there), the Rough note, or a passcode window on top.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey || e.repeat || notes || !p) return;
      if ((e.target as HTMLElement).closest?.('textarea') || document.querySelector('.dialog.confirm')) return;
      e.preventDefault();
      if (!solved) void submit();
      else if (next) onOpen(next.n);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="overlay" onClick={onClose} onContextMenu={(e) => e.preventDefault()} role="dialog" aria-modal="true" aria-label={`Problem ${n}`}>
      <div ref={dlg} className={`dialog problem${solved && showReview && !notes ? ' scrolls' : ''}${notes ? ' notes' : ''}${flip ? ` flip-${flip}` : ''}${flipped ? ' settled' : ''}`} style={{ ['--ps' as string]: SCALES[fit] }} onClick={(e) => e.stopPropagation()}>
        {notes && <RoughNote level={level} chapter={chapter} n={n} hint={solved ? undefined : latest?.hint} onBack={() => flipTo(false)} />}
        {solved && showReview && !notes && (
          <div ref={barTrack} className="pb-track" style={{ display: 'none' }} aria-hidden="true">
            <div ref={barThumb} className="pb-thumb" />
          </div>
        )}
        <div className="face-front" style={notes ? { display: 'none' } : undefined} onCopy={copyPlainFractions}>
        {solved && justSolved && <Confetti />}
        <div className="problem-head">
          <span className="coin big"><Medal n={n} kind={solved ? 'green' : 'gold'} /></span>
          <span className="problem-src">{p?.book ? `Book ${p.book}` : ''}{p?.page ? ` · page ${p.page}` : ''}</span>
          {p && !(solved && !justSolved) && (
            <span
              className="lives"
              role="img"
              aria-label={`${Math.min(wrong, 2)} of 2 hearts broken, ${Math.min(hints.length, 3)} of 3 hints used`}
            >
              <span className="life-card hearts-card">
                {[0, 1].map((i) => (
                  <span key={`h${i}`} className={`life${bump?.heart && i === wrong - 1 ? ' just' : ''}`}>
                    <Heart broken={i < wrong} />
                  </span>
                ))}
              </span>
              <span className="life-card hints-card">
                {[0, 1, 2].map((i) => (
                  <span key={`b${i}`} className={`life${bump?.bulb && i === hints.length - 1 ? ' just' : ''}`}>
                    <Bulb lit={i < hints.length} />
                  </span>
                ))}
              </span>
            </span>
          )}
          <button type="button" className="rough-open" onClick={() => flipTo(true)}>📝 Rough note</button>
          <button className="x-close x-close-head" aria-label="Close" onClick={onClose}>{'✕'}</button>
        </div>
        {!p && !msg && <p className="what">Loading…</p>}
        {!p && msg && <p className="what">{msg}</p>}
        {p && (
          <>
            <div className="problem-prompt">{promptView}</div>
            {p.images.map((id) => (
              <img key={id} className="problem-img" src={problemImageUrl(id)} alt="Problem picture" onLoad={() => { setFit(0); setFitEpoch((e) => e + 1); }} />
            ))}
            {solved ? (
              <div className="problem-win">
                {p.puzzle && p.puzzle.type !== 'logicgrid' && (justSolved || review?.solutionCells) && <PuzzleBoard spec={p.puzzle} cells={justSolved ? cells : review?.solutionCells ?? {}} />}
                <div className="win-stars">{[0, 1, 2].map((i) => <Star key={i} size={i === 1 ? 72 : 56} dim={i >= stars} />)}</div>
                <h3>{stars === 3 ? 'Perfect!' : 'Correct!'}</h3>
                {next ? (
                  <>
                    <button className="bn primary" onClick={() => onOpen(next.n)}>{next.optional ? 'Try the dashed one' : 'Next problem'} {'›'}</button>
                    {afterNext && <button className="link" onClick={() => onOpen(afterNext.n)}>Skip the dashed one {'›'}</button>}
                  </>
                ) : (
                  <button className="bn primary" onClick={onClose}>All done here!</button>
                )}
                <button className="bn ghost" onClick={() => setShowReview((v) => !v)} aria-expanded={showReview}>
                  {showReview ? 'Hide solution' : '📖 Show solution'}
                </button>
                <button type="button" className="link reset-link" onClick={onReset}>↺ Reset (grown-up)</button>
                {showReview && (
                  <div className="review">
                    {reviewErr && <p className="what">Could not load the solution.</p>}
                    {!review && !reviewErr && <p className="what">Loading…</p>}
                    {review && (
                      <>
                        <div className="rv-badges">
                          <span className="rv-badge rv-badge-wrong"><span aria-hidden="true">💔</span> {review.tries} {review.tries === 1 ? 'wrong answer' : 'wrong answers'}</span>
                          <span className="rv-badge rv-badge-hint"><span aria-hidden="true">💡</span> {review.history.filter((h) => h.hint).length} hints</span>
                        </div>
                        <h4 className="rv-h"><span aria-hidden="true">🧭</span> Your tries</h4>
                        <ol className="rv-trail">
                          {review.history.map((h, i) => (
                            <li key={i} className={`rv-step ${h.kind === 'solved' ? 'rv-right' : 'rv-wrong'}`}>
                              <span className="rv-dot" aria-hidden="true">{h.kind === 'solved' ? '★' : i + 1}</span>
                              <div className="rv-card">
                                <div className="rv-top">
                                  <b className="rv-result">{h.kind === 'solved' ? '✓ Right' : '✗ Wrong'}</b>
                                  <span className="rv-when">{fmtTime(h.at)}</span>
                                </div>
                                <div className="rv-ans"><MathText text={fmtAnswers(h.answers, h.cells)} /></div>
                                {h.hint && (
                                  <div className={`rv-hint${h.hintFrom === 'book' ? ' book' : ''}`}>
                                    <span aria-hidden="true">{h.hintFrom === 'book' ? '📘' : '💡'}</span>
                                    <span><small>{h.hintFrom === 'book' ? 'Book hint' : 'Hint'}</small><MathText text={h.hint} /></span>
                                  </div>
                                )}
                              </div>
                            </li>
                          ))}
                        </ol>
                        {review.answer && (
                          <div className="rv-trophy">
                            <span className="rv-trophy-label"><span aria-hidden="true">🏆</span> The answer</span>
                            <div className="rv-trophy-val"><MathText text={review.answer} /></div>
                          </div>
                        )}
                        <RoughThumb level={level} chapter={chapter} n={n} />
                        <h4 className="rv-h"><span aria-hidden="true">📖</span> How it works</h4>
                        <div className="rv-sol"><MathText text={review.solution} /></div>
                        {review.solutionImages.map((id) => <img key={id} className="problem-img" src={solutionImageUrl(id)} alt="Solution" />)}
                      </>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <form
                className={`answer-form${shake ? ' shake' : ''}`}
                key={shake}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                {p.puzzle && <PuzzleBoard spec={p.puzzle} cells={cells} onChange={setCells} />}
                {p.parts.filter((part) => !blankLabels.has(part.label)).map((part, i) => (
                  <div key={part.label} className={`answer-row${wrongParts.has(part.label) ? ' bad' : ''}`}>
                    {(p.parts.length > 1 || p.puzzle?.type === 'logicgrid') && <span className="part-label">{part.label}</span>}
                    {part.choices && part.multi ? (
                      <div className="choices multi" role="group" aria-label={part.label}>
                        {part.choices.map((c) => {
                          const on = (answers[part.label] ?? '').split(', ').includes(c);
                          return (
                            <button key={c} type="button" aria-pressed={on} className={`choice${on ? ' on' : ''}`} onClick={() => {
                              const cur = (answers[part.label] ?? '').split(', ').filter(Boolean);
                              const next = on ? cur.filter((x) => x !== c) : [...cur, c];
                              setAnswers({ ...answers, [part.label]: part.choices!.filter((x) => next.includes(x)).join(', ') });
                            }}>
                              <MathText text={c} />
                            </button>
                          );
                        })}
                      </div>
                    ) : part.choices && asButtons(part.choices) ? (
                      <div className="choices" role="radiogroup" aria-label={part.label}>
                        {part.choices.map((c) => (
                          <button key={c} type="button" role="radio" aria-checked={answers[part.label] === c} className={`choice${answers[part.label] === c ? ' on' : ''}`} onClick={() => setAnswers({ ...answers, [part.label]: c })}>
                            <MathText text={c} />
                          </button>
                        ))}
                      </div>
                    ) : part.choices ? (
                      <ChoicePicker label={part.label} value={answers[part.label] ?? ''} choices={part.choices} onChange={(v) => setAnswers({ ...answers, [part.label]: v })} />
                    ) : p.kind === 'explain' ? (
                      <textarea
                        className="explain"
                        value={answers[part.label] ?? ''}
                        onChange={(e) => setAnswers({ ...answers, [part.label]: e.target.value })}
                        rows={4}
                        placeholder="Write your answer and explain why"
                        aria-label="Your explanation"
                      />
                    ) : part.eq ? (
                      <span className={`eq-in${padParts.length > 1 && padPart?.label === part.label ? ' pad-active' : ''}`} role="group" aria-label="Your two equations">
                        {[0, 3].map((r) => (
                          <span className="eq-row" key={r}>
                            {eqInput(part.label, r)}<b>−</b>{eqInput(part.label, r + 1)}<b>=</b>{eqInput(part.label, r + 2)}
                          </span>
                        ))}
                      </span>
                    ) : isFracPad(part.pad) ? (
                      <span className={`frac-in${padParts.length > 1 && padPart?.label === part.label ? ' pad-active' : ''}`} role="group" aria-label={p.parts.length > 1 ? `Answer ${part.label}` : 'Your answer'}>
                        {fracInput(part.label, 'w', i === 0)}
                        <span className="frac-stack">
                          {fracInput(part.label, 'n')}
                          {fracInput(part.label, 'd')}
                        </span>
                      </span>
                    ) : (
                      <input
                        ref={(el) => {
                          inputs.current[part.label] = el;
                          if (i === 0) first.current = el;
                        }}
                        className={part.pad && padParts.length > 1 && padPart?.label === part.label ? 'pad-active' : undefined}
                        value={answers[part.label] ?? ''}
                        onChange={(e) => setAnswers({ ...answers, [part.label]: e.target.value })}
                        onFocus={() => setActive(part.label)}
                        // number answers use the on-screen pad below, not the iPad keyboard (a real keyboard still types)
                        inputMode={part.pad ? 'none' : 'text'}
                        autoComplete="off"
                        autoCapitalize="off"
                        placeholder="Your answer"
                        aria-label={p.parts.length > 1 ? `Answer ${part.label}` : 'Your answer'}
                      />
                    )}
                  </div>
                ))}
                {padPart && <NumberPad keys={isFracPad(padPart.pad) ? [] : padPart.pad ?? []} onKey={pressKey} />}
                {msg && <div className="problem-msg" role="status">{msg}</div>}
                {latest && (
                  <div className={`hint${latest.hintFrom === 'book' ? ' book' : ''}`}>
                    <Beast className="hint-beast" />
                    <p>{latest.hintFrom === 'book' && <b className="hint-from">📘 Hint from the book</b>}<MathText text={latest.hint} /></p>
                  </div>
                )}
                {hints.length > 1 && (
                  <div className="earlier-hints">
                    <button type="button" className="link" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
                      {showEarlier ? 'Hide earlier hints' : `Earlier hints (${hints.length - 1})`}
                    </button>
                    {showEarlier && (
                      <ol>
                        {hints.slice(0, -1).reverse().map((h, i) => (
                          <li key={i}>{h.hintFrom === 'book' && <b>📘 </b>}<MathText text={h.hint} /></li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}
                {p.peek && <div className="problem-msg" role="status">👀 Grown-up look: this card is still locked, so answers can't be checked yet.</div>}
                <button className="bn primary" type="submit" disabled={!allFilled || busy || p.peek}>{busy ? 'Checking…' : 'Check'}</button>
                {wrong > 0 && <button type="button" className="link reset-link" onClick={onReset}>↺ Reset (grown-up)</button>}
              </form>
            )}
          </>
        )}
        </div>
      </div>
    </div>
  );
}
