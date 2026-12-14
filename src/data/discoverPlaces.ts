/*
 * "Discover Tanzania" guide: every place in one list.
 *
 * Facts were checked on 2026-12-14 against Wikipedia, UNESCO, TANAPA/Tanzania Tourism pages and
 * BirdLife (sources in docs/DISCOVER.md). Where sources disagree we give the common figure or a
 * range and avoid superlatives we could not confirm. Prices are never given here: they change.
 *
 * Place descriptions are not yet in Swahili (they stay English in the Swahili app); the page's
 * own labels are translated. A native speaker should translate these before they are added to
 * src/i18n/swDictionary.ts.
 *
 * Photos: `photo` is a /photos/<slot> path (see scripts/import-discover-photos.mjs). Places that
 * have no free photo yet show a plain designed card instead of a photo of somewhere else.
 */
import type { CategoryId } from '../types';

export type RegionId = 'north' | 'coast' | 'south' | 'west';
export type ThemeId = 'parks' | 'islands' | 'mountains' | 'culture';

export interface DiscoverPlace {
  id: string;
  name: string;
  region: RegionId;
  theme: ThemeId;
  /** Official status, e.g. "National park". */
  status: string;
  unesco?: boolean;
  /** Where it is, in words. */
  area: string;
  blurb: string;
  highlights: string[];
  /** Best months (1-12) and the same in words. */
  bestMonths: number[];
  best: string;
  /** How people usually get there. */
  access: string;
  activities: CategoryId[];
  /** Words that, found in an operator's location or name, mean they likely go there. */
  keywords: string[];
  photo?: string;
  /** Opens the full place guide instead of the short sheet. */
  guideId?: string;
  /** Inside another place, a split, or a caution worth knowing. */
  note?: string;
}

const DRY = [6, 7, 8, 9, 10];
const DRY_PLUS = [1, 2, 6, 7, 8, 9, 10];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const COAST = [1, 2, 6, 7, 8, 9, 10, 12];

