import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Building2, ShieldCheck, Plus, X } from 'lucide-react';
import type { Provider } from '../../types';
import { useBackLayer } from '../../hooks/navHistory';
import { haptic, prefersReducedMotion } from '../../hooks/gestures';

interface DrawerTab<T extends string> {
  id: T;
  label: string;
  icon: React.FC<{ className?: string }>;
  badge?: number;
  sublabel?: string;
}

/**
 * Push-over drawer (phones): the operator menu slides in from the left and the page is pushed
 * aside (see .push-page) instead of being covered. Close with the X, a tap on the page, the back
 * button, Escape, or by swiping the drawer to the left.
 */
export function PushDrawer<T extends string>({
  open,
  onClose,
  provider,
  tabs,
  activeTab,
  onSelectTab,
  onAddPackage
}: {
  open: boolean;
  onClose: () => void;
  provider: Provider;
  tabs: DrawerTab<T>[];
  activeTab: T;
  onSelectTab: (id: T) => void;
  onAddPackage: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useBackLayer(open, onClose, 1);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const first = window.setTimeout(() => panelRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(first);
    };
  }, [open, onClose]);

  // Swipe the drawer left to close it; it follows the finger.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || !open) return;
    let x0 = 0;
    let y0 = 0;
    let dx = 0;
    let mode: 'idle' | 'pending' | 'drag' = 'idle';
    const start = (e: TouchEvent) => {
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      dx = 0;
      mode = 'pending';
    };
    const move = (e: TouchEvent) => {
      if (mode === 'idle') return;
      const mx = e.touches[0].clientX - x0;
      const my = e.touches[0].clientY - y0;
      if (mode === 'pending') {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (mx < 0 && -mx > Math.abs(my) * 1.3) {
          mode = 'drag';
          el.style.transition = 'none';
        } else {
          mode = 'idle';
          return;
        }
      }
      dx = Math.min(0, mx);
      el.style.transform = `translate3d(${dx}px,0,0)`;
    };
    const end = () => {
      if (mode !== 'drag') {
        mode = 'idle';
        return;
      }
      mode = 'idle';
      el.style.transition = prefersReducedMotion() ? 'none' : '';
      el.style.transform = '';
      if (dx < -80) {
        haptic(8);
        onClose();
      }
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [open, onClose]);

  return createPortal(
    <div className="lg:hidden" aria-hidden={!open}>
      {/* Tapping the pushed page closes the drawer */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-[55] transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        style={{ background: 'linear-gradient(90deg, rgba(13,21,17,0.35), rgba(13,21,17,0.12))' }}
      />
      <aside
        ref={panelRef}
        role={open ? 'dialog' : undefined}
        aria-modal={open || undefined}
        aria-label="Operator menu"
        className={`push-drawer fixed inset-y-0 left-0 z-[56] w-[min(78vw,300px)] flex flex-col bg-[#FAF7F2] dark:bg-[#0D1511] border-r border-[#E8DFC9] dark:border-[#23352A] shadow-2xl ${
          open ? 'is-open' : ''
        }`}
        style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))', paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        <div className="px-4 pb-4 flex items-start gap-3 border-b border-[#E8DFC9] dark:border-[#23352A]">
          <div className="w-11 h-11 rounded-2xl bg-[#284435] text-[#E8B94A] flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-serif font-bold text-[15px] leading-tight text-[#1F2A24] dark:text-[#EDF3EF] truncate">{provider.name}</p>
            <p className="text-[11px] text-[#6B7A72] dark:text-[#8DA195] truncate">{provider.location}</p>
            <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="w-3 h-3" />
              {provider.verified ? 'TALA verified' : 'Verification pending'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="min-w-[40px] min-h-[40px] -mr-1 flex items-center justify-center rounded-xl text-[#6B7A72] hover:bg-white dark:hover:bg-[#152019] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-1" aria-label="Operator sections">
          {tabs.map((tab, i) => {
            const Icon = tab.icon;
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`drawer-item w-full min-h-[52px] flex items-center gap-3 px-3 rounded-2xl text-left cursor-pointer ${
                  active
                    ? 'bg-[#284435] text-white shadow-sm'
                    : 'text-[#1F2A24] dark:text-[#EDF3EF] hover:bg-white dark:hover:bg-[#152019]'
                }`}
                style={{ animationDelay: `${80 + i * 28}ms` }}
              >
                <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? 'text-[#E8B94A]' : 'text-[#6B7A72] dark:text-[#8DA195]'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-bold truncate">{tab.label}</span>
                  {tab.sublabel && (
                    <span className={`block text-[10.5px] truncate ${active ? 'text-white/70' : 'text-[#6B7A72] dark:text-[#8DA195]'}`}>
                      {tab.sublabel}
                    </span>
                  )}
                </span>
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      active ? 'bg-[#E8B94A] text-[#1E332A]' : 'bg-[#FAF0E9] dark:bg-[#342217] text-[#D97843]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-3 pt-3 border-t border-[#E8DFC9] dark:border-[#23352A]">
          <button
            type="button"
            onClick={onAddPackage}
            className="w-full min-h-[48px] rounded-2xl bg-[#D97843] hover:bg-[#C4672F] text-white text-[13px] font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add tour package
          </button>
          <p className="mt-2 text-center text-[10px] text-[#8A9790]">Swipe left to close</p>
        </div>
      </aside>
    </div>,
    document.body
  );
}
