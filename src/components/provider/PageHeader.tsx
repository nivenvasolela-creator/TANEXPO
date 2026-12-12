import React from 'react';

/** Quiet section header for operator pages: a title, an optional one-line hint and an optional action. No card. */
export const PageHeader: React.FC<{
  title: string;
  count?: number;
  hint?: string;
  badge?: React.ReactNode;
  action?: React.ReactNode;
}> = ({ title, count, hint, badge, action }) => (
  <div className="flex items-end justify-between gap-3 px-1">
    <div className="min-w-0">
      <h2 className="font-serif text-[26px] leading-tight font-bold text-[#284435] dark:text-[#EDF3EF]">
        {title}
        {count !== undefined && <span className="ml-2 text-base font-sans font-semibold text-[#8A9790] dark:text-[#6B7A72]">{count}</span>}
      </h2>
      {(hint || badge) && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {hint && <p className="text-[13px] text-[#6B7A72] dark:text-[#8DA195]">{hint}</p>}
          {badge}
        </div>
      )}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export const DemoPaymentsBadge: React.FC = () => (
  <span className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
    Demo payments
  </span>
);
