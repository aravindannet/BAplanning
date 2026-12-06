import { useCallback, useEffect, useMemo, useState } from 'react';
import { PinRequired, fetchCoverage, fetchProgress, resetProblems, saveChapter, saveTask, setPin, peekTask, type Peek } from './api';
import type { LockReason } from '../netlify/functions/_gate';
import { LEVELS, PLANS, isBoxDone } from './plans';
import { LevelPicker } from './components/LevelPicker';
import { Checklist, cardName } from './components/Checklist';
import { CompleteDialog } from './components/CompleteDialog';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ProblemDialog } from './components/ProblemDialog';
import { LearnDialog } from './components/LearnDialog';
import { Tooltip } from './components/Tooltip';
import { needsParent, type Box, type Task } from './types';
import { play, tapSound, unlockAudio } from './sound';

interface Route {
  level: number | null;
  chapter: number;
  box: number | null; // 1-based box within the chapter; null = first unfinished
}

function parseHash(): Route {
  const m = location.hash.match(/^#\/L(\d)(?:\/c(\d+))?(?:\/b(\d+))?/);
  const level = m ? Number(m[1]) : null;
  return { level: level && PLANS[level] ? level : null, chapter: m?.[2] ? Number(m[2]) : 1, box: m?.[3] ? Number(m[3]) : null };
}

// ---------- where the kid was ----------
// An iPad home-screen app always relaunches at its start_url ("/"), which loses the #route. So the current
// place (chapter, box, and any open problem window) is kept on the device and restored when the app starts at
// the plain address. Going back to the level picker saves "#/", so it starts there next time.
type OpenProblem = { level: number; chapter: number; n: number; list: { n: number; optional: boolean }[] };
const WHERE = 'ba.where';
const restored: { problem: OpenProblem | null } = { problem: null };
(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(WHERE) ?? 'null') as { hash?: string; problem?: OpenProblem | null } | null;
    if (location.hash.replace(/^#\/?/, '') === '' && saved?.hash?.startsWith('#/L')) {
      history.replaceState(null, '', saved.hash);
      restored.problem = saved.problem ?? null;
    }
  } catch {
    /* no storage: start at the levels */
  }
})();
const saveWhere = (problem: OpenProblem | null) => {
  try {
    localStorage.setItem(WHERE, JSON.stringify({ hash: location.hash || '#/', problem }));
  } catch {
    /* private mode */
  }
};

/** 14,15,16,20 -> "14–16, 20" */
const pageRange = (pages: number[]) =>
  pages
    .reduce<number[][]>((runs, n) => {
      const last = runs[runs.length - 1];
      if (last && n === last[last.length - 1] + 1) last.push(n);
      else runs.push([n]);
      return runs;
    }, [])
    .map((r) => (r.length > 1 ? `${r[0]}–${r[r.length - 1]}` : `${r[0]}`))
    .join(', ');

