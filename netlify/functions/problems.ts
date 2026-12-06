import type { Config } from '@netlify/functions';
import { withMongo, getProgressCollection, isMongoConfigured, problemImagesCol, problemsCol, problemStateCol, type HistoryEntry } from './_mongo';
import { checkAnswer, padKeys } from './_answer';
import { judgeExplanation, makeHint } from './_hint';
import { checkPuzzle, describePuzzle, type Cells } from './_puzzle';
import { getPlan, type PlanChapter } from './_plan';
import { gateTask, practiceTasks, starsFor, stepLocks, taskForProblem, type LockReason } from './_gate';

const MAX_HINTS_PER_DAY = 3;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function authorized(req: Request): boolean {
  const pin = process.env.APP_PIN;
  return !pin || req.headers.get('x-app-pin') === pin;
}
const pid = (level: unknown, chapter: unknown, n: unknown) => `${Number(level)}-c${Number(chapter)}-${Number(n)}`;

/** Everything the order rules need to know about one chapter. */
async function chapterState(level: number, chapter: PlanChapter) {
  const problems = await problemsCol();
  const states = await problemStateCol();
  const docs = await problems.find({ level, chapter: chapter.number }, { projection: { n: 1 } }).toArray();
  const available = new Set(docs.map((d) => d.n));
  const ids = docs.map((d) => d._id);
  const tasks = practiceTasks(chapter);
  // independent queries run together (each Mongo round trip is slow from a laptop)
  const [stateDocs, learnDocs, learnedDocs, progressDoc] = await Promise.all([
    states.find({ _id: { $in: ids } }, { projection: { solved: 1, stars: 1, attempts: 1 } }).toArray(),
    (await problemImagesCol()).find({ _id: { $regex: `^${level}-c${chapter.number}-learn-\\d+$` } as never }, { projection: { _id: 1 } }).toArray(),
    states.find({ _id: { $in: tasks.map((t) => `learn-${t.id}`) } }).toArray(),
    (await getProgressCollection()).findOne({ _id: `L${level}` }),
  ]);
  const solvedDocs = stateDocs.filter((s) => s.solved);
  const solved = new Set(solvedDocs.map((s) => Number(s._id.split('-').pop())));
  const tried = stateDocs.filter((s) => !s.solved && s.attempts > 0).map((s) => Number(s._id.split('-').pop())); // wrong answers, not solved yet
  const stars: Record<number, number> = Object.fromEntries(solvedDocs.map((s) => [Number(s._id.split('-').pop()), s.stars ?? 3]));
  const learnPages = new Set(learnDocs.map((d) => Number(String(d._id).split('-').pop())));
  const learnedTasks = new Set(learnedDocs.filter((d) => d.learned).map((d) => d._id.replace('learn-', '')));
  const lock = new Map<number, LockReason>();
  // cards open in order: a card is locked until every earlier card of the chapter is checked off
  const waiting = stepLocks(chapter, new Set(progressDoc?.done ?? []));
  const learnLock = new Map<string, string>(); // practice cards whose Learn is locked too -> the card to finish first
  for (const t of tasks) {
    const waitingFor = waiting.get(t.id) ?? null;
    if (waitingFor) learnLock.set(t.id, waitingFor);
    for (const [n, r] of gateTask(t, { available, solved, learnPages, learned: learnedTasks.has(t.id), waitingFor })) lock.set(n, r);
  }
  // Testing only (local .env): UNLOCK_ALL=1 opens every card, problem and Learn, ignoring the order rules.
  // Never set this on the live site.
  if (process.env.UNLOCK_ALL === '1') {
    lock.clear();
    learnLock.clear();
  }
  // grown-up looks: these cards' problems and Learn may be opened for looking, but stay locked for answers
  const peeked = new Set((progressDoc?.peeks ?? []).filter((x) => x.until > Date.now()).map((x) => x.to));
  const peekProblems = new Set(tasks.filter((t) => peeked.has(t.id)).flatMap((t) => t.problems!.map((x) => x.n)));
  return { available, solved, tried, stars, learnPages, learnedTasks, lock, learnLock, peeked, peekProblems };
}

