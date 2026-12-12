import { useEffect, useRef } from 'react';
import { openLayer, closeLayer, isTopLayer, Layer } from './navHistory';
import { isSwipeBlocked, prefersReducedMotion, haptic } from './gestures';

/**
 * Shared behaviour for every dialog and sheet:
 * - focus moves into the dialog and back to where it was on close;
 * - Escape, the phone's back button and a back swipe close the TOP dialog only;
 * - swipe back anywhere: drag the dialog to the right (from anywhere, not only the edge) and
 *   it follows the finger, then closes past a threshold or snaps back.
 * Horizontal scrollers, maps, sliders and text fields keep their own gestures.
 */
export function useModalAccessibility(isOpen: boolean, onClose: () => void) {
  const containerRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const layer: Layer = openLayer(1, () => closeRef.current());

    const timer = window.setTimeout(() => {
      containerRef.current?.focus();
    }, 10);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopLayer(layer)) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    // ---- Swipe back anywhere ----
    // The ref sits on the dialog panel; its parent is the dimmed backdrop (swipes there count too).
    const node = containerRef.current;
    const nodeIsBackdrop = !!node && getComputedStyle(node).position === 'fixed';
    const overlay: HTMLElement | null = nodeIsBackdrop ? node : node?.parentElement ?? null;
    const sheet: HTMLElement | null = nodeIsBackdrop ? (node?.firstElementChild as HTMLElement | null) : node;
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let dx = 0;
    let mode: 'idle' | 'pending' | 'drag' | 'cancel' = 'idle';
    let panel: HTMLElement | null = null;

    const onStart = (e: TouchEvent) => {
      mode = 'idle';
      if (!overlay || e.touches.length !== 1 || !isTopLayer(layer)) return;
      if (isSwipeBlocked(e.target, overlay)) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      startT = Date.now();
      dx = 0;
      mode = 'pending';
    };

    const onMove = (e: TouchEvent) => {
      if (mode === 'idle' || mode === 'cancel' || !overlay) return;
      const t = e.touches[0];
      const mx = t.clientX - startX;
      const my = t.clientY - startY;
      if (mode === 'pending') {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        // Only a mostly-horizontal drag to the right counts as "back".
        if (mx > 0 && mx > Math.abs(my) * 1.4) {
          mode = 'drag';
          panel = sheet;
          if (!panel) {
            mode = 'cancel';
            return;
          }
          panel.style.transition = 'none';
          panel.style.willChange = 'transform';
        } else {
          mode = 'cancel';
          return;
        }
      }
      dx = Math.max(0, mx);
      if (panel) {
        panel.style.transform = `translate3d(${dx}px,0,0)`;
        overlay.style.backgroundColor = `rgba(0,0,0,${Math.max(0.05, 0.6 - dx / 900)})`;
      }
    };

    const onEnd = () => {
      if (mode !== 'drag' || !panel || !overlay) {
        mode = 'idle';
        return;
      }
      const p = panel;
      const width = p.getBoundingClientRect().width || window.innerWidth;
      const velocity = dx / Math.max(1, Date.now() - startT);
      const commit = dx > Math.min(140, width * 0.3) || (velocity > 0.6 && dx > 40);
      const animate = !prefersReducedMotion();
      p.style.transition = animate ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none';
      if (commit) {
        haptic(8);
        p.style.transform = `translate3d(${window.innerWidth}px,0,0)`;
        window.setTimeout(() => closeRef.current(), animate ? 180 : 0);
      } else {
        p.style.transform = '';
        overlay.style.backgroundColor = '';
        window.setTimeout(() => {
          p.style.transition = '';
          p.style.willChange = '';
        }, 240);
      }
      mode = 'idle';
      panel = null;
    };

    overlay?.addEventListener('touchstart', onStart, { passive: true });
    overlay?.addEventListener('touchmove', onMove, { passive: true });
    overlay?.addEventListener('touchend', onEnd, { passive: true });
    overlay?.addEventListener('touchcancel', onEnd, { passive: true });

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
      overlay?.removeEventListener('touchstart', onStart);
      overlay?.removeEventListener('touchmove', onMove);
      overlay?.removeEventListener('touchend', onEnd);
      overlay?.removeEventListener('touchcancel', onEnd);
      closeLayer(layer);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen]);

  return containerRef;
}
