/*
 * "Discover Tanzania" guide: regions, themes, month notes and travel tips (page text, translated
 * to Swahili like the rest of the app). The places themselves are in discoverPlaces.ts.
 */
import type { RegionId, ThemeId } from './discoverPlaces';

export interface DiscoverRegion {
  id: RegionId;
  name: string;
  tagline: string;
  blurb: string;
  photo: string;
}

export const DISCOVER_REGIONS: DiscoverRegion[] = [
  {
    id: 'north', name: 'Northern circuit', tagline: 'The classic safari',
    blurb: 'The Serengeti, Ngorongoro, Kilimanjaro and the Rift Valley lakes, within a few hours of Arusha.',
    photo: '/photos/serengeti-plains'
  },
  {
    id: 'coast', name: 'Zanzibar and the coast', tagline: 'Beaches and Swahili history',
    blurb: 'White-sand islands, coral reefs and old trading towns along the Indian Ocean.',
    photo: '/photos/zanzibar-dhow'
  },
  {
    id: 'south', name: 'Southern circuit', tagline: 'Wild and uncrowded',
    blurb: 'Big parks with few vehicles, boat safaris, and the cool Southern Highlands.',
    photo: '/photos/d-ruaha'
  },
  {
    id: 'west', name: 'Western and Lake Zone', tagline: 'Chimpanzees and great lakes',
    blurb: 'Remote parks on Lake Tanganyika and Lake Victoria, for travellers who want true wilderness.',
    photo: '/photos/d-mahale'
  }
];

export interface DiscoverTheme {
  id: ThemeId;
  title: string;
  subtitle: string;
}

export const DISCOVER_THEMES: DiscoverTheme[] = [
  { id: 'parks', title: 'National parks and wildlife', subtitle: 'Parks, reserves and conservation areas' },
  { id: 'islands', title: 'Islands and beaches', subtitle: 'Ocean islands, reefs and lake shores' },
  { id: 'mountains', title: 'Mountains and natural wonders', subtitle: 'Peaks, highlands, waterfalls and springs' },
  { id: 'culture', title: 'Culture, history and heritage', subtitle: 'Ruins, rock art, museums and living cultures' }
];

/** What the weather and wildlife do, month by month (broad, country-wide). */
export const MONTH_NOTES: string[] = [
  'Short dry spell. Calving season starts in the southern Serengeti.',
  'Calving season. Hot and humid on the coast.',
  'Long rains begin. Quieter parks, greener land.',
  'Heaviest rains. Some camps in the south and west close.',
  'Rains ease. Lush and quiet.',
  'Dry season starts. The migration nears the Grumeti River.',
  'Peak dry season. Mara River crossings can begin.',
  'Peak season for safaris and Kilimanjaro.',
  'Dry and clear. Great for Ruaha, Nyerere and Katavi.',
  'Hot and dry. Whale sharks arrive at Mafia.',
  'Short rains. Kitulo starts to flower.',
  'Short rains. The migration moves south.'
];

export interface TravelTip {
  title: string;
  body: string;
}

export const TRAVEL_TIPS: TravelTip[] = [
  {
    title: 'Visa',
    body: 'Most visitors need a visa. Apply online on the official Tanzania Immigration e-visa site (visa.immigration.go.tz) well before you travel.'
  },
  {
    title: 'Health',
    body: 'Malaria is present in most of the country below the highlands: ask a travel doctor about prevention. A yellow fever certificate is required if you arrive from a country with yellow fever risk.'
  },
  {
    title: 'Money',
    body: 'The currency is the Tanzanian shilling (TZS). Park fees are usually paid electronically, so carry a card or let your operator pay. Mobile money is everywhere.'
  },
  {
    title: 'Getting around',
    body: 'Distances are long. Fly between regions when you can: Kilimanjaro (JRO) for the north, Dar es Salaam (DAR) for the south and coast, Zanzibar (ZNZ) for the islands.'
  },
  {
    title: 'Seasons',
    body: 'June to October is dry and best for most safaris. The long rains fall from about March to May and the short rains in November and December.'
  },
  {
    title: 'Respect',
    body: 'Ask before photographing people. Dress modestly in Stone Town and villages. Plastic carrier bags are banned in Tanzania, so leave them at home.'
  }
];

export const regionById = (id: RegionId) => DISCOVER_REGIONS.find((r) => r.id === id)!;