export default function App() {
  const [route, setRoute] = useState<Route>(parseHash);
  const [done, setDone] = useState<Record<number, Set<string>>>({ 4: new Set(), 5: new Set() });
  const [error, setError] = useState<string | null>(null);
  const [needPin, setNeedPin] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [dialog, setDialog] = useState<{ box?: Box; emailed: boolean; levelNo: number; chapterNo: number; whole?: boolean } | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ levelNo: number; chapterNo: number; done: boolean } | null>(null);
  // a Guide / Online practice task waiting for the parent's passcode
  const [parentCheck, setParentCheck] = useState<{ level: number; box: Box; task: Task; done: boolean } | null>(null);
  const [parentBusy, setParentBusy] = useState(false);
  // a reset (one problem, or a practice card) waiting for the parent's passcode
  const [resetAsk, setResetAsk] = useState<{ level: number; chapter: number; target: { n: number } | { taskId: string } } | null>(null);
  const [resetVersion, setResetVersion] = useState(0); // tells an open problem window to load again
  // a locked card a grown-up wants to skip to, waiting for the passcode
  const [skipAsk, setSkipAsk] = useState<{ level: number; chapter: number; taskId: string } | null>(null);
  // grown-up looks into locked cards, per level (view only; each runs out by itself)
  const [peeks, setPeeks] = useState<Record<number, Peek[]>>({});
  const [unlockAll, setUnlockAll] = useState(false); // local testing only: the server ignores the order rules

  // Which problems of the open chapter have their question in the app (and which are solved).
  const [coverage, setCoverage] = useState<Record<string, { available: Set<number>; solved: Set<number>; tried: Set<number>; learn: Set<number>; learned: Set<string>; stars: Record<string, number>; lock: Record<string, LockReason> }>>({});
  const [problem, setProblem] = useState<OpenProblem | null>(restored.problem);
  // keep the current place on this device (see "where the kid was" above)
  useEffect(() => saveWhere(problem), [route, problem]);
  const covKey = route.level ? `${route.level}-${route.chapter}` : null;
  const loadCoverage = useCallback(async (level: number, chapter: number) => {
    try {
      const c = await fetchCoverage(level, chapter);
      setCoverage((prev) => ({ ...prev, [`${level}-${chapter}`]: { available: new Set(c.available), solved: new Set(c.solved), tried: new Set(c.tried ?? []), learn: new Set(c.learn ?? []), learned: new Set(c.learned ?? []), stars: c.stars ?? {}, lock: c.lock ?? {} } }));
    } catch {
      /* problems are an extra; the checklist works without them */
    }
  }, []);
  useEffect(() => {
    if (route.level && loaded && !needPin) void loadCoverage(route.level, route.chapter);
  }, [route.level, route.chapter, loaded, needPin, loadCoverage]);
  const cov = (covKey && coverage[covKey]) || { available: new Set<number>(), solved: new Set<number>(), tried: new Set<number>(), learn: new Set<number>(), learned: new Set<string>(), stars: {} as Record<string, number>, lock: {} as Record<string, LockReason> };
  const [learnOpen, setLearnOpen] = useState<{ level: number; chapter: number; pages: number[]; taskId: string } | null>(null);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash());
      setLearnOpen(null);
      setProblem(null); // leaving the box (e.g. browser back) closes an open problem
      setResetAsk(null);
      setSkipAsk(null);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Every tap: unlock audio (iPad needs a gesture; this also starts the music), then click or key-tap sound.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      unlockAudio();
      const s = tapSound(e.target as Element);
      if (s) play(s);
    };
    const onUnlock = () => unlockAudio(); // older iOS only unlocks on touchend / click
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('touchend', onUnlock, true);
    document.addEventListener('click', onUnlock, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('touchend', onUnlock, true);
      document.removeEventListener('click', onUnlock, true);
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const results = await Promise.all(LEVELS.map((l) => fetchProgress(l)));
      setDone({ 4: new Set(results[0].done), 5: new Set(results[1].done) });
      setUnlockAll(Boolean(results[0].unlockAll));
      setPeeks({ 4: results[0].peeks ?? [], 5: results[1].peeks ?? [] });
      setError(null);
      setNeedPin(false);
    } catch (e) {
      if (e instanceof PinRequired) setNeedPin(true);
      else setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const go = (level: number | null, chapter = 1, box?: number) => {
    location.hash = level ? `#/L${level}/c${chapter}${box ? `/b${box}` : ''}` : '#/';
  };

  const chapterOfBox = (level: number, boxId: string) => PLANS[level].chapters.find((c) => c.boxes.some((b) => b.id === boxId))!.number;
  // a save the server refused because the card is locked (e.g. unticked on another device): show the current list
  const showLocked = () => {
    void load();
    setError('That card is locked. Finish the earlier cards first.');
  };

  const toggle = async (level: number, box: Box, taskId: string) => {
    const next = !done[level].has(taskId);
    const task = box.tasks.find((t) => t.id === taskId);
    if (task && needsParent(task.type)) {
      setConfirmError(null);
      setParentCheck({ level, box, task, done: next });
      return;
    }
    const apply = (on: boolean) =>
      setDone((d) => {
        const s = new Set(d[level]);
        if (on) s.add(taskId);
        else s.delete(taskId);
        return { ...d, [level]: s };
      });
    apply(next); // optimistic
    try {
      const res = await saveTask(level, taskId, next);
      setDone((d) => ({ ...d, [level]: new Set(res.done) }));
      const chapterNo = chapterOfBox(level, box.id);
      void loadCoverage(level, chapterNo); // the tick opens or locks problems
      if (res.completedBox !== box.id) play(next ? 'done' : 'undo'); // a finished box gets its fanfare instead
      if (res.completedBox === box.id) setDialog({ box, emailed: res.emailed, levelNo: level, chapterNo });
    } catch (e) {
      apply(!next); // roll back
      if (e instanceof PinRequired) setNeedPin(true);
      else if ((e as Error).message === 'locked') showLocked();
      else setError((e as Error).message);
    }
  };

  // Guide / Online practice: ticked or unticked only with the parent passcode (checked again by the server).
  const applyParentCheck = async (code: string) => {
    if (!parentCheck) return;
    const { level, box, task, done: on } = parentCheck;
    setParentBusy(true);
    try {
      const res = await saveTask(level, task.id, on, code);
      setParentCheck(null);
      setDone((d) => ({ ...d, [level]: new Set(res.done) }));
      const chapterNo = chapterOfBox(level, box.id);
      void loadCoverage(level, chapterNo);
      if (res.completedBox !== box.id) play(on ? 'done' : 'undo');
      if (res.completedBox === box.id) setDialog({ box, emailed: res.emailed, levelNo: level, chapterNo });
    } catch (e) {
      if ((e as Error).message === 'wrong_passcode') {
        play('wrong');
        setConfirmError('Wrong passcode. Ask a grown-up!');
      } else {
        setParentCheck(null);
        if (e instanceof PinRequired) setNeedPin(true);
        else if ((e as Error).message === 'locked') showLocked();
        else setError((e as Error).message);
      }
    } finally {
      setParentBusy(false);
    }
  };

  const askReset = (ask: NonNullable<typeof resetAsk>) => {
    setConfirmError(null);
    setResetAsk(ask);
  };
  const applyReset = async (code: string) => {
    if (!resetAsk) return;
    const { level, chapter, target } = resetAsk;
    setParentBusy(true);
    try {
      const res = await resetProblems(level, chapter, target, code);
      setResetAsk(null);
      setDone((d) => ({ ...d, [level]: new Set(res.done) }));
      setResetVersion((v) => v + 1);
      play('undo');
      await loadCoverage(level, chapter);
    } catch (e) {
      if ((e as Error).message === 'wrong_passcode') {
        play('wrong');
        setConfirmError('Wrong passcode. Ask a grown-up!');
      } else {
        setResetAsk(null);
        if (e instanceof PinRequired) setNeedPin(true);
        else setError((e as Error).message);
      }
    } finally {
      setParentBusy(false);
    }
  };

  // Grown-up look: opens a locked card for looking (passcode) or locks it again. Ticks never change.
  const setPeek = async (level: number, chapter: number, taskId: string, open: boolean, code = '') => {
    setParentBusy(true);
    try {
      const res = await peekTask(level, taskId, open, code);
      setSkipAsk(null);
      setPeeks((k) => ({ ...k, [level]: res.peeks }));
      play(open ? 'done' : 'undo');
      await loadCoverage(level, chapter);
    } catch (e) {
      if ((e as Error).message === 'wrong_passcode') {
        play('wrong');
        setConfirmError('Wrong passcode. Ask a grown-up!');
      } else {
        setSkipAsk(null);
        if (e instanceof PinRequired) setNeedPin(true);
        else setError((e as Error).message);
      }
    } finally {
      setParentBusy(false);
    }
  };
  // a look runs out by itself: when the next one does, drop it and refresh the chapter's locks
  useEffect(() => {
    const ends = Object.values(peeks).flat().map((x) => x.until);
    if (!ends.length) return;
    const t = window.setTimeout(() => {
      setPeeks((k) => Object.fromEntries(Object.entries(k).map(([lv, list]) => [lv, list.filter((x) => x.until > Date.now())])));
      if (route.level) void loadCoverage(route.level, route.chapter);
    }, Math.max(0, Math.min(...ends) - Date.now()) + 500);
    return () => window.clearTimeout(t);
  }, [peeks, route.level, route.chapter, loadCoverage]);

  // Whole-chapter action (after the confirmation dialog): every task in the chapter on or off at once.
  const applyChapter = async (levelNo: number, chapterNo: number, on: boolean, passcode: string) => {
    const chapter = PLANS[levelNo].chapters.find((c) => c.number === chapterNo)!;
    const ids = chapter.boxes.flatMap((b) => b.tasks.map((t) => t.id));
    const before = done[levelNo];
    setDone((d) => {
      const s = new Set(d[levelNo]);
      ids.forEach((id) => (on ? s.add(id) : s.delete(id)));
      return { ...d, [levelNo]: s };
    });
    try {
      const res = await saveChapter(levelNo, chapterNo, on, passcode);
      setConfirm(null);
      setDone((d) => ({ ...d, [levelNo]: new Set(res.done) }));
      void loadCoverage(levelNo, chapterNo);
      if (on) setDialog({ emailed: false, levelNo, chapterNo, whole: true });
      else play('undo');
    } catch (e) {
      setDone((d) => ({ ...d, [levelNo]: before })); // roll back
      if (e instanceof PinRequired) setNeedPin(true);
      else if ((e as Error).message === 'wrong_passcode') {
        play('wrong');
        setConfirmError('Wrong passcode. Ask a grown-up!');
      }
      else {
        setConfirm(null);
        setError((e as Error).message);
      }
    }
  };

  const nextBox = useMemo(() => {
    if (!dialog) return null;
    const plan = PLANS[dialog.levelNo];
    const all = plan.chapters.flatMap((c) => c.boxes.map((b) => ({ c, b })));
    // after a whole-chapter completion, "next" means the first unfinished box in a LATER chapter
    const i = dialog.whole
      ? all.map((x) => x.c.number).lastIndexOf(dialog.chapterNo)
      : all.findIndex((x) => x.b.id === dialog.box!.id);
    const after = all.slice(i + 1).find((x) => !isBoxDone(x.b, done[dialog.levelNo]));
    if (!after) return null;
    return { ...after, index: after.c.boxes.indexOf(after.b) + 1 };
  }, [dialog, done]);

  if (needPin) return <PinScreen onSubmit={(p) => { setPin(p); void load(); }} />;

  return (
    <>
      <Tooltip />
      {error && (
        <div className="banner-error" role="alert">
          {error} <button onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      {route.level && !loaded ? (
        <div className="loading">Loading your list…</div>
      ) : route.level ? (
        <Checklist
          level={route.level}
          chapterNo={route.chapter}
          boxNo={route.box}
          done={done}
          onToggle={(box, id) => toggle(route.level!, box, id)}
          onChapterAll={(chapterNo, on) => setConfirm({ levelNo: route.level!, chapterNo, done: on })}
          onNavigate={go}
          available={cov.available}
          solved={cov.solved}
          tried={cov.tried}
          unlockAll={unlockAll}
          peeking={(peeks[route.level] ?? []).filter((x) => x.until > Date.now()).map((x) => x.to)}
          onLock={(taskId) => void setPeek(route.level!, route.chapter, taskId, false)}
          onSkip={(taskId) => { setConfirmError(null); setSkipAsk({ level: route.level!, chapter: route.chapter, taskId }); }}
          onResetTask={(taskId) => askReset({ level: route.level!, chapter: route.chapter, target: { taskId } })}
          learn={cov.learn}
          onOpenLearn={(pages, taskId) => setLearnOpen({ level: route.level!, chapter: route.chapter, pages, taskId })}
          learned={cov.learned}
          stars={cov.stars}
          lock={cov.lock}
          onOpenProblem={(n, list) => setProblem({ level: route.level!, chapter: route.chapter, n, list })}
        />
      ) : (
        <LevelPicker done={done} onPick={(l) => go(l, 1)} />
      )}
      {parentCheck && (() => {
        const { task, done: on } = parentCheck;
        const what = task.type === 'guide'
          ? `the Guide${task.pages?.length ? ` (${task.pages.length > 1 ? 'pages' : 'page'} ${pageRange(task.pages)})` : ''}`
          : `Online practice${task.text ? ` (${task.text})` : ''}`;
        return (
          <ConfirmDialog
            title={on ? '👀 Show a grown-up' : 'Uncheck this?'}
            body={on
              ? `Show a grown-up your work for ${what}. The grown-up enters the passcode to check it off.`
              : `Only a grown-up can uncheck ${what}.`}
            confirmLabel={on ? '✓ Check it off' : 'Uncheck it'}
            danger={!on}
            passcode
            busy={parentBusy}
            error={confirmError}
            onCancel={() => { setParentCheck(null); setConfirmError(null); }}
            onConfirm={(code) => {
              setConfirmError(null);
              void applyParentCheck(code);
            }}
          />
        );
      })()}
      {skipAsk && (() => {
        const ch = PLANS[skipAsk.level].chapters.find((c) => c.number === skipAsk.chapter)!;
        return (
          <ConfirmDialog
            title="Grown-up look?"
            body={`A grown-up enters the passcode to look inside ${cardName(ch, skipAsk.taskId)}. Nothing is checked off and answers can't be checked. It locks again by itself in 10 minutes, or tap Lock.`}
            confirmLabel="🔓 Unlock to look"
            passcode
            busy={parentBusy}
            error={confirmError}
            onCancel={() => { setSkipAsk(null); setConfirmError(null); }}
            onConfirm={(code) => {
              setConfirmError(null);
              void setPeek(skipAsk.level, skipAsk.chapter, skipAsk.taskId, true, code);
            }}
          />
        );
      })()}
      {confirm && (() => {
        const ch = PLANS[confirm.levelNo].chapters.find((c) => c.number === confirm.chapterNo)!;
        const tasks = ch.boxes.reduce((n, b) => n + b.tasks.length, 0);
        return (
          <ConfirmDialog
            title={confirm.done ? 'Complete the whole chapter?' : 'Undo the whole chapter?'}
            body={
              confirm.done
                ? `This checks off all ${tasks} tasks in ${ch.boxes.length} boxes of Chapter ${ch.number}: ${ch.title}.`
                : `This clears every check mark in Chapter ${ch.number}: ${ch.title}.`
            }
            confirmLabel={confirm.done ? 'Yes, complete it all' : 'Yes, clear it all'}
            danger={!confirm.done}
            passcode
            error={confirmError}
            onCancel={() => { setConfirm(null); setConfirmError(null); }}
            onConfirm={(code) => {
              setConfirmError(null);
              void applyChapter(confirm.levelNo, confirm.chapterNo, confirm.done, code);
            }}
          />
        );
      })()}
      {learnOpen && (
        <LearnDialog
          level={learnOpen.level}
          chapter={learnOpen.chapter}
          pages={learnOpen.pages}
          taskId={learnOpen.taskId}
          alreadyLearned={(coverage[`${learnOpen.level}-${learnOpen.chapter}`]?.learned ?? new Set<string>()).has(learnOpen.taskId)}
          onLearned={() => void loadCoverage(learnOpen.level, learnOpen.chapter)}
          onClose={() => setLearnOpen(null)}
        />
      )}
      {problem && (
        <ProblemDialog
          level={problem.level}
          chapter={problem.chapter}
          n={problem.n}
          list={problem.list}
          onSolved={() => void loadCoverage(problem.level, problem.chapter)}
          onReset={() => askReset({ level: problem.level, chapter: problem.chapter, target: { n: problem.n } })}
          version={resetVersion}
          onOpen={(n) => setProblem({ ...problem, n })}
          onClose={() => setProblem(null)}
        />
      )}
      {resetAsk && (() => {
        const one = 'n' in resetAsk.target ? resetAsk.target.n : null;
        const what = one !== null ? `problem ${one}` : 'every problem on this Book practice card';
        return (
          <ConfirmDialog
            title={one !== null ? `Reset problem ${one}?` : 'Reset these problems?'}
            body={`A grown-up enters the passcode to reset ${what}. Stars, hearts, hints and the history of tries are erased for good. Rough notes are kept.`}
            confirmLabel="↺ Reset"
            danger
            passcode
            busy={parentBusy}
            error={confirmError}
            onCancel={() => { setResetAsk(null); setConfirmError(null); }}
            onConfirm={(code) => {
              setConfirmError(null);
              void applyReset(code);
            }}
          />
        );
      })()}
      {dialog && (
        <CompleteDialog
          box={dialog.box}
          chapterNo={dialog.chapterNo}
          chapterTitle={dialog.whole ? PLANS[dialog.levelNo].chapters.find((c) => c.number === dialog.chapterNo)!.title : undefined}
          emailed={dialog.emailed}
          next={nextBox ? { title: dialog.whole ? nextBox.c.title : nextBox.b.title, chapter: nextBox.c.number } : null}
          onClose={() => setDialog(null)}
          onNext={() => {
            if (nextBox) go(dialog.levelNo, nextBox.c.number, nextBox.index);
            setDialog(null);
          }}
        />
      )}
    </>
  );
}

function PinScreen({ onSubmit }: { onSubmit: (pin: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form className="pin" onSubmit={(e) => { e.preventDefault(); onSubmit(v); }}>
      <h1 className="sign">BEAST ACADEMY</h1>
      <p>Enter the family PIN</p>
      <input type="password" inputMode="numeric" autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label="PIN" />
      <button type="submit" className="bn primary">Open</button>
    </form>
  );
}
