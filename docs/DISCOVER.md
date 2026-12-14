# Discover Tanzania guide

The in-app travel guide (Explore tab > "Discover Tanzania", or the link `/discover`).

- Content: `src/data/discoverPlaces.ts`: places, regions, themes, month notes and travel tips.
- Page: `src/components/tourist/discover/DiscoverTanzania.tsx`. Place sheet:
  `DiscoverPlaceSheet.tsx`. Shared bits (photo or plain card, month bar): `discoverUi.tsx`.
- Opened with `openDiscover(placeId?)` from `src/hooks/uiStores.ts`. Shared links
  `/discover` and `/discover/<place id>` open it, and the server gives crawlers and link
  previews a readable copy (`server/seo.ts`; both are in `/sitemap.xml`).
- Photos: `node scripts/import-discover-photos.mjs [d-<id> ...]` fetches freely licensed photos
  from Wikimedia Commons (which also holds many Flickr photos shared under Creative Commons)
  into `public/photos/d-<id>-640.webp` / `-1280.webp` and adds the author and licence to
  `public/photos/credits.json` (shown under "Photo credits"). A place with no suitable free
  photo shows a plain card in its region's colour, never a photo of another place.
  Google Images results are mostly copyrighted, so they are not used. Unsplash, Pexels and
  Flickr can't be reached from the build environment; Commons already holds many Flickr CC photos.

## Operators on a place

A place lists only real operators: their activity is one of the place's activities AND their
name, location or region mentions one of the place's `keywords`. Otherwise the sheet says no
operator lists the place yet, and "Find operators" opens Home filtered to the activity.

## Fact check (2026-12-14)

The list Niven supplied was checked. Changes from it:

| Claim in the list | What the guide says | Source |
| --- | --- | --- |
| 22 TANAPA parks, 8 "remaining" ones | Saanane Island National Park (Mwanza) was missing and is added. The guide gives no total, because sources disagree (22 to 24). | Wikipedia "List of protected areas of Tanzania"; The Citizen |
| Kigosi listed as a national park and as a game reserve | Kigosi became a national park in 2019. Moyowosi Game Reserve is listed on its own. | Wikipedia (Kigosi, Ugalla, Burigi-Chato gazetted 2019) |
| Ngorongoro, Mafia, Lake Natron, Jozani grouped with national parks | Each has its real status: conservation area, marine park, soda lake (Ramsar wetland), Zanzibar government park. | Wikipedia; UNESCO |
| Nyerere "Africa's largest standalone national park" | "Tanzania's largest national park (about 30,900 km²)". The Africa-wide claim is promotional. | Wikipedia (30,893 km²); Nation Africa |
| Kalambo Falls 235 m | "about 220 m", one of the tallest single-drop falls in Africa. Sources range 221 to 235 m. | Wikipedia; Lonely Planet (221 m) |
| Mount Meru 4,562 m | Kept (most cited; some sources say 4,566 m). | Wikipedia |
| Mount Hanang fourth-highest | Kept, with 3,420 m. | Wikipedia; The Citizen |
| Tarangire tree-climbing pythons | Removed (not well supported). | |
| Isimila tools "over 60,000 years" | "Hundreds of thousands of years old" (Acheulean; dates of about 260,000 to 500,000 years are published). | Wikipedia; J. African Earth Sciences 2024 |
| Mbozi meteorite 16 t, "one of the world's largest" | Kept as "about 16 tonnes, one of the largest known". Hoba (Namibia) is the largest. | Wikipedia |
| Saadani "only wildlife sanctuary in East Africa bordering the Indian Ocean" | "Where the bush meets the Indian Ocean", plus a note that animals are shyer than in the north. | Wikipedia; SafariBookings reviews |
| Maswa night drives | Kept: guided walks and night drives are allowed in the reserve. | Operator sources only (no official page found) |
| Latham Island "south of Zanzibar" | Left out: it lies about 43 km east of Dar es Salaam and is a protected seabird colony with no regular visits. | BirdLife IBA TZ027; Wikipedia |
| Mafia whale sharks October to March | Kept ("about October to March"). | WWF; mafiaisland.com |
| Kitulo flowers | "About December to April" (sources give November to April). | Tanzania Tourism; Lonely Planet |
| Kalambo archaeology | Added: the oldest known wooden structure, about 476,000 years old (Nature, 2023). | Nature 2023 (Barham et al.) |

Not verified with an official source: park opening details, current access times by road,
and anything that changes with the season. The page says so ("confirm with your operator").
Prices and fees are deliberately not shown.

## Still to do

- Swahili: the page's labels are translated; place descriptions stay English until a native
  speaker translates them (then add them to `src/i18n/swDictionary.ts`).
- Better photos for the plain cards. 52 of 61 places have a real photo (checked by eye; off-subject
  picks such as a snake, a sculpture, a satellite map and signboards were removed). Plain cards
  today: Rungwa-Kizigo-Muhesi, Udzungwa, Rubondo, Burigi-Chato, Ibanda-Kyerwa, Rumanyika-Karagwe,
  Ugalla, Kigosi, Kalambo Falls. Operators' own photos (with permission) could fill these later.
- The importer picks automatically: after any re-import, look at every new photo before shipping.
