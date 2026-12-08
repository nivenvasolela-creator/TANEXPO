import React from 'react';

/**
 * The TANEXPO mark: a T rising out of Kilimanjaro's flat-topped silhouette, an acacia, and a
 * flight swoosh. `tile` puts it on the brand's deep green tile (header, onboarding); without it
 * the gold mark sits directly on a dark surface (footer, voucher).
 * Source art: public/brand/ (full mark, simplified icon, maskable icon).
 */
export const BrandMark: React.FC<{ size?: number; tile?: boolean; className?: string }> = ({
  size = 36,
  tile = true,
  className = ''
}) => {
  const img = (
    <img
      src="/brand/tanexpo-mark.svg"
      alt=""
      aria-hidden="true"
      width={tile ? Math.round(size * 0.78) : size}
      height={tile ? Math.round(size * 0.78) : size}
      draggable={false}
      className="block select-none"
    />
  );
  if (!tile) return <span className={`inline-flex shrink-0 ${className}`}>{img}</span>;
  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 rounded-xl bg-linear-to-b from-[#22382C] to-[#13201A] shadow-xs ${className}`}
      style={{ width: size, height: size }}
    >
      {img}
    </span>
  );
};
