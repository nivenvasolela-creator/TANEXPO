import React, { useEffect } from 'react';
import { Plus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { RoundGlassButton } from '../shared/FloatingTabBar';
import { useBackLayer } from '../../hooks/navHistory';

interface QuickAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

/**
 * Grows into a menu: the round "+" beside the tab bar turns into an "x" and a menu grows out
 * of it (anchored at the button, so it reads as the button expanding).
 */
export const QuickActions: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: QuickAction[];
}> = ({ open, onOpenChange, actions }) => {
  useBackLayer(open, () => onOpenChange(false), 1);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onOpenChange(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  return (
    <div className="relative">
      {open && (
        <>
          <div className="fixed inset-0 z-[-1] bg-black/25 animate-fade-in" onClick={() => onOpenChange(false)} aria-hidden="true" />
          <div
            role="menu"
            aria-label="Quick actions"
            className="grow-menu absolute right-0 bottom-full mb-3 w-[min(80vw,290px)] rounded-[26px] p-2 bg-[#1C2C24] text-white shadow-2xl border border-[#2E4537]"
            style={{ transformOrigin: 'calc(100% - 30px) 100%' }}
          >
            <p className="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#E8B94A]">Quick actions</p>
            {actions.map((a, i) => {
              const Icon = a.icon;
              return (
                <button
                  key={a.label}
                  type="button"
                  role="menuitem"
                  autoFocus={i === 0}
                  onClick={() => {
                    onOpenChange(false);
                    window.setTimeout(a.onSelect, 0);
                  }}
                  className="w-full min-h-[50px] flex items-center gap-3 px-3 rounded-2xl text-left text-[13px] font-semibold hover:bg-white/10 cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-[#E8B94A]" />
                  </span>
                  <span className="min-w-0">{a.label}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <RoundGlassButton
        label={open ? 'Close quick actions' : 'Quick actions'}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => onOpenChange(!open)}
        className={open ? '!bg-[#1C2C24] !text-[#E8B94A]' : ''}
      >
        <Plus className={`w-6 h-6 transition-transform duration-300 ${open ? 'rotate-45' : ''}`} strokeWidth={2.4} />
      </RoundGlassButton>
    </div>
  );
};
