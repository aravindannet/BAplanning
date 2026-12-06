// Links from Guide and Online practice cards to Beast Academy Online. They open in a new Safari tab, where the
// kid is already logged in. src/data/ba-online.json gives each Online card its lessons as
// [BA lesson name, BA lesson number]; scripts/ba-online-build.mjs makes it from BA's own lesson list.
import type { Task } from './types';

export type BaOnline = Record<string, [string, number][]>;
export interface BaLink { name: string; url: string }

const BASE = 'https://beastacademy.com/school';

/** Level and chapter from a task id like `4-c5-b1-online`. */
export function taskWhere(task: Pick<Task, 'id'>): { level: number; chapter: number } | null {
  const m = /^(\d+)-c(\d+)-/.exec(task.id);
  return m ? { level: Number(m[1]), chapter: Number(m[2]) } : null;
}

/** One link per BA lesson of an online card; a card we have no lessons for links to its chapter map. */
export function lessonLinks(data: BaOnline, task: Task): BaLink[] {
  const w = taskWhere(task);
  if (!w || task.type !== 'online') return [];
  const lessons = data[task.id];
  if (!lessons?.length) return [{ name: task.text ?? task.raw, url: `${BASE}/classroom/${w.level}/${w.chapter}` }];
  return lessons.map(([name, id]) => ({ name, url: `${BASE}/classroom/${w.level}/${w.chapter}/${id}` }));
}

/**
 * A guide card opens the BA Online Library at its first page: `/library/<level>/<chapter>/p<page>` (the online
 * guide uses the printed book's page numbers; a bare number there would be a section, not a page).
 */
export function guideLink(task: Task): string | null {
  const w = taskWhere(task);
  if (!w || task.type !== 'guide') return null;
  const page = task.pages?.[0];
  return `${BASE}/library/${w.level}/${w.chapter}${page ? `/p${page}` : ''}`;
}