const lockedResponse = (r: LockReason) => json({ error: 'locked', ...r }, 403);

/**
 * A grown-up resets one problem, or every problem of a practice card. The problem's state is deleted: solved
 * mark, stars, hearts, hints and the whole history of tries (the user asked for the history to be wiped).
 * Rough notes are kept. The card's check mark comes off when it is no longer earned.
 */
async function resetProblems(level: number, chapter: PlanChapter, target: { n: number } | { taskId: string }) {
  const task = 'n' in target ? taskForProblem(chapter, target.n) : practiceTasks(chapter).find((t) => t.id === target.taskId);
  if (!task) return null;
  const ids = ('n' in target ? [target.n] : task.problems!.map((p) => p.n)).map((n) => pid(level, chapter.number, n));
  const states = await problemStateCol();
  const before = await states.find({ _id: { $in: ids } }, { projection: { solved: 1 } }).toArray();
  await states.deleteMany({ _id: { $in: ids } });
  // a whole card is unticked; for one problem, only if a solved required problem is now unsolved
  const required = new Set(task.problems!.filter((p) => !p.optional).map((p) => p.n));
  const reopened = 'taskId' in target || before.some((s) => s.solved && required.has(Number(s._id.split('-').pop())));
  const progress = await getProgressCollection();
  if (reopened) {
    const boxId = chapter.boxes.find((b) => b.tasks.some((t) => t.id === task.id))!.id;
    // releasing `notified` means finishing the box again sends the email again (as "Undo all" does)
    await progress.updateOne({ _id: `L${level}`, done: task.id }, { $pull: { done: task.id, notified: boxId }, $set: { updatedAt: new Date().toISOString() } });
  }
  return { reset: before.length, done: (await progress.findOne({ _id: `L${level}` }))?.done ?? [] };
}

