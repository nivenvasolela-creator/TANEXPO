import React from 'react';

/**
 * The TANEXPO mark: a copper T with a flight swoosh and a plane, always on its own black (as in
 * the source art, docs/brand/tanexpo-logo-source.png). `tile` = rounded black square (header,
 * sign-up sheet); without it the same square, slightly rounder, for dark surfaces (footer, voucher).
 * All logo files are built by scripts/build-brand.mjs.
 */
export const BrandMark: React.FC<{ size?: number; tile?: boolean; className?: string }> = ({
  size = 36,
  tile = true,
  className = ''
}) => (
  <span
    className={`inline-flex shrink-0 overflow-hidden bg-black ${tile ? 'rounded-xl shadow-xs' : 'rounded-lg'} ${className}`}
    style={{ width: size, height: size }}
  >
    <img
      src="/brand/tanexpo-mark.webp"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      className="block w-full h-full select-none"
    />
  </span>
);
