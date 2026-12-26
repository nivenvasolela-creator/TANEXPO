export type CategoryId = 'safari' | 'beach' | 'mountain' | 'culture' | 'city' | 'marine' | 'cycling' | 'art' | 'food';
export type Language = 'en' | 'sw';

export type UserRole = 'guest' | 'tourist' | 'provider' | 'admin';
export type TouristType = 'domestic' | 'international';
export type VerificationStatus = 'application_submitted' | 'under_review' | 'tanexpo_verified' | 'incomplete' | 'licence_expired';

/** Which face of the sign-in sheet opens. 'auto' = sign in if this phone signed in before, else sign up. */
export type OnboardingStep = 'welcome' | 'auto' | 'signup' | 'signup_provider' | 'signin';

export interface TouristProfile {
  touristType: TouristType;
  homeCountry: string;
  preferredCurrency: 'TZS' | 'USD';
  preferredLanguage: Language;
  travelParty?: 'solo' | 'couple' | 'family' | 'group';
  interests: string[];
  budgetPreference?: 'budget' | 'midrange' | 'luxury';
  /** Filled by the "get to know you" steps after sign-up (all optional). */
  vibes?: string[];
  dreamPlaces?: string[];
  travelMonths?: number[];
  welcomeSteps?: string[];
  welcomeDoneAt?: string;
  welcomeSkippedAt?: string;
}

export interface ProviderProfile {
  businessName: string;
  legalName?: string;
  providerTypes: string[];
  primaryCategory: CategoryId;
  location: string;
  region: string;
  phone: string;
  email: string;
  talaLicense?: string;
  verificationStatus: VerificationStatus;
  setupCompleteness: number; // percentage (0 - 100)
  about: string;
  fleetInfo?: string;
  languages: string[];
  providerId: number; // links to catalog provider
  showContactAfterBooking?: boolean;
  whatsappOptIn?: boolean;
  whatsappPaused?: boolean;
  whatsappVerifiedAt?: string;
}

export interface User {
  id: string;
  role: UserRole;
  name: string;
  email: string;
  phone?: string;
  createdAt: string;
  touristProfile?: TouristProfile;
  providerProfile?: ProviderProfile;
}

export interface GuestPendingAction {
  type: 'request_quote' | 'view_requests' | 'write_review' | 'compare' | 'save_provider';
  data?: any;
}

export interface Category {
  id: CategoryId;
  label: string;
  labelSw?: string;
  emoji: string;
  /** Hosted photo for the category card, e.g. /photos/zanzibar-beach */
  photo?: string;
  sub: string;
  description: string;
  popularDestinations: string[];
}

export interface DestinationPlace {
  id: string;
  name: string;
  region: string;
  categoryId: CategoryId;
  tagline: string;
  description: string;
  bestTimeToVisit: string;
  typicalCostRangeTZS: string;
  highlights: string[];
  travelTips: string[];
  heroGradient: string;
  popularPackageHint: string;
  featuredImage?: string;
  images?: { url: string; caption: string; tag?: string }[];
  parkFees?: {
    authority: string;
    conservationFeePerDay: string;
    concessionOrCampFee?: string;
    vehicleOrDescentPermit?: string;
    vatApplicable: string;
    currencyNote: string;
    lastVerified?: string;
  };
  logisticsInfo?: {
    accessRoute: string;
    nearestAirport: string;
    driveTimeFromHub: string;
    requiredVehicles: string;
    healthAndSafety: string[];
    mandatoryRegulations: string[];
    recommendedGear: string[];
  };
}

export interface Provider {
  id: number;
  category: CategoryId;
  name: string;
  tagline: string;
  location: string;
  region: string;
  rating: number;
  reviewsCount: number;
  tripsCompleted: number;
  /** Set by an admin: the operator is taken off the public site (nothing is deleted). */
  hidden?: boolean;
  /** Business photos and videos (vehicles, camps, team); the first photo is the cover. */
  media?: ListingMedia[];
  verified: boolean;
  talaLicense: string;
  languages: string[];
  about: string;
  phone: string;
  email: string;
  establishedYear: number;
  fleetInfo?: string;
  badges: string[];
  officeAddress: string;
  showContactAfterBooking?: boolean;
  whatsappOptIn?: boolean;
  whatsappPaused?: boolean;
}

