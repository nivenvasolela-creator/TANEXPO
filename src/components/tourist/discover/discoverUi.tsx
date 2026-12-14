import React from 'react';
import { Landmark, Mountain, TreePine, Waves } from 'lucide-react';
import type { DiscoverPlace, RegionId, ThemeId } from '../../../data/discoverPlaces';
import { photoProps } from '../../../utils/images';

/** One quiet accent colour per region (dots, plain cards). */
export const REGION_TINT: Record<RegionId, { dot: string; from: string; to: string }> = {
  north: { dot: '#C98A2B', from: '#5A3A12', to: '#A9702A' },
  coast: { dot: '#2E7DAF', from: '#0F3550', to: '#2C7AA8' },
  south: { dot: '#3E8A5E', from: '#173826', to: '#3C7A55' },
  west: { dot: '#7A5BB5', from: '#2A1F45', to: '#6A54A0' }
};

const THEME_ICON: Record<ThemeId, React.ElementType> = { parks: TreePine, islands: Waves, mountains: Mountain, culture: Landmark };

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The place's photo, or (when no free photo exists yet) a plain card in the region's colour with
 * the place's initial. Never a photo of somewhere else.
 */
export const PlacePhoto: React.FC<{ place: DiscoverPlace; sizes: string; className?: string; eager?: boolean }> = ({ place, sizes, className = '', eager }) => {
  const tint = REGION_TINT[place.region];
  const Icon = THEME_ICON[place.theme];
  return (
    <span
      className={`block relative overflow-hidden ${className}`}
      style={{ backgroundImage: `linear-gradient(135deg, ${tint.from}, ${tint.to})` }}
    >
      {/* Plain card underneath: shows when there is no photo, or while one loads. */}
      <span className="absolute inset-0 flex items-end justify-between p-4" aria-hidden="true">
        <span className="font-serif text-6xl font-bold text-white/25 leading-none">{place.name.charAt(0)}</span>
        <Icon className="w-8 h-8 text-white/30" />
      </span>
      {place.photo && (
        <img
          {...photoProps(place.photo, sizes)}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}
    </span>
  );
};

/** A 12-month bar with the good months filled in. */
export const MonthBar: React.FC<{ months: number[]; current: number }> = ({ months, current }) => (
  <div className="grid grid-cols-12 gap-1" role="img" aria-label={`Best months: ${months.map((m) => MONTHS_LONG[m - 1]).join(', ')}`}>
    {MONTHS_SHORT.map((m, i) => {
      const good = months.includes(i + 1);
      return (
        <span key={m} className="flex flex-col items-center gap-1">
          <span
            className={`h-2 w-full rounded-full ${good ? 'bg-[#3E8A5E]' : 'bg-[#E8DFC9] dark:bg-[#23352A]'} ${i === current ? 'ring-2 ring-offset-1 ring-[#D97843] ring-offset-white dark:ring-offset-[#152019]' : ''}`}
          />
          <span className={`text-[10px] font-semibold ${i === current ? 'text-[#D97843]' : 'text-[#8A968F]'}`}>{m.charAt(0)}</span>
        </span>
      );
    })}
  </div>
);
