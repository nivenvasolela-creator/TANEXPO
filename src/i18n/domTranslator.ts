// Runtime Swahili translator. Most screens were written with English text inline, so instead of
// rewriting every component we translate what React renders: text nodes and the visible
// attributes (placeholder, title, aria-label, alt), using the phrase list in swDictionary.ts.
// The English original is remembered, so switching back to English restores it exactly.
// Text inside [data-no-translate] (and inputs/textareas) is never touched: operator-written
// content stays in the language the operator wrote it.
import { SW } from './swDictionary';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;
// Text inside these is never ours to change. Attributes are still translated on textareas
// (their placeholder), but not inside [data-no-translate].
const SKIP_SELECTOR = '[data-no-translate],script,style,textarea,code,pre,noscript';
const SKIP_ATTR_SELECTOR = '[data-no-translate],script,style';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

// Exact phrases, plus phrases with {0}-style slots turned into anchored regexes.
const exact = new Map<string, string>();
const patterns: { re: RegExp; slots: number[]; out: string }[] = [];
for (const [en, sw] of Object.entries(SW)) {
  if (!/\{\d\}/.test(en)) {
    exact.set(en, sw);
    continue;
  }
  // Need some real words around the slots, or the pattern would match anything.
  const letters = en.replace(/\{\d\}/g, '').replace(/[^A-Za-z]/g, '').length;
  if (letters < 3) continue;
  // "{0} Days", "{0} Hours": a short phrase after a leading slot only fits a number,
  // otherwise "{0} Day" would turn "Full Day" into nonsense.
  const numericLead = letters < 6 && en.startsWith('{');
  const slots: number[] = [];
  const source = en
    .split(/(\{\d\})/)
    .map((part) => {
      const m = /^\{(\d)\}$/.exec(part);
      if (m) {
        slots.push(Number(m[1]));
        return numericLead && slots.length === 1 ? '([\\d.,]+(?:\\s*[-–]\\s*[\\d.,]+)?)' : '(.*?)';
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  patterns.push({ re: new RegExp(`^${source}$`, 's'), slots, out: sw });
}
// Longer patterns first: the more literal text a pattern has, the more specific it is.
patterns.sort((a, b) => b.re.source.length - a.re.source.length);

const translateCore = (key: string): string | null => {
  const hit = exact.get(key);
  if (hit !== undefined) return hit;
  for (const p of patterns) {
    const m = p.re.exec(key);
    if (!m) continue;
    const values: Record<number, string> = {};
    p.slots.forEach((slot, i) => {
      const v = m[i + 1];
      // Slot values are often our own words too ("3 photos", "in Safari & Wildlife").
      values[slot] = exact.get(norm(v)) ?? v;
    });
    return p.out.replace(/\{(\d)\}/g, (_, d) => values[Number(d)] ?? '');
  }
  return null;
};

const cache = new Map<string, string | null>();
/** Swahili for an English string, or null when we have none. Keeps surrounding whitespace. */
export function translate(text: string): string | null {
  if (!/[A-Za-z]/.test(text)) return null;
  const key = norm(text);
  if (!key) return null;
  let sw = cache.get(key);
  if (sw === undefined) {
    sw = translateCore(key);
    if (cache.size > 5000) cache.clear();
    cache.set(key, sw);
  }
  if (sw === null) return null;
  const lead = /^\s*/.exec(text)![0];
  const trail = /\s*$/.exec(text)![0];
  return lead + sw + trail;
}

// What we wrote, and the English it replaced, per node/attribute.
const textOrig = new WeakMap<Text, { en: string; sw: string }>();
const attrOrig = new WeakMap<Element, Map<string, { en: string; sw: string }>>();
let titleOrig: { en: string; sw: string } | null = null;

const skipped = (el: Element | null) => !el || !!el.closest(SKIP_SELECTOR);

function doText(node: Text) {
  const prev = textOrig.get(node);
  const current = node.data;
  if (prev && current === prev.sw) return; // our own write
  // React (or anything else) put new text here: that is the new English.
  if (skipped(node.parentElement)) return;
  const sw = translate(current);
  if (sw === null || sw === current) {
    if (prev) textOrig.delete(node);
    return;
  }
  textOrig.set(node, { en: current, sw });
  node.data = sw;
}

function doAttrs(el: Element) {
  if (el.closest(SKIP_ATTR_SELECTOR)) return;
  for (const name of ATTRS) {
    const current = el.getAttribute(name);
    if (current === null) continue;
    let rec = attrOrig.get(el);
    const prev = rec?.get(name);
    if (prev && current === prev.sw) continue;
    const sw = translate(current);
    if (sw === null || sw === current) {
      rec?.delete(name);
      continue;
    }
    if (!rec) attrOrig.set(el, (rec = new Map()));
    rec.set(name, { en: current, sw });
    el.setAttribute(name, sw);
  }
}

function doTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    doText(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  doAttrs(el);
  if (skipped(el)) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (n.nodeType === Node.ELEMENT_NODE && (n as Element).matches(SKIP_SELECTOR)) {
        doAttrs(n as Element); // e.g. a textarea's placeholder
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
    else doAttrs(n as Element);
  }
}

function doTitle() {
  const current = document.title;
  if (titleOrig && current === titleOrig.sw) return;
  const sw = translate(current);
  if (sw === null || sw === current) {
    titleOrig = null;
    return;
  }
  titleOrig = { en: current, sw };
  document.title = sw;
}

let observer: MutationObserver | null = null;

export function enableSwahili() {
  document.documentElement.lang = 'sw';
  if (observer) return;
  doTree(document.body);
  doTitle();
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') {
        if (r.target.parentNode?.nodeName === 'TITLE') doTitle();
        else doText(r.target as Text);
      } else if (r.type === 'attributes') {
        doAttrs(r.target as Element);
      } else {
        if (r.target.nodeName === 'TITLE') doTitle();
        else r.addedNodes.forEach((n) => n.isConnected && doTree(n));
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });
}

export function disableSwahili() {
  document.documentElement.lang = 'en';
  if (!observer) return;
  observer.disconnect();
  observer = null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const rec = textOrig.get(n as Text);
      if (rec) {
        if ((n as Text).data === rec.sw) (n as Text).data = rec.en;
        textOrig.delete(n as Text);
      }
    } else {
      const rec = attrOrig.get(n as Element);
      if (rec) {
        for (const [name, v] of rec) if ((n as Element).getAttribute(name) === v.sw) (n as Element).setAttribute(name, v.en);
        attrOrig.delete(n as Element);
      }
    }
  }
  if (titleOrig && document.title === titleOrig.sw) document.title = titleOrig.en;
  titleOrig = null;
}