export interface ListingPackage {
  id: number;
  providerId: number;
  title: string;
  priceTZS: number;
  duration: string;
  unit: string;
  description: string;
  inclusions: string[];
  exclusions?: string[];
  category: CategoryId;
  active: boolean;
  maxGroupSize?: number;
  /** Operator-uploaded photos and videos; the first photo is the cover. */
  media?: ListingMedia[];
}

export interface ListingMedia {
  id: string;
  kind: 'image' | 'video';
  url: string;
  mime: string;
  bytes: number;
  createdAt: string;
}

export type LeadStatus = 'New' | 'Contacted' | 'Negotiating' | 'Booked' | 'Lost';

export interface QuoteExtraItem {
  id: string;
  title: string;
  amount: number;
}

export interface Quote {
  basePrice: number;
  extras: QuoteExtraItem[];
  discount: number;
  total: number;
  validUntil: string;
  note?: string;
  sentAt: string;
}

export interface LeadMessage {
  id: string;
  sender: 'tourist' | 'provider';
  text: string;
  timestamp: string;
  channel?: 'web' | 'whatsapp';
  /** Written on this phone and not yet received by the server (offline outbox). */
  pendingSync?: boolean;
}

export interface Lead {
  id: number;
  providerId: number;
  providerName: string;
  listingId: number;
  listingTitle: string;
  touristName: string;
  touristContact: string;
  date: string;
  groupSize: number;
  budgetTZS?: string;
  /** Where the operator should collect the travelers (airport, hotel, address). */
  pickupLocation?: string;
  message?: string;
  status: LeadStatus;
  quote?: Quote | null;
  /** Follow-up reminders sent for the current quote (server-written). */
  followUp?: { quoteSentAt: string; lastStep?: number; lastSentAt?: string; stopped?: boolean } | null;
  lastTouristMessageAt?: string;
  createdAt: string;
  lastUpdated?: string;
  messages?: LeadMessage[];
  /** 'whatsapp_forward': the operator forwarded a customer's WhatsApp message to TANEXPO. */
  sourceChannel?: 'whatsapp_forward';
  /** Made on this phone without a connection; sent from the outbox when it is back. */
  pendingSync?: boolean;
}

export interface Booking {
  id: number;
  leadId?: number;
  providerId: number;
  providerName: string;
  touristName: string;
  touristContact: string;
  listingTitle: string;
  date: string;
  amountTZS: number;
  commissionTZS: number;
  netPayoutTZS: number;
  status: 'Upcoming' | 'Completed' | 'Cancelled';
  referenceCode: string;
  createdAt: string;
  assignedDriver?: string;
  vehicleReg?: string;
  specialRequests?: string;
  paymentMethod?: string;
  hasReview?: boolean;
  /** Set when online payments are on: 'awaiting_payment' until the payment company confirms. */
  paymentStatus?: 'awaiting_payment' | 'deposit_paid' | 'paid' | 'refunded' | 'partially_refunded';
  /** Money received so far (a deposit, then the balance) and TANEXPO's fee within it. */
  paidTZS?: number;
  paidFeeTZS?: number;
  /** Commission rate this booking was made with (e.g. 0.08). */
  commissionRate?: number;
  cancelledBy?: 'traveler' | 'operator' | 'admin';
  cancelledAt?: string;
  refundTZS?: number;
  refundRule?: string;
  refundStatus?: 'pending' | 'refunded';
}

export interface Review {
  id: number;
  providerId: number;
  touristName: string;
  rating: number;
  comment: string;
  date: string;
  tripPackage: string;
  providerResponse?: string;
  bookingRef?: string;
}

export interface Transaction {
  id: string;
  bookingId: number;
  providerId: number;
  touristName: string;
  grossTZS: number;
  platformFeeTZS: number;
  netTZS: number;
  paymentRail: 'M-Pesa' | 'Tigo Pesa' | 'Mixx by Yas' | 'Airtel Money' | 'HaloPesa' | 'CRDB Bank' | 'NMB Bank';
  status: 'Paid' | 'Processing';
  payoutRef: string;
  date: string;
}
