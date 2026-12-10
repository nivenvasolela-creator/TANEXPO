import { useEffect, useRef } from 'react';

/**
 * Back-button layers. Every open dialog, sheet, drawer and non-home tab is a "layer" with its own
 * browser history entry, so the Android back button, the iOS/browser back swipe and our own
 * swipe-back gesture close the top layer instead of leaving the app.
 *
 * Levels: 0 = tab (below everything), 1 = dialogs/sheets/drawers. Closing a layer from the UI
 * (X button, Escape, a link) removes its history entry again, so back never needs extra presses.
 */

const KEY = '__tanexpoLayer';

export interface Layer {
  id: number;
  level: number;
  close: () => void;
  popped: boolean;
}

const stack: Layer[] = [];
let skipPops = 0;
let seq = Date.now() % 100000;
let installed = false;

function currentLayerId(): number | null {
  const st = window.history.state as Record<string, unknown> | null;
  const id = st && typeof st === 'object' ? st[KEY] : null;
  return typeof id === 'number' ? id : null;
}

function isStaleEntry(): boolean {
  const id = currentLayerId();
  return id !== null && !stack.some((l) => l.id === id);
}

function goBackOverStaleEntry() {
  if (isStaleEntry()) {
    skipPops++;
    window.history.back();
  }
}

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('popstate', () => {
    if (skipPops > 0) {
      skipPops--;
      // Several layers closed at once: keep stepping back over their dead entries.
      goBackOverStaleEntry();
      return;
    }
    const top = stack[stack.length - 1];
    if (top) {
      stack.pop();
      top.popped = true;
      top.close();
    }
    // Landed on the entry of a layer that already closed (it was replaced while not on top):
    // step over it so the next back press does something visible.
    goBackOverStaleEntry();
  });
  // A reload keeps history.state: drop an entry left behind by a dialog that is no longer open.
  goBackOverStaleEntry();
}

install();

export function openLayer(level: number, close: () => void): Layer {
  install();
  const layer: Layer = { id: ++seq, level, close, popped: false };
  const st = (window.history.state as Record<string, unknown> | null) || {};
  const next = { ...st, [KEY]: layer.id };
  // Reuse the entry of a layer that just closed (one dialog replacing another) instead of stacking.
  if (isStaleEntry()) window.history.replaceState(next, '');
  else window.history.pushState(next, '');
  let i = stack.length;
  while (i > 0 && stack[i - 1].level > level) i--;
  stack.splice(i, 0, layer);
  return layer;
}

export function closeLayer(layer: Layer) {
  const idx = stack.indexOf(layer);
  if (idx >= 0) stack.splice(idx, 1);
  if (layer.popped) return;
  // Wait a tick: if another layer opens in the same update it takes over this entry.
  window.setTimeout(goBackOverStaleEntry, 0);
}

export function isTopLayer(layer: Layer | null): boolean {
  return !!layer && stack[stack.length - 1] === layer;
}

/** True while a dialog, sheet or drawer (level >= 1) is open. */
export function hasOpenOverlay(): boolean {
  return stack.some((l) => l.level >= 1);
}

/** Give a piece of UI its own back-button entry while `active` is true. */
export function useBackLayer(active: boolean, onClose: () => void, level = 1) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const layerRef = useRef<Layer | null>(null);
  useEffect(() => {
    if (!active) return;
    const layer = openLayer(level, () => closeRef.current());
    layerRef.current = layer;
    return () => {
      closeLayer(layer);
      if (layerRef.current === layer) layerRef.current = null;
    };
  }, [active, level]);
  return layerRef;
}
