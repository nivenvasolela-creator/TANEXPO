import React, { useState } from 'react';
import { Check, Share2 } from 'lucide-react';

/**
 * Share a place or operator. Phones open their share sheet (WhatsApp, SMS...); elsewhere the
 * link is copied. The link shows a proper preview (title, photo) because the server fills it in.
 */
export const ShareButton: React.FC<{ path: string; title: string; className?: string }> = ({ path, title, className }) => {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = `${window.location.origin}${path}`;
    try {
      if (navigator.share) {
        await navigator.share({ title, text: title, url });
        return;
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.open(`https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`, '_blank', 'noopener');
    }
  };
  return (
    <button type="button" onClick={share} aria-label={copied ? 'Link copied' : 'Share'} title={copied ? 'Link copied' : 'Share'} className={className}>
      {copied ? <Check className="w-5 h-5" /> : <Share2 className="w-5 h-5" />}
    </button>
  );
};
