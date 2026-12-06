// Order rules (enforced on the server; this file imports only types, so the browser uses it too):
//  0. The cards (tasks) of a chapter are steps in plan order: Guide, Online practice, Book practice, then the
//     next box's cards. A card that isn't done is locked while an earlier card of the SAME chapter isn't done.
//     Chapters never block each other. A card that is done is never locked.
//  1. If a practice task has a Learn page, Learn must be finished before any of its problems open.
//  2. Problems open one by one in book order: a problem opens once every earlier REQUIRED (non-dashed)
//     problem is solved. Optional (dashed) problems never block anything.
//  3. Problems with no scan can't be solved in the app, so they neither lock nor block.
import type { PlanChapter, PlanTask } from './_plan';

export type LockReason = { reason: 'learn' } | { reason: 'previous'; need: number } | { reason: 'step'; taskId: string }; // taskId: the card to finish first

type Steps = { boxes: { tasks: { id: string }[] }[] };
const cardIds = (chapter: Steps) => chapter.boxes.flatMap((b) => b.tasks.map((t) => t.id));

/** The locked cards of a chapter, each with the card to finish first (the earliest one not done). */
export function stepLocks(chapter: Steps, done: ReadonlySet<string>): Map<string, string> {
  const [first, ...rest] = cardIds(chapter).filter((id) => !done.has(id));
  return new Map(rest.map((id) => [id, first]));
}

/** A grown-up look into a locked card lasts this long, then the card locks again by itself. */
export const PEEK_MS = 10 * 60 * 1000;



export interface GateInput {
  available: Set<number>; // problems that exist in the app
  solved: Set<number>;
  learnPages: Set<number>; // book pages that have a Learn image
  learned: boolean; // this task's Learn was finished
  waitingFor?: string | null; // an earlier card that isn't done (locks this whole card)
}

export function taskNeedsLearn(task: PlanTask, learnPages: Set<number>): boolean {
  return (task.pages ?? []).some((p) => learnPages.has(p));
}

/** Which of the task's problems are locked, and why. Problems not listed are open. */
export function gateTask(task: PlanTask, g: GateInput): Map<number, LockReason> {
  const locked = new Map<number, LockReason>();
  const learnNeeded = taskNeedsLearn(task, g.learnPages) && !g.learned;
  let need: number | null = null;
  for (const p of task.problems ?? []) {
    if (!g.available.has(p.n)) continue;
    if (!g.solved.has(p.n)) {
      if (g.waitingFor) locked.set(p.n, { reason: 'step', taskId: g.waitingFor });
      else if (learnNeeded) locked.set(p.n, { reason: 'learn' });
      else if (need !== null) locked.set(p.n, { reason: 'previous', need });
    }
    if (!p.optional && !g.solved.has(p.n) && need === null) need = p.n;
  }
  return locked;
}

export function practiceTasks(chapter: PlanChapter): PlanTask[] {
  return chapter.boxes.flatMap((b) => b.tasks).filter((t) => t.type === 'practice' && (t.problems?.length ?? 0) > 0);
}

export function taskForProblem(chapter: PlanChapter, n: number): PlanTask | null {
  return practiceTasks(chapter).find((t) => t.problems!.some((p) => p.n === n)) ?? null;
}

/** Stars for a solved problem from the wrong answers before it: 0-1 wrong = 3, 2 wrong (a hint was shown) = 2, 3+ wrong = 1. */
export function starsFor(wrongBefore: number): number {
  return wrongBefore <= 1 ? 3 : wrongBefore === 2 ? 2 : 1;
}
