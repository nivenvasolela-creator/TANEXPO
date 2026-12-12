import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useBackLayer } from '../../hooks/navHistory';
import { prefersReducedMotion } from '../../hooks/gestures';

export interface ViewerItem {
  kind: 'image' | 'video';
  /** The sharpest version: shown full screen. */
  url: string;
  /** A small version that is probably cached already; shown at once while `url` loads. */
  thumb?: string;
  /** Used if `url` fails to load. */
  fallback?: string;
  caption?: string;
  alt?: string;
}

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

type Gesture =
  | { mode: 'idle' }
  | { mode: 'pending' | 'swipe' | 'dismiss' | 'pan'; x0: number; y0: number; t0: number; tx0: number; ty0: number }
  | { mode: 'pinch'; dist0: number; mx0: number; my0: number; s0: number; tx0: number; ty0: number };

/**
 * Full-screen photo and video viewer, built for phones:
 * swipe sideways between photos, pinch or double-tap to zoom, drag to look around a zoomed
 * photo, swipe down to close, tap to hide the controls. Photos open at their sharpest
 * version (uncropped), with the small card image shown instantly underneath while it loads.
 * Keyboard: arrows, +/-, Escape. The phone's back button closes only the viewer.
 */
export const PhotoViewer: React.FC<{
  items: ViewerItem[];
  start?: number;
  title: string;
  onClose: () => void;
}> = ({ items, start = 0, title, onClose }) => {
  const count = items.length;
  const [index, setIndex] = useState(() => Math.min(Math.max(0, start), Math.max(0, count - 1)));
  const [chrome, setChrome] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [vw, setVw] = useState(() => window.innerWidth);
  const reduced = useRef(prefersReducedMotion());

  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const mediaRefs = useRef<Map<number, HTMLElement>>(new Map());
  const view = useRef({ s: 1, tx: 0, ty: 0 });
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gesture = useRef<Gesture>({ mode: 'idle' });
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const tapTimer = useRef<number | null>(null);
  const closing = useRef(false);

  useBackLayer(true, onClose, 2);

  const dur = (ms: number) => (reduced.current ? 0 : ms);

  // ---- layout helpers ----
  const activeEl = () => mediaRefs.current.get(index) || null;

  const applyView = useCallback(
    (animate: boolean) => {
      const el = mediaRefs.current.get(index);
      if (!el) return;
      const { s, tx, ty } = view.current;
      el.style.transition = animate ? `transform ${dur(260)}ms ${EASE}` : 'none';
      el.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
      setZoomed(s > 1.01);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index]
  );

  const setTrack = useCallback(
    (dx: number, animate: boolean) => {
      const t = trackRef.current;
      if (!t) return;
      t.style.transition = animate ? `transform ${dur(300)}ms ${EASE}` : 'none';
      t.style.transform = `translate3d(${-index * vw + dx}px, 0, 0)`;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, vw]
  );

  const setBackdrop = (opacity: number, animate: boolean) => {
    const r = rootRef.current;
    if (!r) return;
    r.style.transition = animate ? `background-color ${dur(260)}ms ${EASE}` : 'none';
    r.style.backgroundColor = `rgba(0,0,0,${opacity})`;
  };

  /** How far a zoomed photo may move before its edge would leave the screen edge. */
  const bounds = (s: number) => {
    const el = activeEl();
    const root = rootRef.current;
    if (!el || !root) return { mx: 0, my: 0 };
    // The photo itself, not the full-screen frame around it.
    const img = (el.querySelector('[data-main]') as HTMLElement | null) || el;
    const w = img.offsetWidth * s;
    const h = img.offsetHeight * s;
    return { mx: Math.max(0, (w - root.clientWidth) / 2), my: Math.max(0, (h - root.clientHeight) / 2) };
  };

  const clampView = () => {
    const v = view.current;
    v.s = Math.min(MAX_SCALE, Math.max(1, v.s));
    const { mx, my } = bounds(v.s);
    v.tx = Math.min(mx, Math.max(-mx, v.tx));
    v.ty = Math.min(my, Math.max(-my, v.ty));
    if (v.s === 1) {
      v.tx = 0;
      v.ty = 0;
    }
  };

  const resetView = useCallback(() => {
    view.current = { s: 1, tx: 0, ty: 0 };
  }, []);

  /** Zoom to `s`, keeping the screen point (px, py) (relative to the centre) where it is. */
  const zoomAt = (s: number, px: number, py: number) => {
    const v = view.current;
    const cx = (px - v.tx) / v.s;
    const cy = (py - v.ty) / v.s;
    v.s = s;
    v.tx = px - s * cx;
    v.ty = py - s * cy;
    clampView();
    applyView(true);
  };

  const centreOf = (clientX: number, clientY: number) => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
  };

  const go = useCallback(
    (d: number) => {
      if (count < 2) return;
      setIndex((i) => Math.min(count - 1, Math.max(0, i + d)));
    },
    [count]
  );

  const zoomButton = (dir: 1 | -1) => {
    if (items[index]?.kind !== 'image') return;
    const s = dir > 0 ? Math.min(MAX_SCALE, view.current.s * 1.6) : Math.max(1, view.current.s / 1.6);
    zoomAt(s, 0, 0);
  };

  const requestClose = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    onClose();
  }, [onClose]);

  // ---- effects ----
  useLayoutEffect(() => {
    // New photo: start un-zoomed, slide the track to it.
    resetView();
    mediaRefs.current.forEach((el) => {
      el.style.transition = 'none';
      el.style.transform = '';
    });
    setZoomed(false);
    setTrack(0, true);
  }, [index, setTrack, resetView]);

  useEffect(() => {
    const onResize = () => setVw(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const html = document.documentElement;
    const prev = [document.body.style.overflow, html.style.overflow];
    document.body.style.overflow = 'hidden';
    html.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev[0];
      html.style.overflow = prev[1];
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Close only the viewer, not the dialog underneath it.
        e.stopImmediatePropagation();
        e.preventDefault();
        requestClose();
      } else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === '+' || e.key === '=') zoomButton(1);
      else if (e.key === '-') zoomButton(-1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Mouse wheel / trackpad pinch zooms around the pointer (desktop).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (items[index]?.kind !== 'image') return;
      e.preventDefault();
      const c = centreOf(e.clientX, e.clientY);
      const s = Math.min(MAX_SCALE, Math.max(1, view.current.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025))));
      const v = view.current;
      const cx = (c.x - v.tx) / v.s;
      const cy = (c.y - v.ty) / v.s;
      v.s = s;
      v.tx = c.x - s * cx;
      v.ty = c.y - s * cy;
      clampView();
      applyView(false);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  });

  // ---- touch / mouse gestures (pointer events) ----
  const isUi = (t: EventTarget | null) =>
    t instanceof Element && !!t.closest('button, a, video, [data-viewer-ui]');

  const onPointerDown = (e: React.PointerEvent) => {
    if (isUi(e.target) || closing.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      rootRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* not supported */
    }
    const v = view.current;
    if (pointers.current.size === 2 && items[index]?.kind === 'image') {
      const [a, b] = [...pointers.current.values()];
      const m = centreOf((a.x + b.x) / 2, (a.y + b.y) / 2);
      gesture.current = {
        mode: 'pinch',
        dist0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mx0: m.x,
        my0: m.y,
        s0: v.s,
        tx0: v.tx,
        ty0: v.ty
      };
      setTrack(0, true);
      setBackdrop(1, true);
    } else if (pointers.current.size === 1) {
      gesture.current = {
        mode: v.s > 1.01 ? 'pan' : 'pending',
        x0: e.clientX,
        y0: e.clientY,
        t0: performance.now(),
        tx0: v.tx,
        ty0: v.ty
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const v = view.current;
    if (g.mode === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (!b) return;
      const m = centreOf((a.x + b.x) / 2, (a.y + b.y) / 2);
      let s = g.s0 * (Math.hypot(a.x - b.x, a.y - b.y) / g.dist0);
      // Rubber band past the limits, like iOS Photos.
      if (s < 1) s = 1 - (1 - s) * 0.35;
      if (s > MAX_SCALE) s = MAX_SCALE + (s - MAX_SCALE) * 0.2;
      const cx = (g.mx0 - g.tx0) / g.s0;
      const cy = (g.my0 - g.ty0) / g.s0;
      v.s = s;
      v.tx = m.x - s * cx;
      v.ty = m.y - s * cy;
      applyView(false);
      return;
    }
    if (g.mode === 'idle') return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (g.mode === 'pending') {
      if (Math.hypot(dx, dy) < 8) return;
      g.mode = Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'dismiss';
      if (g.mode === 'dismiss') setChrome(false);
    }
    if (g.mode === 'swipe') {
      const atEdge = (index === 0 && dx > 0) || (index === count - 1 && dx < 0);
      setTrack(atEdge ? dx * 0.3 : dx, false);
    } else if (g.mode === 'dismiss') {
      const el = activeEl();
      const p = Math.min(1, Math.abs(dy) / (window.innerHeight * 0.6));
      if (el) {
        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx * 0.5}px, ${dy}px, 0) scale(${1 - p * 0.25})`;
      }
      setBackdrop(1 - p * 0.9, false);
    } else if (g.mode === 'pan') {
      const { mx, my } = bounds(v.s);
      const soft = (val: number, m: number) => (val > m ? m + (val - m) * 0.3 : val < -m ? -m + (val + m) * 0.3 : val);
      v.tx = soft(g.tx0 + dx, mx);
      v.ty = soft(g.ty0 + dy, my);
      applyView(false);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    const v = view.current;

    if (g.mode === 'pinch') {
      // One finger lifted: settle the zoom, keep panning with the other finger.
      clampView();
      applyView(true);
      const rest = [...pointers.current.values()][0];
      gesture.current = rest
        ? { mode: v.s > 1.01 ? 'pan' : 'idle', x0: rest.x, y0: rest.y, t0: performance.now(), tx0: v.tx, ty0: v.ty } as Gesture
        : { mode: 'idle' };
      return;
    }
    if (g.mode === 'idle') return;
    gesture.current = { mode: 'idle' };
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    const dt = Math.max(1, performance.now() - g.t0);

    if (g.mode === 'swipe') {
      const fast = Math.abs(dx) / dt > 0.45;
      if ((Math.abs(dx) > vw * 0.2 || fast) && ((dx < 0 && index < count - 1) || (dx > 0 && index > 0))) {
        go(dx < 0 ? 1 : -1);
      } else {
        setTrack(0, true);
      }
      return;
    }
    if (g.mode === 'dismiss') {
      const fast = Math.abs(dy) / dt > 0.5;
      if (Math.abs(dy) > 110 || (fast && Math.abs(dy) > 40)) {
        const el = activeEl();
        if (el) {
          el.style.transition = `transform ${dur(200)}ms ease-out, opacity ${dur(200)}ms ease-out`;
          el.style.transform = `translate3d(${dx * 0.5}px, ${Math.sign(dy) * window.innerHeight}px, 0) scale(0.7)`;
          el.style.opacity = '0';
        }
        setBackdrop(0, true);
        window.setTimeout(requestClose, dur(190));
      } else {
        resetView();
        applyView(true);
        setBackdrop(1, true);
        setChrome(true);
      }
      return;
    }
    if (g.mode === 'pan') {
      if (Math.hypot(dx, dy) >= 10) {
        clampView();
        applyView(true);
        return;
      }
    }
    // A tap (pending or a still pan): double-tap zooms, single tap shows/hides the controls.
    if (Math.hypot(dx, dy) < 10 && dt < 300) {
      const now = performance.now();
      const last = lastTap.current;
      if (last && now - last.t < 300 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40) {
        lastTap.current = null;
        if (tapTimer.current) window.clearTimeout(tapTimer.current);
        if (items[index]?.kind !== 'image') return;
        if (v.s > 1.01) {
          resetView();
          applyView(true);
        } else {
          const c = centreOf(e.clientX, e.clientY);
          zoomAt(DOUBLE_TAP_SCALE, c.x, c.y);
        }
      } else {
        lastTap.current = { t: now, x: e.clientX, y: e.clientY };
        if (tapTimer.current) window.clearTimeout(tapTimer.current);
        tapTimer.current = window.setTimeout(() => setChrome((c) => !c), 300);
      }
    }
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    gesture.current = { mode: 'idle' };
    clampView();
    applyView(true);
    setTrack(0, true);
    setBackdrop(1, true);
  };

  if (count === 0) return null;
  const item = items[index];
  const uiFade = `transition-opacity duration-200 ${chrome ? 'opacity-100' : 'opacity-0 pointer-events-none'}`;

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={item.kind === 'image' ? `${title}: photo ${index + 1} of ${count}` : `${title}: video ${index + 1} of ${count}`}
      data-no-swipe
      className="fixed inset-0 z-[70] overflow-hidden select-none"
      style={{ backgroundColor: 'rgba(0,0,0,1)', touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Slides */}
      <div
        ref={trackRef}
        className="absolute inset-0 flex will-change-transform"
        style={{ width: `${count * vw}px`, transform: `translate3d(${-index * vw}px,0,0)` }}
      >
        {items.map((it, i) => (
          <div
            key={i}
            className="relative h-full shrink-0 flex items-center justify-center"
            style={{ width: `${vw}px` }}
            aria-hidden={i !== index}
          >
            {Math.abs(i - index) <= 1 &&
              (it.kind === 'image' ? (
                <ViewerImage
                  item={it}
                  label={it.alt || `${title}, photo ${i + 1}`}
                  setRef={(el) => {
                    if (el) mediaRefs.current.set(i, el);
                    else mediaRefs.current.delete(i);
                  }}
                />
              ) : (
                <video
                  ref={(el) => {
                    if (el) mediaRefs.current.set(i, el);
                    else mediaRefs.current.delete(i);
                  }}
                  src={i === index ? it.url : undefined}
                  controls
                  autoPlay={i === index}
                  playsInline
                  preload="metadata"
                  className="max-w-full max-h-full bg-black"
                />
              ))}
          </div>
        ))}
      </div>

      {/* Top bar */}
      <div
        data-viewer-ui
        className={`absolute inset-x-0 top-0 flex items-center justify-between gap-3 px-3 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 bg-linear-to-b from-black/70 to-transparent text-white ${uiFade}`}
      >
        <button
          ref={closeRef}
          type="button"
          onClick={requestClose}
          aria-label="Close"
          className="w-11 h-11 shrink-0 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-sm font-semibold truncate">{title}</p>
          {count > 1 && (
            <p className="text-xs text-white/70 tabular-nums">
              {index + 1} / {count}
            </p>
          )}
        </div>
        {item.kind === 'image' ? (
          <button
            type="button"
            onClick={() => (zoomed ? (resetView(), applyView(true)) : zoomAt(DOUBLE_TAP_SCALE, 0, 0))}
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
            className="w-11 h-11 shrink-0 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center cursor-pointer"
          >
            {zoomed ? <ZoomOut className="w-5 h-5" /> : <ZoomIn className="w-5 h-5" />}
          </button>
        ) : (
          <span className="w-11 h-11 shrink-0" />
        )}
      </div>

      {/* Arrows (larger screens) */}
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={index === 0}
            aria-label="Previous"
            className={`absolute left-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white hidden sm:flex items-center justify-center cursor-pointer disabled:opacity-0 ${uiFade}`}
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={index === count - 1}
            aria-label="Next"
            className={`absolute right-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white hidden sm:flex items-center justify-center cursor-pointer disabled:opacity-0 ${uiFade}`}
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        </>
      )}

      {/* Caption + thumbnails */}
      {(item.caption || count > 1) && (
        <div
          data-viewer-ui
          className={`absolute inset-x-0 bottom-0 px-3 sm:px-4 pt-8 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-linear-to-t from-black/75 to-transparent text-white ${uiFade}`}
        >
          {item.caption && <p className="text-sm text-white/90 text-center mb-2 line-clamp-2 max-w-2xl mx-auto">{item.caption}</p>}
          {count > 1 && (
            <div className="flex justify-center">
              <div className="flex gap-1.5 overflow-x-auto max-w-full px-1 py-1 [scrollbar-width:none]">
                {items.map((it, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setIndex(i)}
                    aria-label={`${it.kind === 'image' ? 'Photo' : 'Video'} ${i + 1}`}
                    aria-current={i === index}
                    className={`relative shrink-0 w-12 h-12 rounded-lg overflow-hidden cursor-pointer transition ${
                      i === index ? 'ring-2 ring-white opacity-100' : 'opacity-55 hover:opacity-90'
                    }`}
                  >
                    {it.kind === 'image' ? (
                      <img src={it.thumb || it.url} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                    ) : (
                      <span className="absolute inset-0 flex items-center justify-center bg-[#284435] text-white text-[10px] font-bold">▶</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};

/** One photo: the small cached version shows at once, the sharp one fades in on top. */
const ViewerImage: React.FC<{ item: ViewerItem; label: string; setRef: (el: HTMLElement | null) => void }> = ({
  item,
  label,
  setRef
}) => {
  const [src, setSrc] = useState(item.url);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div ref={setRef} className="relative w-full h-full flex items-center justify-center will-change-transform">
      {item.thumb && !loaded && (
        <img src={item.thumb} alt="" aria-hidden="true" className="absolute max-w-full max-h-full w-auto h-auto object-contain blur-[2px]" draggable={false} />
      )}
      {!loaded && !failed && (
        <span className="absolute w-8 h-8 rounded-full border-2 border-white/30 border-t-white animate-spin" aria-hidden="true" />
      )}
      {failed ? (
        <p className="text-white/70 text-sm">This photo could not be loaded.</p>
      ) : (
        <img
          data-main
          src={src}
          alt={label}
          draggable={false}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (item.fallback && src !== item.fallback) setSrc(item.fallback);
            else if (item.thumb && src !== item.thumb) setSrc(item.thumb);
            else setFailed(true);
          }}
          className={`relative max-w-full max-h-full object-contain transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  );
};

/** Sharpest version of a photo URL for full-screen viewing, plus a small one to show first. */
export function viewerSources(url: string): Pick<ViewerItem, 'url' | 'thumb' | 'fallback'> {
  if (/^\/photos\/[a-z0-9-]+$/.test(url)) {
    return { url: `${url}-full.webp`, thumb: `${url}-640.webp`, fallback: `${url}-1280.webp` };
  }
  if (url.includes('images.unsplash.com')) {
    try {
      const big = new URL(url);
      big.searchParams.set('auto', 'format');
      big.searchParams.set('fit', 'max');
      big.searchParams.set('w', '2048');
      big.searchParams.set('q', '80');
      const small = new URL(url);
      small.searchParams.set('auto', 'format');
      small.searchParams.set('fit', 'crop');
      small.searchParams.set('w', '640');
      small.searchParams.set('q', '70');
      return { url: big.toString(), thumb: small.toString(), fallback: url };
    } catch {
      return { url };
    }
  }
  return { url };
}
