/**
 * Escapes text before it goes into an HTML string (Leaflet pins and popups are built from HTML).
 * Operators type their own names, locations and licence numbers, so anything they control must
 * pass through this, or a crafted name could inject markup into every visitor's map.
 */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );
