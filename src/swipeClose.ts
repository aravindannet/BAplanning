import { useEffect, useRef, type RefObject } from 'react';

/** Phones (the same size rule as the phone layout in styles.css) and touch screens such as the iPad. A PC with a
 *  mouse keeps only its close buttons. A pull never starts on the Rough note, so the Apple Pencil can't close it. */
const PULL = '(max-width: 600px), (max-height: 500px), (hover: none) and (pointer: coarse)';
/** pulled further than this (px), the window closes; less, it springs back */
const CLOSE_AT = 110;
/** drawing, the two boards you drag a finger across (Sum-Link, Maze) and text boxes keep their own finger moves;
 *  every other board is tapped, so a downward pull that starts on one still pulls the window */
const KEEP = 'canvas, .rough-page, .pl-cell, textarea, input, select';

/**
 * Pull a window down to close it on a phone or iPad: the window follows the finger and closes once pulled far enough.
 * It only starts on a downward pull while the window (and the backdrop behind it) is scrolled to the top, so
 * scrolling up and down inside a long window still works. It moves the window with the CSS `translate`
 * property, which the windows' pop-in animations (on `transform`) don't touch.
 */
export function useSwipeToClose(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof matchMedia !== 'function') return;
    const phone = matchMedia(PULL);
    let startX = 0, startY = 0, dy = 0;
    let tracking = false, pulling = false;

    const atTop = () => el.scrollTop <= 0 && (el.parentElement?.scrollTop ?? 0) <= 0;
    const reset = (animate: boolean) => {
      el.style.transition = animate ? 'translate .2s ease-out, opacity .2s ease-out' : '';
      el.style.translate = '';
      el.style.opacity = '';
    };

    const onStart = (e: TouchEvent) => {
      tracking = pulling = false;
      if (!phone.matches || e.touches.length !== 1 || !atTop()) return;
      if ((e.target as Element | null)?.closest?.(KEEP)) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dy = 0;
      tracking = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const t = e.touches[0];
      const ddx = t.clientX - startX, ddy = t.clientY - startY;
      if (!pulling) {
        if (Math.abs(ddx) < 8 && Math.abs(ddy) < 8) return;
        // only a mostly-downward pull; anything else (scrolling up, sideways) is left alone
        if (ddy <= 0 || Math.abs(ddx) > Math.abs(ddy)) { tracking = false; return; }
        pulling = true;
      }
      e.preventDefault(); // the backdrop must not scroll while the window is pulled
      dy = Math.max(0, ddy);
      el.style.transition = 'none';
      el.style.translate = `0 ${dy}px`;
      el.style.opacity = String(1 - Math.min(dy / 500, 0.4));
    };
    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!pulling) return;
      pulling = false;
      if (dy > CLOSE_AT) {
        el.style.transition = 'translate .18s ease-in, opacity .18s ease-in';
        el.style.translate = `0 ${window.innerHeight}px`;
        el.style.opacity = '0';
        window.setTimeout(() => close.current(), 170);
      } else reset(true);
    };

    // iPad: the windows rest on the bottom of the screen; keep them above the on-screen keyboard (--kb, styles.css)
    const vv = window.visualViewport;
    const root = document.documentElement.style;
    const onViewport = () => {
      if (!vv) return;
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.setProperty('--kb', `${kb}px`);
    };
    onViewport();
    vv?.addEventListener('resize', onViewport);
    vv?.addEventListener('scroll', onViewport);

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      vv?.removeEventListener('resize', onViewport);
      vv?.removeEventListener('scroll', onViewport);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [ref]);
}