export const DISCOVER_PLACES: DiscoverPlace[] = [
  // ---------------------------------------------------------------- Northern circuit
  {
    id: 'serengeti', name: 'Serengeti National Park', region: 'north', theme: 'parks', status: 'National park', unesco: true,
    area: 'Mara and Simiyu regions', guideId: 'serengeti', photo: '/photos/serengeti-migration',
    blurb: 'Endless short-grass plains and the Great Migration: more than a million wildebeest moving in a year-long loop with zebra and gazelle, followed by lions, cheetahs and leopards.',
    highlights: ['Calving season in the south (about January to February)', 'River crossings in the north (about July to October)', 'Hot-air balloon flights at sunrise'],
    bestMonths: DRY_PLUS, best: 'June to October, and January to February', access: 'Drive from Arusha (a full day) or fly to an airstrip', activities: ['safari'], keywords: ['serengeti', 'seronera']
  },
  {
    id: 'ngorongoro', name: 'Ngorongoro Conservation Area', region: 'north', theme: 'parks', status: 'Conservation area', unesco: true,
    area: 'Arusha Region', guideId: 'ngorongoro', photo: '/photos/ngorongoro-crater',
    blurb: 'A huge collapsed volcano whose crater floor holds one of the densest wildlife populations in Africa, including black rhino. Maasai herders share the wider area with the wildlife.',
    highlights: ['Game drive on the crater floor', 'Black rhino, lions and flamingos', 'Views from the crater rim'],
    bestMonths: ALL, best: 'All year; June to October is driest', access: 'About 3 hours by road from Arusha', activities: ['safari', 'culture'], keywords: ['ngorongoro', 'karatu', 'crater'],
    note: 'Not a national park: a conservation area where people and wildlife live side by side.'
  },
  {
    id: 'kilimanjaro', name: 'Mount Kilimanjaro National Park', region: 'north', theme: 'mountains', status: 'National park', unesco: true,
    area: 'Kilimanjaro Region', guideId: 'kilimanjaro', photo: '/photos/kilimanjaro-summit',
    blurb: "Africa's highest mountain (5,895 m) and the tallest free-standing mountain on Earth. Climbers pass from rainforest to moorland, alpine desert and the glaciers of the summit.",
    highlights: ['Uhuru Peak, the roof of Africa', 'Routes from 5 to 9 days', 'Day hikes on the lower slopes'],
    bestMonths: [1, 2, 6, 7, 8, 9, 10], best: 'January to early March, June to October', access: 'Start from Moshi; Kilimanjaro International Airport is close', activities: ['mountain'], keywords: ['kilimanjaro', 'moshi', 'marangu', 'machame']
  },
  {
    id: 'tarangire', name: 'Tarangire National Park', region: 'north', theme: 'parks', status: 'National park',
    area: 'Manyara Region', photo: '/photos/d-tarangire-elephant',
    blurb: 'Famous for big elephant herds and giant baobab trees. In the dry season animals crowd along the Tarangire River, the only lasting water in the area.',
    highlights: ['Large elephant herds', 'Ancient baobab trees', 'Many birds, especially in the wet season'],
    bestMonths: DRY, best: 'June to October', access: 'About 2 hours by road from Arusha', activities: ['safari'], keywords: ['tarangire']
  },
  {
    id: 'lake-manyara', name: 'Lake Manyara National Park', region: 'north', theme: 'parks', status: 'National park',
    area: 'Manyara and Arusha regions', photo: '/photos/eyasi-rift',
    blurb: 'A compact park squeezed between the wall of the Great Rift Valley and a soda lake. Groundwater forest, hippo pools, and lions known for resting in trees.',
    highlights: ['Groundwater forest and baboon troops', 'Flamingos when the lake is right', 'Lions sometimes seen in trees'],
    bestMonths: DRY_PLUS, best: 'June to October for animals; wet months for birds', access: 'About 2 hours by road from Arusha', activities: ['safari'], keywords: ['manyara', 'mto wa mbu']
  },
  {
    id: 'arusha-np',
    photo: '/photos/d-arusha-np', name: 'Arusha National Park', region: 'north', theme: 'parks', status: 'National park',
    area: 'Arusha Region',
    blurb: 'Close to Arusha town: giraffes and buffalo under Mount Meru, black-and-white colobus monkeys in the forest, and canoeing on the Momella Lakes.',
    highlights: ['Walking safaris with an armed ranger', 'Canoeing on the Momella Lakes', 'Ngurdoto Crater viewpoints'],
    bestMonths: DRY_PLUS, best: 'June to October, and January to February', access: 'Under an hour from Arusha', activities: ['safari', 'mountain'], keywords: ['arusha national park', 'momella', 'ngurdoto']
  },
  {
    id: 'mount-meru',
    photo: '/photos/d-mount-meru', name: 'Mount Meru', region: 'north', theme: 'mountains', status: 'Mountain in Arusha National Park',
    area: 'Arusha Region',
    blurb: "Tanzania's second-highest mountain (4,562 m). A steep 3 to 4 day climb with wildlife on the lower slopes and a view of Kilimanjaro at sunrise; many climbers use it to acclimatise.",
    highlights: ['Socialist Peak at sunrise', 'Buffalo and giraffe on the lower trail', 'Good preparation for Kilimanjaro'],
    bestMonths: [1, 2, 6, 7, 8, 9, 10], best: 'June to October, and January to February', access: 'Starts at Momella Gate, Arusha National Park', activities: ['mountain'], keywords: ['meru'],
    note: 'Inside Arusha National Park.'
  },
  {
    id: 'lake-natron',
    photo: '/photos/d-lake-natron', name: 'Lake Natron', region: 'north', theme: 'parks', status: 'Soda lake (Ramsar wetland)',
    area: 'Arusha Region, near the Kenyan border',
    blurb: "A shallow, very salty lake on the Rift Valley floor and the main breeding ground of East Africa's lesser flamingos. Hot, remote and strikingly coloured.",
    highlights: ['Lesser flamingos', 'Walk to Ngare Sero waterfalls', 'Base for climbing Ol Doinyo Lengai'],
    bestMonths: [6, 7, 8, 9, 10, 11, 12], best: 'June to December', access: 'Rough road from Mto wa Mbu or Arusha, about 4 to 6 hours', activities: ['safari', 'culture'], keywords: ['natron', 'engaresero', 'ngare sero'],
    note: 'Not a national park.'
  },
  {
    id: 'ol-doinyo-lengai',
    photo: '/photos/d-ol-doinyo-lengai', name: 'Ol Doinyo Lengai', region: 'north', theme: 'mountains', status: 'Active volcano',
    area: 'Arusha Region, south of Lake Natron',
    blurb: 'The Maasai "Mountain of God", the only active volcano known to erupt natrocarbonatite lava, which cools from black to white. Climbed overnight to reach the crater at dawn.',
    highlights: ['Night climb to the crater rim', 'Unusual white lava fields', 'Views over Lake Natron'],
    bestMonths: DRY, best: 'June to October', access: 'From the Lake Natron area with a local guide', activities: ['mountain'], keywords: ['lengai', 'natron'],
    note: 'A hard climb on loose ash. Check current volcanic activity before going.'
  },
  {
    id: 'olduvai',
    photo: '/photos/d-olduvai', name: 'Olduvai Gorge', region: 'north', theme: 'culture', status: 'Archaeological site',
    area: 'Ngorongoro Conservation Area',
    blurb: 'The "Cradle of Mankind", where Mary and Louis Leakey found early human fossils, including Paranthropus boisei in 1959. A small museum stands above the gorge.',
    highlights: ['Olduvai Gorge Museum', 'View into the excavation sites', 'Easy stop between Ngorongoro and Serengeti'],
    bestMonths: ALL, best: 'All year', access: 'On the road from Ngorongoro to the Serengeti', activities: ['culture'], keywords: ['olduvai', 'oldupai'],
    note: 'Inside the Ngorongoro Conservation Area.'
  },
  {
    id: 'lake-eyasi', name: 'Lake Eyasi', region: 'north', theme: 'culture', status: 'Lake and cultural area',
    area: 'Arusha, Manyara and Simiyu regions', guideId: 'eyasi', photo: '/photos/eyasi-lake',
    blurb: 'A seasonal soda lake below the Rift escarpment, home to the Hadzabe, among the last hunter-gatherers in Africa, and Datoga blacksmiths.',
    highlights: ['Morning with Hadzabe hunters', 'Datoga metalwork', 'Onion farms and lake views'],
    bestMonths: ALL, best: 'All year; June to October is driest', access: 'About 1.5 hours from Karatu', activities: ['culture'], keywords: ['eyasi', 'hadzabe', 'hadza']
  },
  {
    id: 'maasai-villages', name: 'Maasai villages (bomas)', region: 'north', theme: 'culture', status: 'Cultural visit',
    area: 'Ngorongoro, Arusha and Monduli areas', photo: '/photos/culture-maasai',
    blurb: 'Visit a Maasai homestead to learn how herding families live: cattle, beadwork, dances and the enkang, the circle of houses inside a thorn fence.',
    highlights: ['Homestead visit with a family', 'Beadwork made in the village', 'Adumu, the jumping dance'],
    bestMonths: ALL, best: 'All year', access: 'Usually part of a safari day', activities: ['culture'], keywords: ['maasai', 'masai', 'boma', 'monduli'],
    note: 'Pick visits where the fee goes to the village, and ask before taking photos.'
  },
  {
    id: 'mkomazi',
    photo: '/photos/d-mkomazi', name: 'Mkomazi National Park', region: 'north', theme: 'parks', status: 'National park',
    area: 'Kilimanjaro and Tanga regions',
    blurb: 'Dry bush country on the Kenyan border with a fenced black rhino sanctuary and a breeding programme for African wild dogs, with Kilimanjaro on the horizon.',
    highlights: ['Mkomazi Rhino Sanctuary', 'African wild dog programme', 'Very few other visitors'],
    bestMonths: DRY_PLUS, best: 'June to October, and January to February', access: 'About 3 hours by road from Moshi', activities: ['safari'], keywords: ['mkomazi', 'same']
  },
  {
    id: 'grumeti-ikorongo',
    photo: '/photos/d-grumeti-ikorongo', name: 'Grumeti and Ikorongo Game Reserves', region: 'north', theme: 'parks', status: 'Game reserves',
    area: "Mara Region, along the Serengeti's Western Corridor",
    blurb: "Private concessions next to the Serengeti's Western Corridor. The migration often crosses the Grumeti River here in the early dry season.",
    highlights: ['Grumeti River crossings (about June to July)', 'Walking and night drives allowed', 'Small, private camps'],
    bestMonths: [5, 6, 7, 8, 9, 10], best: 'May to October', access: 'Fly to a Grumeti airstrip, or drive through the Serengeti', activities: ['safari'], keywords: ['grumeti', 'ikorongo', 'western corridor']
  },
  {
    id: 'maswa',
    photo: '/photos/d-maswa', name: 'Maswa Game Reserve', region: 'north', theme: 'parks', status: 'Game reserve',
    area: 'Simiyu Region, south-west of the Serengeti',
    blurb: 'Wild country on the Serengeti\'s south-west edge. Because it is a reserve, guided walks and night drives are possible, which the national park does not allow.',
    highlights: ['Guided walks and night drives', 'Migration herds nearby in the wet season', 'Remote and quiet'],
    bestMonths: [1, 2, 3, 6, 7, 8, 9, 10], best: 'June to October, and December to March', access: 'Through the southern Serengeti or by air', activities: ['safari'], keywords: ['maswa', 'mwiba']
  },
  {
    id: 'mount-hanang',
    photo: '/photos/d-mount-hanang', name: 'Mount Hanang', region: 'north', theme: 'mountains', status: 'Mountain and forest reserve',
    area: 'Manyara Region, near Katesh',
    blurb: "Tanzania's fourth-highest mountain (3,420 m), a long day hike from Katesh through the land of the Barabaig, a herding people known for their dress and beadwork.",
    highlights: ['Summit in one long day', 'Barabaig culture', 'Few other hikers'],
    bestMonths: DRY, best: 'June to October', access: 'From Katesh, about 4 hours by road from Arusha or Babati', activities: ['mountain', 'culture'], keywords: ['hanang', 'katesh', 'barabaig']
  },
  {
    id: 'materuni',
    photo: '/photos/d-materuni', name: 'Materuni Waterfalls and coffee farms', region: 'north', theme: 'mountains', status: 'Village and waterfall',
    area: 'Kilimanjaro Region, above Moshi',
    blurb: 'A Chagga village on the slopes of Kilimanjaro: walk through banana and coffee farms to a tall waterfall, then roast and grind coffee the traditional way.',
    highlights: ['Hike to the waterfall', 'Coffee from bean to cup', 'Chagga village life'],
    bestMonths: ALL, best: 'All year; trails are muddy in April and May', access: 'About 30 to 45 minutes from Moshi', activities: ['culture', 'food', 'mountain'], keywords: ['materuni', 'moshi']
  },
  {
    id: 'chemka',
    photo: '/photos/d-chemka', name: 'Kikuletwa (Chemka) Hot Springs', region: 'north', theme: 'mountains', status: 'Natural spring',
    area: 'Kilimanjaro Region, between Moshi and Arusha',
    blurb: 'A clear, warm, spring-fed pool shaded by fig trees in dry country. A popular swim and picnic stop.',
    highlights: ['Swimming in clear blue water', 'Rope swings and picnics', 'Easy half-day trip'],
    bestMonths: ALL, best: 'All year', access: 'About 1 hour from Moshi, the last part on dirt roads', activities: ['beach', 'culture'], keywords: ['chemka', 'kikuletwa', 'hot spring']
  },
  {
    id: 'heritage-centre',
    photo: '/photos/d-heritage-centre', name: 'Cultural Heritage Centre, Arusha', region: 'north', theme: 'culture', status: 'Gallery and shop',
    area: 'Arusha town',
    blurb: 'A large gallery of Tanzanian and African art, carvings and sculpture, with a tanzanite and gem showroom. Often a stop on the way into or out of a safari.',
    highlights: ['Contemporary Tanzanian painting', 'Makonde and other carvings', 'Tanzanite showroom'],
    bestMonths: ALL, best: 'All year', access: 'On the Dodoma road at the edge of Arusha', activities: ['art', 'culture'], keywords: ['heritage centre', 'arusha']
  },
  {
    id: 'kondoa',
    photo: '/photos/d-kondoa', name: 'Kondoa Rock-Art Sites', region: 'north', theme: 'culture', status: 'UNESCO World Heritage site', unesco: true,
    area: 'Dodoma Region, central Tanzania',
    blurb: 'Painted rock shelters on the slopes of the Rift Valley, made by hunter-gatherers and later farming peoples. Some shelters are still used by local communities today.',
    highlights: ['Kolo rock shelters', 'Paintings of people and animals', 'Remote central Tanzania'],
    bestMonths: DRY, best: 'June to October', access: 'Kolo village, between Arusha and Dodoma', activities: ['culture', 'art'], keywords: ['kondoa', 'kolo']
  },
  {
    id: 'usambara',
    photo: '/photos/d-usambara', name: 'Usambara Mountains', region: 'north', theme: 'mountains', status: 'Mountain range',
    area: 'Tanga Region (Lushoto and Amani)',
    blurb: 'Cool green mountains with farms, rainforest and villages connected by footpaths. Lushoto is the base for walks to the Irente Viewpoint; Amani Nature Reserve protects the rainforest.',
    highlights: ['Irente Viewpoint', 'Village-to-village hiking', 'Amani Nature Reserve'],
    bestMonths: [1, 2, 6, 7, 8, 9, 10, 12], best: 'June to October, and December to February', access: 'Lushoto is about 6 to 7 hours by road from Dar es Salaam or Arusha', activities: ['mountain', 'culture', 'cycling'], keywords: ['usambara', 'lushoto', 'amani', 'irente']
  },

  // ---------------------------------------------------------------- Zanzibar & the coast
  {
    id: 'stone-town', name: 'Stone Town, Zanzibar', region: 'coast', theme: 'culture', status: 'UNESCO World Heritage site', unesco: true,
    area: 'Zanzibar (Unguja)', guideId: 'zanzibar', photo: '/photos/zanzibar-stonetown',
    blurb: 'The old Swahili trading town: narrow lanes, carved wooden doors, the Old Fort and the House of Wonders. Evenings belong to the food stalls of Forodhani Gardens.',
    highlights: ['Walk the old lanes and carved doors', 'Forodhani night food market', 'Spice farm tour nearby'],
    bestMonths: COAST, best: 'June to October, and December to February', access: 'Abeid Amani Karume Airport, or ferry from Dar es Salaam', activities: ['culture', 'food', 'city'], keywords: ['stone town', 'zanzibar', 'unguja']
  },
  {
    id: 'nungwi-kendwa', name: 'Nungwi and Kendwa', region: 'coast', theme: 'islands', status: 'Beach villages',
    area: 'North Zanzibar', photo: '/photos/zanzibar-beach',
    blurb: "White-sand beaches at Zanzibar's northern tip where the tide goes out less than on the east coast, so you can swim most of the day. Dhow builders work on Nungwi's beach.",
    highlights: ['Swimming at most tides', 'Sunset dhow cruises', 'Boat trips to Mnemba'],
    bestMonths: COAST, best: 'June to October, and December to February', access: 'About 1 to 1.5 hours by road from Stone Town', activities: ['beach', 'marine'], keywords: ['nungwi', 'kendwa']
  },
  {
    id: 'paje-jambiani',
    photo: '/photos/d-paje-jambiani', name: 'Paje and Jambiani', region: 'coast', theme: 'islands', status: 'Beach villages',
    area: 'South-east Zanzibar',
    blurb: 'Relaxed villages on a wide turquoise lagoon. Steady winds make Paje one of the best kitesurfing spots in East Africa; at low tide women farm seaweed on the flats.',
    highlights: ['Kitesurfing lessons', 'Seaweed farms at low tide', 'Quiet village guesthouses'],
    bestMonths: [1, 2, 6, 7, 8, 9, 10, 12], best: 'June to October, and December to February (windiest)', access: 'About 1 hour by road from Stone Town', activities: ['beach', 'marine'], keywords: ['paje', 'jambiani', 'bwejuu']
  },
  {
    id: 'mnemba', name: 'Mnemba Island and Atoll', region: 'coast', theme: 'islands', status: 'Marine conservation area',
    area: 'Off north-east Zanzibar', photo: '/photos/mafia-sandbank',
    blurb: 'A small private island ringed by a protected coral atoll. Snorkelling and diving trips visit the reef, often with dolphins and turtles along the way.',
    highlights: ['Snorkelling the atoll reef', 'Diving for all levels', 'Dolphins and turtles'],
    bestMonths: COAST, best: 'June to October, and December to February', access: 'Boat from Matemwe, Nungwi or Kendwa', activities: ['marine', 'beach'], keywords: ['mnemba', 'matemwe'],
    note: 'The island itself is a private lodge; day trips use the water around it.'
  },
  {
    id: 'chumbe',
    photo: '/photos/d-chumbe', name: 'Chumbe Island Coral Park', region: 'coast', theme: 'islands', status: 'Private marine reserve',
    area: 'Off south-west Zanzibar',
    blurb: 'A small island run as a coral reef sanctuary and eco-lodge. The protected reef is rich in fish, and the forest is home to coconut crabs, the largest crabs that live on land.',
    highlights: ['Snorkelling a protected reef', 'Coconut crabs in the forest', 'Historic lighthouse'],
    bestMonths: COAST, best: 'June to October, and December to February', access: 'Boat from near Stone Town (book ahead)', activities: ['marine'], keywords: ['chumbe']
  },
  {
    id: 'prison-island',
    photo: '/photos/d-prison-island', name: 'Prison Island (Changuu)', region: 'coast', theme: 'islands', status: 'Island',
    area: 'Off Stone Town, Zanzibar',
    blurb: 'A short boat ride from Stone Town to an island built as a prison and later used as a quarantine station. Today it is home to Aldabra giant tortoises.',
    highlights: ['Aldabra giant tortoises', 'Old quarantine buildings', 'Snorkelling off the beach'],
    bestMonths: ALL, best: 'All year', access: 'About 20 to 30 minutes by boat from Stone Town', activities: ['beach', 'culture'], keywords: ['prison island', 'changuu']
  },
  {
    id: 'jozani',
    photo: '/photos/d-jozani', name: 'Jozani Chwaka Bay National Park', region: 'coast', theme: 'parks', status: "Zanzibar's national park",
    area: 'Central Zanzibar',
    blurb: "Zanzibar's only national park protects forest and mangroves and the Zanzibar red colobus, a monkey found nowhere else. A boardwalk crosses the mangroves.",
    highlights: ['Zanzibar red colobus monkeys', 'Mangrove boardwalk', 'Short forest walks'],
    bestMonths: ALL, best: 'All year', access: 'About 45 minutes by road from Stone Town', activities: ['safari', 'culture'], keywords: ['jozani'],
    note: 'Run by the Zanzibar government, not TANAPA.'
  },
  {
    id: 'mafia', name: 'Mafia Island Marine Park', region: 'coast', theme: 'islands', status: 'Marine park',
    area: 'Pwani Region, south of Dar es Salaam', guideId: 'mafia', photo: '/photos/mafia-whaleshark',
    blurb: 'A quiet island with healthy coral reefs. From about October to March whale sharks feed close to shore near Kilindoni, and turtles nest on the beaches.',
    highlights: ['Swimming with whale sharks (about October to March)', 'Diving Chole Bay', 'Chole Island ruins'],
    bestMonths: [1, 2, 3, 6, 7, 8, 9, 10, 11, 12], best: 'October to March for whale sharks; June to October for diving', access: 'Short flight from Dar es Salaam or Zanzibar', activities: ['marine', 'beach'], keywords: ['mafia', 'kilindoni', 'chole']
  },
  {
    id: 'pemba',
    photo: '/photos/d-pemba', name: 'Pemba Island', region: 'coast', theme: 'islands', status: 'Island',
    area: 'North of Zanzibar (Unguja)',
    blurb: 'The "Green Island": hilly, covered in clove plantations and much quieter than Zanzibar. Steep reef walls make it a favourite for experienced divers.',
    highlights: ['Wall diving for experienced divers', 'Clove plantations', 'Misali Island'],
    bestMonths: COAST, best: 'June to October, and December to February', access: 'Short flight from Zanzibar or Dar es Salaam, or ferry', activities: ['marine', 'beach', 'culture'], keywords: ['pemba', 'misali']
  },
  {
    id: 'bagamoyo',
    photo: '/photos/d-bagamoyo', name: 'Bagamoyo', region: 'coast', theme: 'culture', status: 'Historic town',
    area: 'Pwani Region, north of Dar es Salaam',
    blurb: 'Once the end of the caravan route from the interior and briefly the capital of German East Africa. Nearby Kaole has ruins of 13th-century mosques and tombs. A place to remember the slave trade.',
    highlights: ['Kaole ruins', 'Old town and German buildings', 'Caravan and slave trade history'],
    bestMonths: ALL, best: 'All year', access: 'About 1.5 to 2 hours by road from Dar es Salaam', activities: ['culture'], keywords: ['bagamoyo', 'kaole']
  },
  {
    id: 'kilwa',
    photo: '/photos/d-kilwa', name: 'Kilwa Kisiwani', region: 'coast', theme: 'culture', status: 'UNESCO World Heritage site', unesco: true,
    area: 'Lindi Region, southern coast',
    blurb: 'Island ruins of one of the great medieval Swahili trading cities: the Great Mosque, the palace of Husuni Kubwa and a Portuguese fort. Listed by UNESCO with nearby Songo Mnara.',
    highlights: ['Great Mosque of Kilwa', 'Husuni Kubwa palace', 'Boat to Songo Mnara'],
    bestMonths: DRY, best: 'June to October', access: 'Boat from Kilwa Masoko, about 5 hours by road south of Dar es Salaam', activities: ['culture'], keywords: ['kilwa', 'songo mnara']
  },
  {
    id: 'saadani',
    photo: '/photos/d-saadani', name: 'Saadani National Park', region: 'coast', theme: 'parks', status: 'National park',
    area: 'Pwani and Tanga regions',
    blurb: 'Where the bush meets the Indian Ocean: game drives, boat trips on the Wami River among hippos and crocodiles, and an empty beach. Animals are shyer than in the north.',
    highlights: ['Beach and bush in one place', 'Wami River boat trips', 'Green turtle nesting beach'],
    bestMonths: [1, 2, 6, 7, 8, 9, 10], best: 'June to October, and January to February', access: 'Short flight from Dar es Salaam or Zanzibar, or about 4 hours by road', activities: ['safari', 'beach'], keywords: ['saadani', 'wami']
  },
  {
    id: 'bongoyo-mbudya',
    photo: '/photos/d-bongoyo-mbudya', name: 'Bongoyo and Mbudya Islands', region: 'coast', theme: 'islands', status: 'Marine reserve',
    area: 'Off Dar es Salaam',
    blurb: "Small uninhabited islands in Dar es Salaam's marine reserves. A short boat ride from the city for a beach day, snorkelling and grilled fish.",
    highlights: ['Easy day trip from Dar es Salaam', 'Snorkelling', 'Fresh seafood on the beach'],
    bestMonths: ALL, best: 'All year; calmest from December to March', access: 'Boat from Msasani Slipway (Bongoyo) or Kunduchi (Mbudya)', activities: ['beach', 'marine'], keywords: ['bongoyo', 'mbudya', 'kunduchi', 'msasani']
  },
  {
    id: 'pangani',
    photo: '/photos/d-pangani', name: 'Pangani', region: 'coast', theme: 'culture', status: 'Historic town',
    area: 'Tanga Region',
    blurb: 'A quiet old Swahili town at the mouth of the Pangani River, with Arab-era and German buildings, empty beaches and river trips.',
    highlights: ['Pangani River cruise', 'Old town walk', 'Quiet beaches nearby'],
    bestMonths: ALL, best: 'All year', access: 'About 1 hour south of Tanga by road', activities: ['beach', 'culture'], keywords: ['pangani', 'ushongo']
  },
  {
    id: 'amboni',
    photo: '/photos/d-amboni', name: 'Amboni Caves', region: 'coast', theme: 'mountains', status: 'Limestone caves',
    area: 'Tanga Region',
    blurb: 'A large system of limestone caves near Tanga with stalactites and stalagmites. Some chambers are still used for traditional prayers and offerings.',
    highlights: ['Guided cave walk', 'Stalactites and stalagmites', 'Local stories and shrines'],
    bestMonths: ALL, best: 'All year', access: 'A short drive north of Tanga', activities: ['culture', 'mountain'], keywords: ['amboni', 'tanga']
  },
  {
    id: 'tongoni',
    photo: '/photos/d-tongoni', name: 'Tongoni Ruins', region: 'coast', theme: 'culture', status: 'Historic ruins',
    area: 'Tanga Region',
    blurb: 'The remains of a medieval Swahili mosque and dozens of tombs, some with pillars, on the coast south of Tanga.',
    highlights: ['Pillar tombs', 'Medieval mosque', 'Quiet coastal setting'],
    bestMonths: ALL, best: 'All year', access: 'About 20 km south of Tanga', activities: ['culture'], keywords: ['tongoni', 'tanga']
  },
  {
    id: 'dar-culture', name: 'Dar es Salaam museums and markets', region: 'coast', theme: 'culture', status: 'City',
    area: 'Dar es Salaam', photo: '/photos/city-dar',
    blurb: "Tanzania's biggest city: the National Museum, the Village Museum with traditional houses from across the country, the morning fish auction at Kivukoni and the crowds of Kariakoo market.",
    highlights: ['National Museum and House of Culture', 'Village Museum (Makumbusho)', 'Kivukoni fish market and Kariakoo'],
    bestMonths: ALL, best: 'All year', access: 'Julius Nyerere International Airport', activities: ['city', 'culture', 'food'], keywords: ['dar es salaam', 'kariakoo', 'makumbusho']
  },

  // ---------------------------------------------------------------- Southern circuit
  {
    id: 'nyerere',
    photo: '/photos/d-nyerere', name: 'Nyerere National Park', region: 'south', theme: 'parks', status: 'National park',
    area: 'Morogoro, Pwani, Lindi and Ruvuma regions',
    blurb: "Tanzania's largest national park (about 30,900 km²), split from the old Selous Game Reserve in 2019. Boat safaris on the Rufiji River and its lakes, plus wild dogs, lions and huge herds.",
    highlights: ['Boat safari on the Rufiji River', 'African wild dogs', 'Walking safaris'],
    bestMonths: DRY, best: 'June to October', access: 'Short flight from Dar es Salaam, or by road and train', activities: ['safari'], keywords: ['nyerere', 'selous', 'rufiji']
  },
  {
    id: 'selous',
    photo: '/photos/d-selous', name: 'Selous Game Reserve', region: 'south', theme: 'parks', status: 'Game reserve', unesco: true,
    area: 'Southern Tanzania',
    blurb: 'What remains of the Selous after Nyerere National Park was created: a vast wilderness, mostly hunting blocks, with few camps. UNESCO listed the Selous in 1982.',
    highlights: ['Huge, remote wilderness', 'Borders Nyerere National Park', 'Few visitors'],
    bestMonths: DRY, best: 'June to October', access: 'Mostly through Nyerere National Park camps or by charter flight', activities: ['safari'], keywords: ['selous'],
    note: 'Most photo safaris now happen in Nyerere National Park, next door.'
  },
  {
    id: 'ruaha',
    photo: '/photos/d-ruaha', name: 'Ruaha National Park', region: 'south', theme: 'parks', status: 'National park',
    area: 'Iringa Region',
    blurb: "Tanzania's second-largest national park: rugged baobab country along the Great Ruaha River with big lion prides, wild dogs and large elephant herds, and few vehicles.",
    highlights: ['Large lion prides', 'Great Ruaha River', 'Baobab landscapes'],
    bestMonths: DRY, best: 'June to October', access: 'Flight to the park, or about 2 to 3 hours by road from Iringa', activities: ['safari'], keywords: ['ruaha', 'iringa']
  },
  {
    id: 'rungwa-kizigo-muhesi', name: 'Rungwa, Kizigo and Muhesi Game Reserves', region: 'south', theme: 'parks', status: 'Game reserves',
    area: 'Singida and Mbeya regions, north of Ruaha',
    blurb: 'Three connected reserves that form a large wild buffer north and west of Ruaha. Mostly hunting areas with almost no facilities for photo safaris.',
    highlights: ['Part of the wider Ruaha ecosystem', 'Miombo woodland', 'Very remote'],
    bestMonths: DRY, best: 'June to October', access: 'By charter or long road trips with a specialist operator', activities: ['safari'], keywords: ['rungwa', 'kizigo', 'muhesi'],
    note: 'Few or no tourist camps: ask an operator before planning.'
  },
  {
    id: 'mikumi',
    photo: '/photos/d-mikumi', name: 'Mikumi National Park', region: 'south', theme: 'parks', status: 'National park',
    area: 'Morogoro Region',
    blurb: 'The easiest park to reach from Dar es Salaam. The open Mkata floodplain feels like a small Serengeti, with zebra, giraffe, buffalo, elephants and lions.',
    highlights: ['Mkata floodplain', 'Easy 2 to 3 day trip from Dar', 'Hippo pools'],
    bestMonths: DRY_PLUS, best: 'June to October', access: 'About 4 to 5 hours by road from Dar es Salaam', activities: ['safari'], keywords: ['mikumi', 'morogoro']
  },
  {
    id: 'udzungwa', name: 'Udzungwa Mountains National Park', region: 'south', theme: 'mountains', status: 'National park',
    area: 'Iringa and Morogoro regions',
    blurb: 'Rainforest mountains in the Eastern Arc, rich in species found nowhere else, such as the Iringa red colobus and the Sanje mangabey. Explored on foot.',
    highlights: ['Sanje Waterfall hike', 'Rare monkeys', 'Multi-day forest trails'],
    bestMonths: [6, 7, 8, 9, 10], best: 'June to October', access: 'Near Mang\'ula, about 1 hour from Mikumi', activities: ['mountain', 'safari'], keywords: ['udzungwa', 'sanje', 'mangula']
  },
  {
    id: 'kitulo',
    photo: '/photos/d-kitulo', name: 'Kitulo National Park', region: 'south', theme: 'mountains', status: 'National park',
    area: 'Njombe and Mbeya regions',
    blurb: 'A high grassy plateau called "Bustani ya Mungu", the Garden of God. In the rains it blooms with wildflowers, including dozens of kinds of ground orchids.',
    highlights: ['Wildflowers and orchids (about December to April)', 'Hiking on the plateau', 'Cool mountain air'],
    bestMonths: [12, 1, 2, 3, 4], best: 'December to April for flowers', access: 'About 2 to 3 hours by road from Mbeya', activities: ['mountain'], keywords: ['kitulo', 'mbeya', 'njombe']
  },
  {
    id: 'matema',
    photo: '/photos/d-matema', name: 'Lake Nyasa and Matema Beach', region: 'south', theme: 'islands', status: 'Lake beach',
    area: 'Mbeya Region, northern shore of Lake Nyasa',
    blurb: 'A freshwater beach under the Livingstone Mountains, which drop straight into Lake Nyasa (Lake Malawi). Local potters trade from canoes along the shore.',
    highlights: ['Swimming in a freshwater lake', 'Livingstone Mountains walks', 'Waterfalls nearby'],
    bestMonths: DRY, best: 'June to October', access: 'About 3 to 4 hours by road from Mbeya', activities: ['beach', 'mountain', 'culture'], keywords: ['matema', 'nyasa', 'kyela']
  },
  {
    id: 'mbozi',
    photo: '/photos/d-mbozi', name: 'Mbozi Meteorite', region: 'south', theme: 'culture', status: 'Natural monument',
    area: 'Songwe Region, near Mbeya',
    blurb: 'An iron meteorite of about 16 tonnes, one of the largest known on Earth, lying on a hillside where it fell long ago.',
    highlights: ['One of the largest meteorites on Earth', 'Easy stop from Mbeya', 'Highland views'],
    bestMonths: ALL, best: 'All year; roads are best June to October', access: 'About 1 to 2 hours by road from Mbeya', activities: ['culture'], keywords: ['mbozi', 'mbeya']
  },
  {
    id: 'isimila',
    photo: '/photos/d-isimila', name: 'Isimila Stone Age Site', region: 'south', theme: 'culture', status: 'Archaeological site',
    area: 'Iringa Region',
    blurb: 'A gully of tall sandstone pillars where stone hand-axes and cleavers lie where they were made, hundreds of thousands of years ago. A small museum explains the finds.',
    highlights: ['Sandstone pillars', 'Early Stone Age tools', 'Small site museum'],
    bestMonths: DRY, best: 'June to October', access: 'About 20 km from Iringa town', activities: ['culture'], keywords: ['isimila', 'iringa']
  },

  // ---------------------------------------------------------------- Western & Lake Zone
  {
    id: 'gombe',
    photo: '/photos/d-gombe', name: 'Gombe Stream National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Kigoma Region, Lake Tanganyika',
    blurb: "One of Tanzania's smallest national parks and the place where Jane Goodall began studying wild chimpanzees in 1960. Guided forest walks to see habituated chimp families.",
    highlights: ['Chimpanzee trekking', "Jane Goodall's research history", 'Lake Tanganyika shore'],
    bestMonths: [6, 7, 8, 9, 10], best: 'June to October', access: 'Boat from Kigoma, about 1 to 2 hours', activities: ['safari'], keywords: ['gombe', 'kigoma']
  },
  {
    id: 'mahale',
    photo: '/photos/d-mahale', name: 'Mahale Mountains National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Kigoma and Katavi regions, Lake Tanganyika',
    blurb: 'Forested mountains rising from the clear water and white beaches of Lake Tanganyika, home to a large population of wild chimpanzees. Reached only by plane or boat.',
    highlights: ['Chimpanzee trekking', 'Beaches on Lake Tanganyika', 'Very remote'],
    bestMonths: [6, 7, 8, 9, 10], best: 'June to October', access: 'Charter flight, then boat; or a long boat trip from Kigoma', activities: ['safari', 'beach'], keywords: ['mahale']
  },
  {
    id: 'katavi',
    photo: '/photos/d-katavi', name: 'Katavi National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Katavi Region',
    blurb: 'Remote, wild and rarely visited. In the dry season hippos crowd the shrinking pools, crocodiles shelter in mud caves and huge buffalo herds gather on the plains.',
    highlights: ['Hippos and crocodiles in the dry season', 'Large buffalo herds', 'Few other visitors'],
    bestMonths: [7, 8, 9, 10], best: 'July to October', access: 'Charter flight, or a long drive via Mpanda', activities: ['safari'], keywords: ['katavi', 'mpanda']
  },
  {
    id: 'rubondo', name: 'Rubondo Island National Park', region: 'west', theme: 'islands', status: 'National park',
    area: 'Geita Region, Lake Victoria',
    blurb: 'A forested island in Lake Victoria with sitatunga antelope, many water birds and sport fishing for Nile perch, explored on foot and by boat.',
    highlights: ['Sitatunga antelope', 'Birdwatching', 'Fishing for Nile perch'],
    bestMonths: [6, 7, 8, 12, 1, 2], best: 'June to August, and December to February', access: 'Charter flight, or road and boat from Mwanza', activities: ['safari', 'marine'], keywords: ['rubondo']
  },
  {
    id: 'saanane',
    photo: '/photos/d-saanane', name: 'Saanane Island National Park', region: 'west', theme: 'islands', status: 'National park',
    area: 'Mwanza, Lake Victoria',
    blurb: 'A tiny island park a few minutes by boat from Mwanza city, with granite boulders, rock hyraxes, impala, monitor lizards and many birds. Good for a half day.',
    highlights: ['Short boat ride from Mwanza', 'Walking among granite rocks', 'Lake Victoria sunsets'],
    bestMonths: ALL, best: 'All year', access: 'Boat from Mwanza city', activities: ['safari'], keywords: ['saanane', 'mwanza']
  },
  {
    id: 'burigi-chato', name: 'Burigi-Chato National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Kagera and Geita regions',
    blurb: 'One of the newer national parks (2019), with Lake Burigi and smaller lakes, rolling hills and returning wildlife, close to Lake Victoria.',
    highlights: ['Lake Burigi', 'Rolling hills', 'New and uncrowded'],
    bestMonths: DRY, best: 'June to October', access: 'By road from Chato, Biharamulo or Bukoba', activities: ['safari'], keywords: ['burigi', 'chato', 'biharamulo']
  },
  {
    id: 'ibanda-kyerwa', name: 'Ibanda-Kyerwa National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Kagera Region, near the Uganda and Rwanda borders',
    blurb: 'A small, new national park (2019) in the far north-west, with savanna, woodland and the Kagera River valley.',
    highlights: ['Far north-west corner of Tanzania', 'Kagera River valley', 'Almost no visitors'],
    bestMonths: DRY, best: 'June to October', access: 'By road from Bukoba or Karagwe', activities: ['safari'], keywords: ['ibanda', 'kyerwa']
  },
  {
    id: 'rumanyika-karagwe', name: 'Rumanyika-Karagwe National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Kagera Region',
    blurb: 'A new national park (2019) of hills and valleys with lakes and swamps in Karagwe, good for birds and quiet walks.',
    highlights: ['Hills, valleys and swamps', 'Birdlife', 'Remote'],
    bestMonths: DRY, best: 'June to October', access: 'By road from Karagwe or Bukoba', activities: ['safari'], keywords: ['rumanyika', 'karagwe']
  },
  {
    id: 'ugalla', name: 'Ugalla River National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Tabora Region',
    blurb: 'Miombo woodland and seasonal floodplains along the Ugalla River, made a national park in 2019. Known for sable and roan antelope.',
    highlights: ['Sable and roan antelope', 'Ugalla River floodplains', 'Remote miombo woodland'],
    bestMonths: DRY, best: 'June to October', access: 'Long road trip via Tabora, or charter', activities: ['safari'], keywords: ['ugalla', 'tabora']
  },
  {
    id: 'kigosi', name: 'Kigosi National Park', region: 'west', theme: 'parks', status: 'National park',
    area: 'Shinyanga and Tabora regions',
    blurb: 'Part of the Malagarasi-Muyovozi wetlands, made a national park in 2019. A place for wetland birds, including the rare shoebill, and the sitatunga antelope.',
    highlights: ['Shoebill (rare)', 'Sitatunga antelope', 'Huge wetlands'],
    bestMonths: DRY, best: 'June to October', access: 'Very remote: go with a specialist operator', activities: ['safari'], keywords: ['kigosi']
  },
  {
    id: 'moyowosi',
    photo: '/photos/d-moyowosi', name: 'Moyowosi Game Reserve', region: 'west', theme: 'parks', status: 'Game reserve',
    area: 'Kigoma Region',
    blurb: "Part of the Malagarasi-Muyovozi wetland, Tanzania's first Ramsar site: vast swamps and floodplains with shoebills, sitatunga and huge numbers of water birds.",
    highlights: ['Vast papyrus swamps', 'Shoebill and water birds', 'Wilderness'],
    bestMonths: DRY, best: 'June to October', access: 'By charter with a specialist operator', activities: ['safari'], keywords: ['moyowosi', 'malagarasi'],
    note: 'Few or no tourist camps: ask an operator before planning.'
  },
  {
    id: 'kalambo', name: 'Kalambo Falls', region: 'west', theme: 'mountains', status: 'Waterfall',
    area: 'Rukwa Region, on the Zambian border',
    blurb: 'One of the tallest single-drop waterfalls in Africa (about 220 m), near Lake Tanganyika. Archaeologists here found the oldest known wooden structure, about 476,000 years old.',
    highlights: ['A single drop of about 220 m', 'Important archaeological site', 'Gorge views'],
    bestMonths: [5, 6, 7, 8], best: 'May to August, when there is still water', access: 'From Sumbawanga or Kasanga; the last part is rough', activities: ['mountain', 'culture'], keywords: ['kalambo', 'sumbawanga']
  },
  {
    id: 'ujiji',
    photo: '/photos/d-ujiji', name: 'Ujiji and the Livingstone Memorial', region: 'west', theme: 'culture', status: 'Historic site',
    area: 'Kigoma Region, Lake Tanganyika',
    blurb: 'The old lakeside trading town where Henry Morton Stanley met David Livingstone in 1871 ("Dr. Livingstone, I presume?"). A memorial and small museum mark the place.',
    highlights: ['Livingstone Memorial and museum', 'Old trading town', 'Lake Tanganyika views'],
    bestMonths: ALL, best: 'All year', access: 'A short drive from Kigoma town', activities: ['culture'], keywords: ['ujiji', 'kigoma']
  }
];

export const discoverPlaceById = (id: string) => DISCOVER_PLACES.find((p) => p.id === id);