export default withMongo(async (req: Request): Promise<Response> => {
  if (!authorized(req)) return json({ error: 'pin_required' }, 401);
  if (!isMongoConfigured()) return json({ error: 'MONGODB_URI is not configured' }, 503);
  const problems = await problemsCol();
  const states = await problemStateCol();

  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const level = Number(q.get('level'));
    const chapterNo = Number(q.get('chapter'));
    const plan = getPlan(String(level));
    const chapter = plan?.chapters.find((c) => c.number === chapterNo);
    if (!chapter) return json({ error: 'level and chapter required' }, 400);

    const n = q.get('n');
    const cs = await chapterState(level, chapter);
    if (n === null) {
      // coverage + order rules, so the UI can show locks (the server enforces them too)
      return json({
        available: [...cs.available],
        solved: [...cs.solved],
        tried: cs.tried,
        stars: cs.stars,
        learn: [...cs.learnPages],
        learned: [...cs.learnedTasks],
        // problem locks keyed by problem number, plus `learn:<taskId>` for a card whose Learn is locked
        lock: { ...Object.fromEntries([...cs.lock].filter(([n]) => !cs.peekProblems.has(n))), ...Object.fromEntries([...cs.learnLock].filter(([id]) => !cs.peeked.has(id)).map(([id, taskId]) => [`learn:${id}`, { reason: 'step', taskId }])) },
      });
    }
    const p = await problems.findOne({ _id: pid(level, chapterNo, n) });
    if (!p) return json({ error: 'not found' }, 404);
    // Review (official solution + every try): only once the problem is solved, so it can't be peeked at.
    if (q.get('review') === '1') {
      const s = await states.findOne({ _id: p._id });
      if (!s?.solved) return json({ error: 'not_solved' }, 403);
      return json({
        answer: p.parts.map((x) => (p.parts.length > 1 ? `${x.label}: ${x.answer}` : x.answer)).join(' · '),
        solution: p.solution,
        solutionImages: p.images.solution,
        tries: s.tries ?? s.history?.filter((h) => h.kind === 'wrong').length ?? 0,
        stars: s.stars ?? 3,
        history: s.history ?? [],
        ...(p.puzzle && p.puzzleSolution ? { solutionCells: p.puzzleSolution } : {}),
      });
    }
    const lock = cs.lock.get(p.n);
    const peek = Boolean(lock) && cs.peekProblems.has(p.n); // a grown-up look: shown, but answers stay locked
    if (lock && !peek) return lockedResponse(lock);
    const st = await states.findOne({ _id: p._id });
    // answers and solution stay on the server
    return json({
      n: p.n,
      book: p.book,
      page: p.page,
      prompt: p.prompt,
      images: p.images.question,
      kind: p.kind ?? 'text',
      // typed parts get an on-screen number pad with just the symbol keys the answer uses (null: letters, use the keyboard)
      parts: p.parts.map((x) => ({ label: x.label, ...(x.choices ? { choices: x.choices } : {}), ...(x.multi ? { multi: true } : {}), ...(x.eq ? { eq: true, pad: ['−'] } : !x.choices && (p.kind ?? 'text') !== 'explain' ? { pad: padKeys(x.answer, x.signed) } : {}) })),
      ...(p.puzzle ? { puzzle: p.puzzle } : {}),
      hasBookHint: Boolean(p.bookHint),
      ...(peek ? { peek: true } : {}),
      solved: st?.solved ?? false,
      attempts: st?.attempts ?? 0,
      // hints the kid has already been given, so they can be read again after the window is closed
      ...(st?.solved ? {} : { hints: (st?.history ?? []).filter((h) => h.hint).map((h) => ({ hint: h.hint!, hintFrom: h.hintFrom, at: h.at })) }),
    });
  }

  if (req.method === 'POST') {
    let body: { action?: string; passcode?: unknown; level?: unknown; chapter?: unknown; n?: unknown; taskId?: unknown; answers?: Record<string, unknown>; cells?: Record<string, unknown> };
    try {
      body = await req.json();
    } catch {
      return json({ error: 'invalid json' }, 400);
    }
    const level = Number(body.level);
    const chapterNo = Number(body.chapter);
    const chapter = getPlan(String(level))?.chapters.find((c) => c.number === chapterNo);
    if (!chapter) return json({ error: 'unknown chapter' }, 400);

    // Parent-only: needs the chapter passcode (when one is configured). Works on locked problems too.
    if (body.action === 'reset') {
      const code = process.env.CHAPTER_PASSCODE;
      if (code && String(body.passcode ?? '') !== code) return json({ error: 'wrong_passcode' }, 403);
      const out = await resetProblems(level, chapter, body.taskId === undefined ? { n: Number(body.n) } : { taskId: String(body.taskId) });
      return out ? json(out) : json({ error: 'unknown problem or task' }, 400);
    }

    // Learn finished for a practice task
    if (body.action === 'learned') {
      const task = practiceTasks(chapter).find((t) => t.id === String(body.taskId));
      if (!task) return json({ error: 'unknown task' }, 400);
      const waitingFor = (await chapterState(level, chapter)).learnLock.get(task.id);
      if (waitingFor) return lockedResponse({ reason: 'step', taskId: waitingFor });
      await states.updateOne({ _id: `learn-${task.id}` }, { $set: { learned: true, solved: false, attempts: 0 } }, { upsert: true });
      return json({ ok: true });
    }
    const id = pid(level, chapterNo, body.n);
    const p = await problems.findOne({ _id: id });
    if (!p) return json({ error: 'not found' }, 404);
    // order rules (server-side): Learn first, then one problem at a time
    const lock = (await chapterState(level, chapter)).lock.get(p.n);
    if (lock) return lockedResponse(lock);

    const kind = p.kind ?? 'text';
    const answers = Object.fromEntries(Object.entries(body.answers ?? {}).map(([k, v]) => [k, String(v).slice(0, kind === 'explain' ? 1000 : 200)]));
    const cells: Cells = Object.fromEntries(Object.entries(body.cells ?? {}).slice(0, 200).map(([k, v]) => [String(k).slice(0, 8), String(v).slice(0, 5)]));
    let results: { label: string; ok: boolean }[] = [];
    let correct: boolean;
    let feedback: string | undefined; // the AI's nudge for a written explanation that isn't there yet
    if (kind === 'explain') {
      const j = await judgeExplanation(p, answers.answer ?? '');
      correct = j.ok;
      feedback = j.feedback;
    } else {
      results = p.parts.map((part) => ({ label: part.label, ok: checkAnswer(answers[part.label] ?? '', [part.answer, ...part.accepted]) }));
      correct = results.every((r) => r.ok) && (kind !== 'puzzle' || !p.puzzle || checkPuzzle(p.puzzle, p.puzzleSolution ?? {}, cells));
    }
    const hasCells = kind === 'puzzle' && p.puzzle?.type !== 'logicgrid';
    const now = new Date().toISOString();

    if (correct) {
      const entry: HistoryEntry = { at: now, kind: 'solved', answers, ...(hasCells ? { cells } : {}) };
      const before = await states.findOne({ _id: id });
      // stars come from the wrong answers since the last solve (a re-solve after Reset starts fresh)
      const stars = before?.solved ? (before.stars ?? 3) : starsFor(before?.attempts ?? 0);
      await states.updateOne({ _id: id }, { $set: { solved: true, attempts: 0, stars }, $push: { history: entry } }, { upsert: true });
      return json({ correct: true, results, attempts: 0, stars });
    }

    const st = await states.findOneAndUpdate({ _id: id }, { $inc: { attempts: 1, tries: 1 } }, { upsert: true, returnDocument: 'after' });
    const attempts = st?.attempts ?? 1;
    // for a puzzle the hint model sees the layout as part of the problem, and the kid's board as the answer
    const layout = hasCells && p.puzzle ? describePuzzle(p.puzzle, {}) : '';
    const wrongText = hasCells && p.puzzle
      ? describePuzzle(p.puzzle, cells)
      : p.parts.map((part, i) => `${part.label}: ${answers[part.label] ?? ''}${results[i]?.ok ? ' (right)' : ''}`).join('; ');
    let hint: string | undefined;
    let hintFrom: 'book' | 'ai' | undefined;
    let hintsLeft = true;
    if (kind === 'explain') {
      hint = feedback; // every not-yet explanation gets the AI's nudge straight away
      hintFrom = 'ai';
    } else if (attempts >= 2 && p.bookHint && !st?.bookHintShown) {
      // the book's own hint comes first, before any AI hint
      hint = p.bookHint;
      hintFrom = 'book';
      await states.updateOne({ _id: id }, { $set: { bookHintShown: true } });
    } else if (attempts >= 2) {
      const today = now.slice(0, 10);
      const used = st?.hintDay === today ? (st.hintCount ?? 0) : 0;
      if (used >= MAX_HINTS_PER_DAY) {
        hintsLeft = false;
      } else {
        const level = (st?.history?.filter((h) => h.hint && h.hintFrom !== 'book').length ?? 0) + 1; // AI hints already shown + 1
        // what the kid already saw and tried since the last solve, so the new hint builds on it instead of repeating
        const hist = st?.history ?? [];
        const since = hist.slice(hist.map((h) => h.kind).lastIndexOf('solved') + 1);
        const earlierHints = since.filter((h) => h.hint).map((h) => ({ hint: h.hint!, hintFrom: h.hintFrom }));
        const earlierAnswers = hasCells ? [] : since.filter((h) => h.kind === 'wrong' && h.answers).map((h) => Object.entries(h.answers!).map(([k, v]) => (p.parts.length > 1 ? `${k}: ${v}` : v)).join('; '));
        hint = (await makeHint(layout ? { ...p, prompt: `${p.prompt}\n${layout}` } : p, wrongText, level, { earlierHints, earlierAnswers })).hint;
        hintFrom = 'ai';
        await states.updateOne({ _id: id }, { $set: { hintDay: today, hintCount: used + 1 } });
      }
    }
    const entry: HistoryEntry = { at: now, kind: 'wrong', answers, ...(hasCells ? { cells } : {}), ...(hint ? { hint, hintFrom } : {}) };
    await states.updateOne({ _id: id }, { $push: { history: entry } });
    // only report which parts were right for multi-part problems
    return json({ correct: false, results: p.parts.length > 1 ? results : undefined, attempts, hint, hintFrom, hintsLeft });
  }

  return json({ error: 'method not allowed' }, 405);
});

export const config: Config = { path: '/api/problems' };

