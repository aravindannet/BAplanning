import { needsParent, type Task } from '../types';
import type { LockReason } from '../../netlify/functions/_gate';
import { PageIcon, ProblemBadge, Stars } from './icons';
import { guideLink, lessonLinks, type BaOnline } from '../baLinks';
import baOnline from '../data/ba-online.json';

export const LABEL = { guide: 'Read the Guide', online: 'Online practice', practice: 'Book practice' } as const;

/**
 * One task card. Two controls toggle it: the small round checkbox next to the title and the big
 * "Mark as done" button at the bottom. Everything else on the card is information only.
 */
function lockWhy(l?: LockReason): string | undefined {
  if (!l) return undefined;
  if (l.reason === 'learn') return 'Read Learn first';
  if (l.reason === 'step') return 'Finish the earlier cards first';
  return `Solve problem ${l.need} first`;
}

export function TaskRow({ task, index, done, onToggle, available, solved, onOpenProblem, learn, onOpenLearn, learned, stars, lock, tried, onReset, waiting, onSkip, onLock, peeking }: { peeking?: boolean; onLock?: () => void; waiting?: string; onSkip?: () => void; tried?: Set<number>; onReset?: () => void; task: Task; index: number; done: boolean; onToggle: () => void; available?: Set<number>; solved?: Set<number>; onOpenProblem?: (n: number, list: { n: number; optional: boolean }[]) => void; learn?: Set<number>; onOpenLearn?: (pages: number[], taskId: string) => void; learned?: Set<string>; stars?: Record<string, number>; lock?: Record<string, LockReason> }) {
  // A practice task can't be ticked until every required problem that is in the app is solved.
  // Dashed (optional) problems are never required, and problems without a scan can't block.
  const pending = !done && task.type === 'practice' ? (task.problems ?? []).filter((p) => !p.optional && available?.has(p.n) && !solved?.has(p.n)).length : 0;
  // `waiting` says why this whole card is locked (an earlier card isn't done)
  const stepWhy = !done && waiting ? waiting : undefined;
  // a grown-up look: problems and Learn open for looking; the card still can't be ticked
  const look = Boolean(stepWhy && peeking);
  const cardWhy = look ? undefined : stepWhy;
  const locked = Boolean(stepWhy) || pending > 0;
  const tipText = stepWhy ? `🔒 ${stepWhy}` : pending > 0 ? `🔒 Solve ${pending} more problem${pending > 1 ? 's' : ''} first` : undefined;
  const learnPages = task.type === 'practice' && learn ? (task.pages ?? []).filter((p) => learn.has(p)) : [];
  const learnWhy = cardWhy ?? lockWhy(lock?.[`learn:${task.id}`]);
  const learnPending = learnPages.length > 0 && !learned?.has(task.id);
  const hasOptional = task.problems?.some((p) => p.optional);
  const parent = needsParent(task.type); // a grown-up checks this one off with the passcode
  // something to reset: a problem of this card has been solved or answered wrong
  const used = task.type === 'practice' && Boolean(task.problems?.some((p) => solved?.has(p.n) || tried?.has(p.n)));
  // links to Beast Academy Online (new Safari tab, already logged in there); closed while the card waits its turn
  const lessons = lessonLinks(baOnline as unknown as BaOnline, task);
  const guide = guideLink(task);
  const baLink = (url: string, label: string, key?: string) => cardWhy
    ? <span key={key} className="tip-wrap" data-tip={`🔒 ${cardWhy}`}><span className="ba-link off" aria-disabled="true">{label}</span></span>
    // one named tab: the first tap opens it, later taps load into the same tab. No rel="noopener": it puts the
    // tab in its own group, so the name isn't found and every tap would open another tab.
    : <a key={key} className="ba-link" href={url} target="ba-online">{label} <span aria-hidden="true">↗</span></a>;
  return (
    <div className={`task ${task.type}${done ? ' done' : ''}${stepWhy ? (look ? ' peeking' : ' waiting') : ''}`} style={task.type === 'guide' && task.book ? { ['--book' as string]: `"${task.book}"` } : undefined}>
      <div className="task-banner">
        <span className="task-num">{index + 1}</span>
        <span className="task-label">{LABEL[task.type]}</span>
          {learnPages.length > 0 && onOpenLearn && (learnWhy ? (
            <span className="tip-wrap learn-wrap" data-tip={`🔒 ${learnWhy}`}>
              <button className="learn-btn locked" disabled>🔒 Learn</button>
            </span>
          ) : (
            <button className={`learn-btn${learnPending ? ' pending' : ''}`} onClick={() => onOpenLearn(learnPages, task.id)}>{learnPending ? '📖 Learn first!' : '📖 Learn'}</button>
          ))}
      </div>
      <div className="task-body">
        <div className="task-head">
          <span className="tip-wrap" data-tip={tipText}><button className="check" role="checkbox" aria-checked={done} aria-label={LABEL[task.type]} disabled={locked} onClick={onToggle}>
            {done && <span aria-hidden="true">✓</span>}
          </button></span>
          <div className="task-main">
            {task.pages
              ? `${task.book ? `Book ${task.book} · ` : ''}${task.pages.length > 1 ? 'pages' : 'page'}`
              : lessons.length > 0
                ? <span className="ba-links">{lessons.map((l) => baLink(l.url, `▶ ${l.name}`, l.name))}</span>
                : (task.text ?? task.raw)}
          </div>
          {look
            ? onLock && <button type="button" className="lock-btn" aria-label="Lock this card again" onClick={onLock}>🔒</button>
            : stepWhy && onSkip && <button type="button" className="lock-btn unlock" aria-label="Unlock to look (grown-up)" onClick={onSkip}>🔓</button>}
        </div>
        {task.pages && (
          <div className="icons">
            {task.pages.map((p, i) => (
              <PageIcon key={p} n={p} kind={task.type} delay={i * 45} />
            ))}
          </div>
        )}
        {task.topic && <div className="topic">Topic: {task.topic}</div>}
        {guide && <span className="ba-links">{baLink(guide, '📚 Open the Guide')}</span>}
        {task.problems && task.problems.length > 0 && (
          <>
            <div className="problems-label">Problems{hasOptional ? ' · dashed = optional' : ''}{task.problems.some((p) => available?.has(p.n)) ? ' · solve them in order' : ''}
              {used && onReset && <button type="button" className="reset-btn" aria-label="Reset this card’s problems (grown-up)" onClick={onReset}>↺ Reset</button>}
            </div>
            <div className="icons">
              {task.problems.map((p, i) => (
                <span key={p.n} className={available?.has(p.n) ? 'coin-wrap' : 'coin-plain'}>
                <ProblemBadge
                  n={p.n}
                  optional={p.optional}
                  delay={i * 25}
                  state={!available?.has(p.n) ? undefined : solved?.has(p.n) ? 'solved' : cardWhy || lock?.[p.n] ? 'locked' : 'open'}
                  lockedWhy={cardWhy ?? lockWhy(lock?.[p.n])}
                  onOpen={onOpenProblem ? () => onOpenProblem(p.n, task.problems!.filter((x) => available?.has(x.n)).map((x) => ({ n: x.n, optional: x.optional }))) : undefined}
                />
                {available?.has(p.n) && <Stars arc earned={solved?.has(p.n) ? stars?.[p.n] ?? 3 : 0} />}
                </span>
              ))}
            </div>
          </>
        )}
        {/* a cartoon drawing that fills whatever space is left above the button (shrinks to nothing when full) */}
        <div className="task-art" aria-hidden="true" />
        <span className="tip-wrap block" data-tip={tipText}><button className={`mark${locked ? ' locked' : ''}`} aria-pressed={done} disabled={locked} onClick={onToggle}>
          {done ? (parent ? '✓  Checked by a grown-up' : '✓  Done!') : look ? '👀  Grown-up look · still locked' : stepWhy ? `🔒  ${stepWhy}` : locked ? `🔒  Solve ${pending} more` : parent ? '👀  Show a grown-up' : '☐  Mark as done'}
        </button></span>
      </div>
    </div>
  );
}
