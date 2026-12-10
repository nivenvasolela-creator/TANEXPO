import React, { useRef, useCallback } from 'react';
import { haptic } from './gestures';

/**
 * Press and hold (~420 ms) to trigger `onLongPress`. The click that follows a long press is
 * swallowed, so holding a tab opens its shortcuts without also switching tabs.
 */
export function useLongPress(onLongPress: () => void, ms = 420) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const start = useRef({ x: 0, y: 0 });

  const clear = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      clear();
      timer.current = window.setTimeout(() => {
        fired.current = true;
        haptic(12);
        onLongPress();
      }, ms);
    },
    [clear, ms, onLongPress]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (Math.abs(e.clientX - start.current.x) > 10 || Math.abs(e.clientY - start.current.y) > 10) clear();
    },
    [clear]
  );

  /** Wrap the element's click handler: it does nothing right after a long press. */
  const guardClick = useCallback((fn: () => void) => {
    return () => {
      if (fired.current) {
        fired.current = false;
        return;
      }
      fn();
    };
  }, []);

  return {
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault()
    },
    guardClick
  };
}
