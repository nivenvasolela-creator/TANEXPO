import React, { useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useScrollCompact, expandBars } from '../../hooks/uiStores';
import { useLongPress } from '../../hooks/useLongPress';

export interface TabShortcut {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

export interface FloatingTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  /** Icon animation when the tab becomes active. */
  anim?: 'pop' | 'wiggle' | 'beat' | 'drop' | 'spin';
  badge?: number;
  badgeClass?: string;
  /** Press and hold the tab to show these. */
  shortcuts?: TabShortcut[];
}

interface Props<T extends string> {
  tabs: FloatingTab<T>[];
  /** Index of the tab with the lens (-1 = none). */
  activeIndex: number;
  onSelect: (id: T) => void;
  ariaLabel: string;
  /** Tailwind visibility, e.g. "md:hidden". */
  className?: string;
  /** Round glass button beside the pill (search, quick actions). */
  accessory?: React.ReactNode;
  /** Slide the bar away (e.g. while a drawer is open). */
  hidden?: boolean;
  holdHint?: string;
}

const HINT_KEY = 'tanexpo_hold_hint_seen';

function TabButton<T extends string>({
  tab,
  active,
  compact,
  onSelect,
  onHold
}: {
  key?: React.Key;
  tab: FloatingTab<T>;
  active: boolean;
  compact: boolean;
  onSelect: (id: T) => void;
  onHold: (id: T, el: HTMLElement) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const { handlers, guardClick } = useLongPress(() => {
    if (tab.shortcuts?.length && ref.current) onHold(tab.id, ref.current);
  });
  const Icon = tab.icon;
  return (
    <button
      ref={ref}
      type="button"
      {...(tab.shortcuts?.length ? handlers : {})}
      onClick={guardClick(() => onSelect(tab.id))}
      aria-current={active ? 'page' : undefined}
      aria-label={tab.badge ? `${tab.label} (${tab.badge})` : tab.label}
      className={`ftb-item relative z-[1] flex-1 min-w-0 flex flex-col items-center justify-center rounded-[22px] font-bold select-none cursor-pointer ${
        active ? 'text-[#1C2C24] dark:text-[#F3E2B3]' : 'text-[#5E6E66] dark:text-[#8DA195]'
      }`}
    >
      <span className="relative inline-flex">
        {/* Remounts on activation, so the animation replays every time the tab is chosen. */}
        <span key={active ? 'on' : 'off'} className={`inline-flex ${active ? `icon-anim-${tab.anim || 'pop'}` : ''}`}>
          <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.4 : 2} />
        </span>
        {tab.badge !== undefined && tab.badge > 0 && (
          <span
            className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center ${
              tab.badgeClass || 'bg-[#D97843] text-white'
            }`}
          >
            {tab.badge > 99 ? '99+' : tab.badge}
          </span>
        )}
      </span>
      <span className={`ftb-label text-[10.5px] leading-tight truncate max-w-full ${compact ? 'is-hidden' : ''}`}>
        {tab.label}
      </span>
    </button>
  );
}

/**
 * Floating glass tab bar for phones:
 * - a lens slides between tabs (floating pill);
 * - shrinks to icons while scrolling down, grows back on scroll up or tap;
 * - icons animate when chosen; hold a tab for its shortcuts;
 * - optional round accessory button (search, quick actions) beside it.
 */
export function FloatingTabBar<T extends string>({
  tabs,
  activeIndex,
  onSelect,
  ariaLabel,
  className = '',
  accessory,
  hidden = false,
  holdHint
}: Props<T>) {
  const compact = useScrollCompact();
  const [menu, setMenu] = useState<{ id: T; left: number; origin: number } | null>(null);
  const [showHint, setShowHint] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  // One-time hint that tabs have shortcuts.
  useEffect(() => {
    if (!holdHint) return;
    let seen = true;
    try {
      seen = localStorage.getItem(HINT_KEY) === '1';
    } catch {
      /* storage blocked */
    }
    if (seen) return;
    const show = window.setTimeout(() => setShowHint(true), 2500);
    const hide = window.setTimeout(() => {
      setShowHint(false);
      try {
        localStorage.setItem(HINT_KEY, '1');
      } catch {
        /* storage blocked */
      }
    }, 8500);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [holdHint]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  const openMenu = (id: T, el: HTMLElement) => {
    const bar = barRef.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setShowHint(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      /* storage blocked */
    }
    const x = r.left + r.width / 2 - (bar?.left || 0);
    const width = bar?.width || window.innerWidth;
    const left = Math.max(0, Math.min(x - 112, width - 224));
    setMenu({ id, left, origin: x - left });
  };

  const menuTab = menu ? tabs.find((t) => t.id === menu.id) : null;
  const n = tabs.length;
  const pillMax = compact ? n * 46 + 12 : 520;

  return (
    <>
      {menu && (
        <div className="fixed inset-0 z-[45] bg-black/10 dark:bg-black/30 animate-fade-in" onClick={() => setMenu(null)} aria-hidden="true" />
      )}
      <nav
        aria-label={ariaLabel}
        onPointerDown={() => showHint && setShowHint(false)}
        className={`ftb fixed inset-x-3 bottom-floating z-[46] flex items-end justify-center gap-2 pointer-events-none ${className} ${
          hidden ? 'ftb-hidden' : ''
        }`}
      >
        <div
          ref={barRef}
          className="relative flex-1 pointer-events-auto ftb-pill-wrap"
          style={{ maxWidth: pillMax }}
          onClick={compact ? expandBars : undefined}
        >
          {/* Shortcuts (hold a tab) */}
          {menu && menuTab?.shortcuts && (
            <div
              role="menu"
              aria-label={`${menuTab.label} shortcuts`}
              className="grow-menu absolute bottom-full mb-3 w-56 glass glass-capsule rounded-3xl border p-1.5"
              style={{ left: menu.left, transformOrigin: `${menu.origin}px 100%` }}
            >
              <p className="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7A72] dark:text-[#8DA195]">
                {menuTab.label}
              </p>
              {menuTab.shortcuts.map((s, i) => {
                const SIcon = s.icon;
                return (
                  <button
                    key={s.label}
                    type="button"
                    role="menuitem"
                    autoFocus={i === 0}
                    onClick={() => {
                      setMenu(null);
                      s.onSelect();
                    }}
                    className="w-full min-h-[44px] flex items-center gap-3 px-3 rounded-2xl text-left text-[13px] font-semibold text-[#1F2A24] dark:text-[#EDF3EF] hover:bg-white/70 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <SIcon className="w-4 h-4 text-[#D97843] shrink-0" />
                    <span className="truncate">{s.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {showHint && !menu && holdHint && (
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 whitespace-nowrap px-3 py-1.5 rounded-full bg-[#1C2C24] text-[#F3E2B3] text-[11px] font-semibold shadow-lg animate-fade-in">
              {holdHint}
            </div>
          )}

          <div className={`ftb-pill glass glass-capsule rounded-[30px] border ${compact ? 'is-compact' : ''}`}>
            <div className="relative flex items-stretch">
              {activeIndex >= 0 && (
                <span
                  aria-hidden="true"
                  className="ftb-lens tab-lens absolute inset-y-0 left-0 rounded-[22px]"
                  style={{ width: `${100 / n}%`, transform: `translate3d(${activeIndex * 100}%,0,0)` }}
                />
              )}
              {tabs.map((tab, i) => (
                <TabButton key={tab.id} tab={tab} active={i === activeIndex} compact={compact} onSelect={onSelect} onHold={openMenu} />
              ))}
            </div>
          </div>
        </div>
        {accessory && <div className="pointer-events-auto shrink-0">{accessory}</div>}
      </nav>
    </>
  );
}

/** Round glass button used beside the tab bar. */
export const RoundGlassButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(({ label, className = '', children, ...rest }, ref) => {
  const compact = useScrollCompact();
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={`ftb-round glass glass-capsule border rounded-full flex items-center justify-center text-[#1C2C24] dark:text-[#F3E2B3] cursor-pointer ${
        compact ? 'is-compact' : ''
      } ${className}`}
    >
      {children}
    </button>
  );
});
RoundGlassButton.displayName = 'RoundGlassButton';
