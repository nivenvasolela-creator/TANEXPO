import { useEffect, useRef, RefObject } from 'react';
import { useRefElement } from './useRefElement';
import { isSwipeBlocked, haptic } from './gestures';
import { hasOpenOverlay } from './navHistory';

/**
 * Swipe left/right on a section to move to the next/previous tab (phones only).
 * Returns the direction of the last change so the new section can slide in from that side.
 */
export function useSwipeTabs<T extends string>(
  ref: RefObject<HTMLElement | null>,
  order: readonly T[],
  current: T,
  onChange: (next: T) => void,
  enabled = true
): 'left' | 'right' | null {
  const direction = useRef<'left' | 'right' | null>(null);
  const prev = useRef(current);
  const stateRef = useRef({ order, current, onChange, enabled });
  stateRef.current = { order, current, onChange, enabled };

  // Direction for any tab change (tab bar taps too), so the slide always matches.
  if (prev.current !== current) {
    const a = order.indexOf(prev.current);
    const b = order.indexOf(current);
    const dir = a === -1 || b === -1 ? null : b > a ? 'left' : 'right';
    prev.current = current;
    direction.current = dir;
  }

  const el = useRefElement(ref);

  useEffect(() => {
    if (!el) return;
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let tracking = false;

    const onStart = (e: TouchEvent) => {
      const s = stateRef.current;
      tracking = false;
      if (!s.enabled || e.touches.length !== 1 || window.innerWidth >= 1024) return;
      if (hasOpenOverlay() || isSwipeBlocked(e.target, el)) return;
      const t = e.touches[0];
      // Leave the screen edges to the system back gesture.
      if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
      startX = t.clientX;
      startY = t.clientY;
      startT = Date.now();
      tracking = true;
    };

    const onEnd = (e: TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const dt = Date.now() - startT;
      if (dt > 700 || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return;
      const { order: o, current: c, onChange: change } = stateRef.current;
      const i = o.indexOf(c);
      if (i === -1) return;
      const next = dx < 0 ? o[i + 1] : o[i - 1];
      if (next) {
        haptic(6);
        change(next);
      }
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchend', onEnd);
    };
  }, [el]);

  return direction.current;
}
