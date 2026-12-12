/**
 * Shared rules for horizontal swipe gestures (swipe back, swipe between tabs).
 * A swipe must never steal a gesture that belongs to something else: carousels and other
 * horizontal scrollers, the map, sliders, text fields, or anything marked data-no-swipe.
 */
export function isSwipeBlocked(target: EventTarget | null, boundary: Element | null): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== boundary && el !== document.body) {
    if (el instanceof HTMLElement) {
      if (el.dataset.noSwipe !== undefined) return true;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
      if (el.classList.contains('leaflet-container')) return true;
      if (el.scrollWidth > el.clientWidth + 2) {
        const ox = getComputedStyle(el).overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.classList.contains('perf-lite') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

/** A short tick on Android when a long-press or gesture commits. iOS Safari ignores it. */
export function haptic(ms = 8) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
}
