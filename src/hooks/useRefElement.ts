import { useEffect, useState, RefObject } from 'react';

/**
 * The element a ref points to, as state. A section can mount after the first render (the operator
 * dashboard shows a placeholder until its data loads), and effects keyed on the ref object alone
 * would never see it. This re-checks after every render and updates when the element changes.
 */
export function useRefElement<T extends HTMLElement>(ref: RefObject<T | null>): T | null {
  const [el, setEl] = useState<T | null>(null);
  useEffect(() => {
    if (ref.current !== el) setEl(ref.current);
  });
  return el;
}
