import type { DestinationPlace, ListingPackage, Provider } from '../types';
import { Taste, topKeys } from './taste';

/**
 * Ranking with reasons. Every suggestion says WHY it is there ("Because you looked at Safari"),
 * so the app never feels like it is guessing behind someone's back.
 */

const norm = (m: Record<string, number>) => {
  const max = Math.max(0, ...Object.values(m));
  return (k: string) => (max > 0 ? (m[k] || 0) / max : 0);
};

export function providerAffinity(p: Provider, listings: ListingPackage[], t: Taste): number {
  const cat = norm(t.cats);
  const prov = norm(t.providers);
  const cats = new Set([p.category, ...listings.filter((l) => l.providerId === p.id && l.active).map((l) => l.category)]);
  let catScore = 0;
  for (const c of cats) catScore = Math.max(catScore, cat(String(c)));
  return catScore * 2 + prov(String(p.id)) * 1.5;
}

/** Stable re-order: strong matches move up, everything else keeps its usual order. */
export function rankProviders(providers: Provider[], listings: ListingPackage[], t: Taste): Provider[] {
  return providers
    .map((p, i) => ({ p, i, s: providerAffinity(p, listings, t) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.p);
}

export function rankPlaces(places: DestinationPlace[], t: Taste): DestinationPlace[] {
  const cat = norm(t.cats);
  const pl = norm(t.places);
  return places
    .map((d, i) => ({ d, i, s: cat(d.categoryId) * 1.5 + pl(d.id) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.d);
}

export function rankCategoryIds<T extends { id: string }>(cats: T[], t: Taste): T[] {
  const c = norm(t.cats);
  return cats.map((x, i) => ({ x, i, s: c(x.id) })).sort((a, b) => b.s - a.s || a.i - b.i).map((v) => v.x);
}

export interface ForYouItem {
  key: string;
  kind: 'package' | 'place';
  title: string;
  subtitle: string;
  reason: string;
  photo?: string;
  priceTZS?: number;
  provider?: Provider;
  listing?: ListingPackage;
  place?: DestinationPlace;
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Up to 8 picks with a plain reason each. Already-requested providers are not pushed again. */
export function forYou(opts: {
  taste: Taste;
  providers: Provider[];
  listings: ListingPackage[];
  places: DestinationPlace[];
  categoryLabel: (id: string) => string;
  /** Activity photo used when a package has no photo of its own. */
  categoryPhoto?: (id: string) => string | undefined;
  bestThisMonth?: (d: DestinationPlace, month: number) => boolean;
}): ForYouItem[] {
  const { taste, providers, listings, places, categoryLabel } = opts;
  const topCats = topKeys(taste.cats, 2);
  const topPlaces = topKeys(taste.places, 2);
  const topMonth = Number(topKeys(taste.months, 1)[0] || 0);
  const out: ForYouItem[] = [];
  const seen = new Set<string>();
  const add = (i: ForYouItem) => {
    if (seen.has(i.key) || out.length >= 8) return;
    seen.add(i.key);
    out.push(i);
  };
  const byId = new Map(providers.map((p) => [p.id, p]));

  // Packages in the activities they keep coming back to (best-rated operators first).
  for (const c of topCats) {
    const pkgs = listings
      .filter((l) => l.active && l.category === c && byId.has(l.providerId))
      .sort((a, b) => (byId.get(b.providerId)!.rating || 0) - (byId.get(a.providerId)!.rating || 0))
      .slice(0, 3);
    for (const l of pkgs) {
      const p = byId.get(l.providerId)!;
      add({
        key: `pkg-${l.id}`,
        kind: 'package',
        title: l.title,
        subtitle: p.name,
        reason: `Because you like ${categoryLabel(c)}`,
        photo: l.media?.find((m) => m.kind === 'image')?.url || opts.categoryPhoto?.(c),
        priceTZS: l.priceTZS,
        provider: p,
        listing: l
      });
    }
  }

  // Places like the ones they opened, and places that are at their best in the month they plan.
  for (const id of topPlaces) {
    const opened = places.find((d) => d.id === id);
    if (!opened) continue;
    for (const d of places.filter((x) => x.id !== id && x.categoryId === opened.categoryId).slice(0, 2)) {
      add({ key: `place-${d.id}`, kind: 'place', title: d.name, subtitle: d.region, reason: `Like ${opened.name}`, photo: d.featuredImage, place: d });
    }
  }
  if (topMonth && opts.bestThisMonth) {
    for (const d of places.filter((x) => opts.bestThisMonth!(x, topMonth)).slice(0, 2)) {
      add({ key: `place-${d.id}`, kind: 'place', title: d.name, subtitle: d.region, reason: `Great in ${MONTHS_EN[topMonth - 1]}`, photo: d.featuredImage, place: d });
    }
  }
  return out;
}
