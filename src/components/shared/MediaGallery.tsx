import React, { useCallback, useMemo, useState } from 'react';
import { Play, Images } from 'lucide-react';
import type { ListingMedia } from '../../types';
import { PhotoViewer, type ViewerItem } from './PhotoViewer';

/**
 * Swipeable strip of a package's photos and videos. Videos show a play badge and only load
 * when opened, so browsing stays light on mobile data.
 */
export const MediaGallery: React.FC<{ media?: ListingMedia[]; title: string; className?: string }> = ({ media, title, className = '' }) => {
  const [open, setOpen] = useState<number | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const items = useMemo<ViewerItem[]>(
    () => (media || []).map((m, i) => ({ kind: m.kind, url: m.url, alt: `${title}, ${m.kind === 'image' ? 'photo' : 'video'} ${i + 1}` })),
    [media, title]
  );
  if (!media || media.length === 0) return null;

  return (
    <div className={className}>
      <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:thin]" aria-label={`${title}: photos and videos`}>
        {media.map((m, i) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setOpen(i)}
            aria-label={`Open ${m.kind === 'image' ? 'photo' : 'video'} ${i + 1} of ${media.length}`}
            className={`relative shrink-0 snap-start overflow-hidden rounded-xl bg-[#1C2C24] cursor-pointer ${
              i === 0 ? 'w-64 h-40 sm:w-72 sm:h-44' : 'w-40 h-40 sm:h-44'
            }`}
          >
            {m.kind === 'image' ? (
              <img src={m.url} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center bg-linear-to-br from-[#284435] to-[#0D1511]">
                <span className="w-12 h-12 rounded-full bg-white/90 text-[#1C2C24] flex items-center justify-center shadow-lg">
                  <Play className="w-5 h-5 ml-0.5 fill-current" />
                </span>
              </span>
            )}
            {i === 0 && media.length > 1 && (
              <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/55 text-white text-[11px] font-bold">
                <Images className="w-3.5 h-3.5" /> {media.length}
              </span>
            )}
          </button>
        ))}
      </div>
      {open !== null && <PhotoViewer items={items} start={open} title={title} onClose={close} />}
    </div>
  );
};

/** The package's cover photo URL, if it has one. */
export function coverPhoto(media?: ListingMedia[]): string | null {
  return media?.find((m) => m.kind === 'image')?.url ?? null;
}
