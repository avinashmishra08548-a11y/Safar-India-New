import { CabCategoryId, TollPlazaBreakdownItem, TripType } from '../types';
import { CABS_FLEET } from '../data/cabsFleet';
import { getAdminPricingConfigSync } from './googleMapsService';
import {
  calculateIntelligentFare,
  applyCompetitorAdvantageAndProfitProtection,
  sanitizePublicFareBreakdown
} from '../../lib/pricing/index.js';
import {
  calculateRouteTollsSync,
  getVehicleTollFromEstimate,
  type TollGuruEstimateResult,
  type TollVehicleCategory,
  type TollVerificationStatus,
} from './tollGuruService';

export interface StatePermitBreakdownItem {
  state: string;
  role: 'transit' | 'destination';
  label: string;
  taxAmount: number;
}

export interface CompetitorRateBenchmark {
  cabBazarFare: number;
  gozoCabsFare: number;
  savaariFare: number;
  makemytripFare?: number;
  marketAverageFare: number;
  safarSavingsVsMarket: number;
  bestPriceBadgeText: string;
}

export interface FareCalculationResult {
  distanceKm: number;
  extraKm: number;
  sliderExtraFare: number;
  billedDistanceKm: number;
  baseFare: number;
  driverAllowance: number;
  nightCharges: number;
  highwayToll: number;
  estimatedTollInr?: number;
  estimatedCashTollInr?: number;
  tollSource?: 'safarindiacabs_db' | 'tollguru' | 'google_routes' | 'local_default' | 'local_package' | 'unverified' | 'unavailable' | 'fallback';
  tollVerificationStatus?: TollVerificationStatus;
  tollPlazaBreakdown?: TollPlazaBreakdownItem[];
  unverifiedTollPlazaCount?: number;
  tollUnverifiedReason?: string | null;
  tollVehicleCategory?: TollVehicleCategory;
  tollDuplicatesRemoved?: number;
  tollReturnDiscountApplied?: boolean;
  statePermitTax: number;
  stateRoutePath: string[];
  statePermitBreakdown: StatePermitBreakdownItem[];
  estimatedTollsAndTaxes: number;
  tollsAndTaxes: number;
  hillStationCharge: number;
  isHillRoute: boolean;
  pickupIsHill: boolean;
  dropIsHill: boolean;
  hillTier: 'none' | 'foothill_gateway' | 'one_end_hill' | 'both_hills';
  hillRateMultiplier: number;
  hillTierLabel: string;
  isInterState: boolean;
  originState: string;
  destState: string;
  expresswayName: string;
  tollPlazaCount: number;
  tollPlazas: string[];
  extraKmRate: number;
  extraHourRate: number;
  addonsTotal: number;
  gstAmount: number;
  totalFare: number;
  originalMarketFare: number;
  savingsAmount: number;
  savingsPercent: number;
  advanceFare: number;
  balanceDue: number;
  daysCount: number;
  days: number;
  ratePerKm: number;
  leadTimeTier: 'same_day' | 'tomorrow' | 'advance' | string;
  leadTimeMultiplier: number;
  leadTimeLabel: string;
  estimatedDropTime: string;
  isLateNightDrop: boolean;
  isEarlyOrNightPickup: boolean;
  isOuterRoute: boolean;
  pickupIsOuter: boolean;
  dropIsOuter: boolean;
  routeTierMultiplier: number;
  routeTierLabel: string;
  // Compatibility fields for UI views (CabSelector, badges, etc.)
  isHillAreaRoute: boolean;
  effectiveRatePerKm: number;
  isDropHillArea: boolean;
  isPickupHillArea: boolean;
  extraKmRateUsed: number;
  extraKmCharge: number;
  originalFare: number;
  discountAmount: number;
  advanceAmount: number;
  promoDiscount: number;
  promoCodeApplied: string;
  totalFareBeforePromo: number;
  terrainBadge: string;
  routeDemandBadge: string;
  bookingLeadBadge: string;
  competitorRates: CompetitorRateBenchmark;
  // Bihar & Jharkhand Regional Pricing Engine metadata
  isRegionalPricingActive?: boolean;
  isRegionalFixedRoute?: boolean;
  regionalEngineName?: string;
  regionalCorridorName?: string;
  regionalTollPolicyNote?: string;
  regionalCompetitorLabel?: string;
  stateTaxDays?: number;
  delhiMcdToll?: number;
  himachalEntryFee?: number;
  // Intelligent Engine v2 Public Fields (NEVER contains internalCostAndProfit)
  waitingCharge?: number;
  billableWaitMinutes?: number;
  extraStopsCharge?: number;
  validStopsCount?: number;
  positioningDistanceKm?: number;
  positioningCharge?: number;
  emptyReturnDeadheadKm?: number;
  emptyReturnCost?: number;
  isDifficultMountainRoute?: boolean;
  locationCategories?: any;
  dynamicDemand?: any;
  seasonalEvent?: any;
  competitorBenchmark?: any;
  profitFloorProtected?: boolean;
  requiresManualQuote?: boolean;
  routeVerified?: boolean;
  errorCode?: string;
  errorMessage?: string;
  pricingVersion?: number;
  pricingVersionLabel?: string;
  cancellationPolicy?: string;
  tollsExtraActuals?: boolean;
  tollPolicyText?: string;
}

export type FareBreakdown = FareCalculationResult;

export const PROMO_CODE = 'FIRST600';
export const PROMO_DISCOUNT_AMOUNT = 600;
export const PROMO_SUCCESS_MESSAGE = 'FIRST600 applied! ₹600 discount unlocked';

export function isDrVijayKumarMatch(text?: string | null): boolean {
  if (!text) return false;
  const normalized = String(text)
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
  return normalized.includes('dr vijay kumar') || normalized.includes('vijay kumar');
}

export function isValidFirst600Promo(
  codeInput?: string | null,
  customerNameOrWelcome?: string | null
): boolean {
  if (codeInput) {
    const cleanCode = String(codeInput).trim().toUpperCase().replace(/\s+/g, '');
    if (cleanCode === PROMO_CODE) return true;
    if (isDrVijayKumarMatch(codeInput)) return true;
  }
  if (customerNameOrWelcome && isDrVijayKumarMatch(customerNameOrWelcome)) {
    return true;
  }
  return false;
}

/** @deprecated Use isValidFirst600Promo — FIRST300 has been replaced by FIRST600 */
export const isValidFirst300Promo = isValidFirst600Promo;

// Daily High-Frequency Plains/Metro Hub Cities
export const DAILY_ROUTE_HUB_KEYWORDS: string[] = [
  'delhi', 'newdelhi', 'noida', 'greaternoida', 'gurgaon', 'gurugram', 'ghaziabad', 'faridabad',
  'agra', 'mathura', 'vrindavan', 'jaipur', 'chandigarh', 'mohali', 'zirakpur', 'panchkula',
  'ambala', 'panipat', 'karnal', 'sonipat', 'kurukshetra', 'haridwar', 'dehradun',
  'lucknow', 'kanpur', 'ayodhya', 'varanasi', 'prayagraj', 'allahabad', 'amritsar', 'ludhiana',
  'jalandhar', 'patiala', 'pathankot', 'mumbai', 'navimumbai', 'thane', 'pune', 'shirdi', 'nashik',
  'ahmedabad', 'surat', 'vadodara', 'gandhinagar', 'udaipur', 'bangalore', 'bengaluru', 'mysore',
  'mysuru', 'chennai', 'pondicherry', 'puducherry', 'hyderabad', 'secunderabad', 'tirupati',
  'kolkata', 'howrah', 'indore', 'bhopal', 'ujjain', 'patna', 'nagpur', 'coimbatore', 'kochi'
];

// High-Altitude / Deep Mountain Destinations (Including spelling variants like dharmshala/dharmshaala/dharamsala)
export const DEEP_MOUNTAIN_HILL_KEYWORDS: string[] = [
  'manali', 'kullu', 'kasol', 'manikaran', 'tosh', 'malana', 'rohtang', 'sissu', 'keylong', 'jispa',
  'spiti', 'kaza', 'kinnaur', 'kalpa', 'sangla', 'chitkul', 'reckongpeo', 'narkanda', 'kufri',
  'dharamshala', 'dharmshala', 'dharmshaala', 'dharamsala', 'mcleodganj', 'palampur', 'bir', 'barot',
  'jibhi', 'tirthan', 'shoja', 'dalhousie', 'khajjiar', 'chamba', 'rudraprayag', 'karnaprayag',
  'nandaprayag', 'vishnuprayag', 'devprayag', 'sonprayag', 'gaurikund', 'kedarnath', 'badrinath',
  'guptkashi', 'ukhimath', 'chopta', 'joshimath', 'auli', 'chamoli', 'gopeshwar', 'uttarkashi',
  'gangotri', 'yamunotri', 'barkot', 'harsil', 'tehri', 'newtehri', 'pauri', 'srinagargarhwal',
  'almora', 'ranikhet', 'kausani', 'binsar', 'bageshwar', 'pithoragarh', 'champawat', 'lohaghat',
  'munsiyari', 'chaukori', 'dharchula', 'jageshwar', 'mukteshwar', 'chakrata', 'dhanaulti', 'kanatal',
  'srinagar', 'gulmarg', 'pahalgam', 'sonamarg', 'patnitop', 'bhaderwah', 'kishtwar', 'banihal',
  'leh', 'ladakh', 'kargil', 'nubra', 'pangong', 'drass', 'darjeeling', 'gangtok', 'sikkim',
  'pelling', 'lachung', 'lachen', 'nathula', 'tawang', 'bomdila', 'ziro', 'dirang', 'kohima', 'aizawl'
];

// Foothill Gateway / Mountain Approach Towns
export const FOOTHILL_GATEWAY_KEYWORDS: string[] = [
  'dehradun', 'haridwar', 'haldwani', 'kathgodam', 'ramnagar', 'corbett', 'jimcorbett',
  'kotdwar', 'tanakpur', 'kalka', 'parwanoo', 'pathankot', 'kiratpur', 'ropar', 'siliguri', 'jammu'
];

// Comprehensive Indian Hill Station & Mountain District Keywords
export const HILL_STATION_KEYWORDS: string[] = [
  // Uttarakhand (Garhwal & Kumaon Hills)
  'rudraprayag', 'nainital', 'mussoorie', 'rishikesh', 'almora', 'ranikhet', 'badrinath',
  'kedarnath', 'sonprayag', 'gaurikund', 'guptkashi', 'joshimath', 'auli', 'chamoli',
  'gopeshwar', 'karnaprayag', 'nandaprayag', 'vishnuprayag', 'devprayag', 'srinagargarhwal',
  'tehri', 'newtehri', 'uttarkashi', 'pauri', 'lansdowne', 'kotdwar', 'chopta', 'ukhimath',
  'barkot', 'harsil', 'gangotri', 'yamunotri', 'chakrata', 'dhanaulti', 'kanatal', 'chamba',
  'bhimtal', 'sattal', 'naukuchiatal', 'mukteshwar', 'ramgarh', 'bhowali', 'kausani', 'binsar',
  'bageshwar', 'pithoragarh', 'champawat', 'lohaghat', 'munsiyari', 'chaukori', 'dharchula',
  'jageshwar', 'pangot', 'jeolikote', 'garhwal', 'kumaon',
  // Himachal Pradesh
  'shimla', 'manali', 'kullu', 'kasol', 'manikaran', 'tosh', 'malana', 'dharamshala',
  'dharmshala', 'dharmshaala', 'dharamsala', 'mcleodganj', 'dalhousie', 'khajjiar', 'kasauli',
  'solan', 'chail', 'kufri', 'narkanda', 'mashobra', 'mandi', 'palampur', 'bir', 'barot',
  'jibhi', 'tirthan', 'shoja', 'spiti', 'kaza', 'kinnaur', 'kalpa', 'sangla', 'chitkul',
  'reckongpeo', 'keylong', 'jispa', 'sissu', 'rohtang', 'kangra', 'nagrotabagwan', 'nagrota',
  'chamunda', 'baijnath', 'jawalamukhi', 'chintpurni', 'bilaspurhp', 'himachal',
  // Jammu & Kashmir / Ladakh
  'srinagar', 'gulmarg', 'pahalgam', 'sonamarg', 'patnitop', 'katra', 'vaishnodevi',
  'bhaderwah', 'kishtwar', 'banihal', 'leh', 'ladakh', 'kargil', 'nubra', 'pangong', 'drass',
  // North East & Eastern Himalayas
  'darjeeling', 'kalimpong', 'kurseong', 'mirik', 'gangtok', 'sikkim', 'pelling', 'lachung',
  'lachen', 'nathula', 'shillong', 'cherrapunji', 'sohra', 'dawki', 'tawang', 'bomdila',
  'ziro', 'dirang', 'kohima', 'aizawl',
  // South, West & Central India Hills / Ghats
  'ooty', 'udhagamandalam', 'coonoor', 'kotagiri', 'kodaikanal', 'yercaud', 'valparai',
  'yelagiri', 'meghamalai', 'kollimalai', 'kollihills', 'sirumalai', 'munnar', 'thekkady',
  'vagamon', 'wayanad', 'kalpetta', 'vythiri', 'sultanbathery', 'ponmudi', 'idukki',
  'lakkidi', 'coorg', 'madikeri', 'kushalnagar', 'chikmagalur', 'sakleshpur', 'kemmanagundi',
  'kudremukh', 'agumbe', 'nandihills', 'brhills', 'kodagu', 'mahabaleshwar', 'panchgani',
  'lonavala', 'khandala', 'matheran', 'igatpuri', 'bhandardara', 'amboli', 'lavasa', 'malshej',
  'chikhaldara', 'toranmal', 'panhala', 'saputara', 'mountabu', 'pachmarhi', 'amarkantak',
  'mainpat', 'chirmiri', 'araku', 'arakuvalley', 'lambasingi', 'horsleyhills', 'srisailam',
  'netarhat', 'parasnath', 'mccluskieganj', 'kiriburu', 'kakolat', 'daringbadi', 'deomali'
];

// Verified 2026 NHAI / YEIDA / UPEIDA / MSRDC Expressway & Highway Toll Table (One-Way Car/Sedan FASTag base in INR)
const VERIFIED_EXPRESSWAY_TOLLS: Record<
  string,
  { toll: number; name: string; plazaCount: number; plazas: string[] }
> = {
  'delhi-agra': {
    toll: 490,
    name: 'Yamuna Expressway FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Jewar Toll Plaza', 'Mathura Toll Plaza', 'Agra Toll Plaza']
  },
  'agra-delhi': {
    toll: 490,
    name: 'Yamuna Expressway FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Agra Toll Plaza', 'Mathura Toll Plaza', 'Jewar Toll Plaza']
  },
  'delhi-mathura': {
    toll: 275,
    name: 'Yamuna / NH-19 FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Srinagar/Jewar Toll', 'Mahuvan (Mathura) Toll Plaza']
  },
  'mathura-delhi': {
    toll: 275,
    name: 'Yamuna / NH-19 FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Mahuvan (Mathura) Toll Plaza', 'Srinagar/Jewar Toll']
  },
  'delhi-jaipur': {
    toll: 435,
    name: 'NH-48 / Delhi-Jaipur FASTag (4 Plazas)',
    plazaCount: 4,
    plazas: ['Kherki Daula Toll', 'Shahjahanpur Toll Plaza', 'Manoharpur Toll', 'Daulatpura Toll']
  },
  'jaipur-delhi': {
    toll: 435,
    name: 'NH-48 / Delhi-Jaipur FASTag (4 Plazas)',
    plazaCount: 4,
    plazas: ['Daulatpura Toll', 'Manoharpur Toll', 'Shahjahanpur Toll Plaza', 'Kherki Daula Toll']
  },
  'delhi-chandigarh': {
    toll: 405,
    name: 'NH-44 GT Road FASTag (4 Plazas)',
    plazaCount: 4,
    plazas: ['Murthal/Bhagan Toll', 'Panipat Toll Plaza', 'Gharaunda (Karnal) Toll', 'Ghaggar (Ambala) Toll']
  },
  'chandigarh-delhi': {
    toll: 405,
    name: 'NH-44 GT Road FASTag (4 Plazas)',
    plazaCount: 4,
    plazas: ['Ghaggar (Ambala) Toll', 'Gharaunda (Karnal) Toll', 'Panipat Toll Plaza', 'Murthal/Bhagan Toll']
  },
  'delhi-haridwar': {
    toll: 340,
    name: 'Delhi-Meerut Expwy + NH-334 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Kashi (Meerut Expwy) Toll', 'Saini/Muzaffarnagar Toll', 'Bahadrabad (Haridwar) Toll']
  },
  'haridwar-delhi': {
    toll: 340,
    name: 'Delhi-Meerut Expwy + NH-334 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Bahadrabad (Haridwar) Toll', 'Saini/Muzaffarnagar Toll', 'Kashi (Meerut Expwy) Toll']
  },
  'delhi-rishikesh': {
    toll: 340,
    name: 'Delhi-Meerut Expwy + NH-334 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Kashi (Meerut Expwy) Toll', 'Saini/Muzaffarnagar Toll', 'Bahadrabad Toll']
  },
  'rishikesh-delhi': {
    toll: 340,
    name: 'Delhi-Meerut Expwy + NH-334 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Bahadrabad Toll', 'Saini/Muzaffarnagar Toll', 'Kashi (Meerut Expwy) Toll']
  },
  'delhi-dehradun': {
    toll: 365,
    name: 'Delhi-Meerut Expwy + NH-334/NH-7 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Kashi (Meerut Expwy) Toll', 'Saini Toll Plaza', 'Lacchiwala (Dehradun) Toll']
  },
  'dehradun-delhi': {
    toll: 365,
    name: 'Delhi-Meerut Expwy + NH-334/NH-7 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Lacchiwala (Dehradun) Toll', 'Saini Toll Plaza', 'Kashi (Meerut Expwy) Toll']
  },
  'delhi-shimla': {
    toll: 535,
    name: 'NH-44 + Himalayan Expwy (6 Plazas)',
    plazaCount: 6,
    plazas: ['Murthal Toll', 'Panipat Toll', 'Gharaunda Toll', 'Ghaggar Toll', 'Chandimandir Toll', 'Sanwara Toll']
  },
  'shimla-delhi': {
    toll: 535,
    name: 'NH-44 + Himalayan Expwy (6 Plazas)',
    plazaCount: 6,
    plazas: ['Sanwara Toll', 'Chandimandir Toll', 'Ghaggar Toll', 'Gharaunda Toll', 'Panipat Toll', 'Murthal Toll']
  },
  'delhi-manali': {
    toll: 645,
    name: 'NH-44 + Kiratpur-Manali Expwy (7 Plazas)',
    plazaCount: 7,
    plazas: ['Murthal Toll', 'Panipat Toll', 'Gharaunda Toll', 'Ghaggar Toll', 'Solakhian Toll', 'Behrampur/Kiratpur Toll', 'Takoli (Kullu) Toll']
  },
  'manali-delhi': {
    toll: 645,
    name: 'NH-44 + Kiratpur-Manali Expwy (7 Plazas)',
    plazaCount: 7,
    plazas: ['Takoli (Kullu) Toll', 'Behrampur/Kiratpur Toll', 'Solakhian Toll', 'Ghaggar Toll', 'Gharaunda Toll', 'Panipat Toll', 'Murthal Toll']
  },
  'delhi-amritsar': {
    toll: 795,
    name: 'NH-44 Delhi-Amritsar Highway (7 Plazas)',
    plazaCount: 7,
    plazas: ['Murthal Toll', 'Panipat Toll', 'Gharaunda Toll', 'Ghaggar Toll', 'Ladowal (Ludhiana) Toll', 'Dhilwan Toll', 'Nijjarpura (Amritsar) Toll']
  },
  'amritsar-delhi': {
    toll: 795,
    name: 'NH-44 Delhi-Amritsar Highway (7 Plazas)',
    plazaCount: 7,
    plazas: ['Nijjarpura (Amritsar) Toll', 'Dhilwan Toll', 'Ladowal (Ludhiana) Toll', 'Ghaggar Toll', 'Gharaunda Toll', 'Panipat Toll', 'Murthal Toll']
  },
  'delhi-lucknow': {
    toll: 1165,
    name: 'Yamuna + Agra-Lucknow Expwy (4 Plazas)',
    plazaCount: 4,
    plazas: ['Jewar Toll', 'Mathura Toll', 'Agra Toll', 'Agra-Lucknow Expressway Toll']
  },
  'lucknow-delhi': {
    toll: 1165,
    name: 'Yamuna + Agra-Lucknow Expwy (4 Plazas)',
    plazaCount: 4,
    plazas: ['Agra-Lucknow Expressway Toll', 'Agra Toll', 'Mathura Toll', 'Jewar Toll']
  },
  'delhi-kanpur': {
    toll: 860,
    name: 'Yamuna + Agra-Lucknow Expwy (4 Plazas)',
    plazaCount: 4,
    plazas: ['Jewar Toll', 'Mathura Toll', 'Agra Toll', 'Araul/Kannauj Expwy Exit']
  },
  'kanpur-delhi': {
    toll: 860,
    name: 'Yamuna + Agra-Lucknow Expwy (4 Plazas)',
    plazaCount: 4,
    plazas: ['Araul/Kannauj Expwy Entry', 'Agra Toll', 'Mathura Toll', 'Jewar Toll']
  },
  'delhi-varanasi': {
    toll: 1485,
    name: 'Yamuna + Agra-Lucknow + Purvanchal Expwy',
    plazaCount: 7,
    plazas: ['Jewar Toll', 'Mathura Toll', 'Agra Toll', 'Agra-Lucknow Expwy', 'Purvanchal Expwy']
  },
  'varanasi-delhi': {
    toll: 1485,
    name: 'Purvanchal + Agra-Lucknow + Yamuna Expwy',
    plazaCount: 7,
    plazas: ['Purvanchal Expwy', 'Agra-Lucknow Expwy', 'Agra Toll', 'Mathura Toll', 'Jewar Toll']
  },
  'delhi-patna': {
    toll: 1680,
    name: 'Yamuna + Agra-Lucknow + Purvanchal Expwy',
    plazaCount: 8,
    plazas: ['Yamuna Expwy', 'Agra-Lucknow Expwy', 'Purvanchal Expwy', 'Buxar-Patna NH-922']
  },
  'patna-delhi': {
    toll: 1680,
    name: 'Purvanchal + Agra-Lucknow + Yamuna Expwy',
    plazaCount: 8,
    plazas: ['Buxar-Patna NH-922', 'Purvanchal Expwy', 'Agra-Lucknow Expwy', 'Yamuna Expwy']
  },
  'delhi-nainital': {
    toll: 385,
    name: 'NH-9 Hapur-Moradabad FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Chhijarsi (Pilkhuwa) Toll', 'Brijghat (Garhmukteshwar) Toll', 'Joya (Amroha) Toll']
  },
  'nainital-delhi': {
    toll: 385,
    name: 'NH-9 Hapur-Moradabad FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Joya (Amroha) Toll', 'Brijghat (Garhmukteshwar) Toll', 'Chhijarsi (Pilkhuwa) Toll']
  },
  'delhi-mussoorie': {
    toll: 365,
    name: 'Delhi-Dehradun Highway FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Kashi (Meerut Expwy) Toll', 'Saini Toll Plaza', 'Lacchiwala (Dehradun) Toll']
  },
  'mussoorie-delhi': {
    toll: 365,
    name: 'Delhi-Dehradun Highway FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Lacchiwala (Dehradun) Toll', 'Saini Toll Plaza', 'Kashi (Meerut Expwy) Toll']
  },
  // Tricity (Chandigarh / Zirakpur / Mohali) Corridors
  'zirakpur-kangra': {
    toll: 150,
    name: 'NH-503 Kiratpur-Nangal Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'kangra-zirakpur': {
    toll: 150,
    name: 'NH-503 Kiratpur-Nangal Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'chandigarh-kangra': {
    toll: 150,
    name: 'NH-503 Kiratpur-Nangal Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'kangra-chandigarh': {
    toll: 150,
    name: 'NH-503 Kiratpur-Nangal Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'zirakpur-nagrota': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'nagrota-zirakpur': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'chandigarh-nagrota': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'nagrota-chandigarh': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'zirakpur-dharamshala': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'dharamshala-zirakpur': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'chandigarh-dharamshala': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'dharamshala-chandigarh': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'zirakpur-palampur': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'palampur-zirakpur': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'chandigarh-palampur': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Solakhian (Ropar) Toll Plaza', 'Behrampur (Kiratpur) Toll Plaza']
  },
  'palampur-chandigarh': {
    toll: 150,
    name: 'NH-503 Kiratpur-Kangra Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Behrampur (Kiratpur) Toll Plaza', 'Solakhian (Ropar) Toll Plaza']
  },
  'chandigarh-manali': {
    toll: 240,
    name: 'Kiratpur-Nerchowk-Manali Expwy (3 Plazas)',
    plazaCount: 3,
    plazas: ['Solakhian (Ropar) Toll', 'Behrampur (Kiratpur) Toll', 'Takoli (Kullu) Toll']
  },
  'manali-chandigarh': {
    toll: 240,
    name: 'Kiratpur-Nerchowk-Manali Expwy (3 Plazas)',
    plazaCount: 3,
    plazas: ['Takoli (Kullu) Toll', 'Behrampur (Kiratpur) Toll', 'Solakhian (Ropar) Toll']
  },
  'zirakpur-manali': {
    toll: 240,
    name: 'Kiratpur-Nerchowk-Manali Expwy (3 Plazas)',
    plazaCount: 3,
    plazas: ['Solakhian (Ropar) Toll', 'Behrampur (Kiratpur) Toll', 'Takoli (Kullu) Toll']
  },
  'manali-zirakpur': {
    toll: 240,
    name: 'Kiratpur-Nerchowk-Manali Expwy (3 Plazas)',
    plazaCount: 3,
    plazas: ['Takoli (Kullu) Toll', 'Behrampur (Kiratpur) Toll', 'Solakhian (Ropar) Toll']
  },
  'chandigarh-shimla': {
    toll: 130,
    name: 'Chandimandir-Solan Himalayan Expwy (2 Plazas)',
    plazaCount: 2,
    plazas: ['Chandimandir Toll Plaza', 'Sanwara (Solan) Toll Plaza']
  },
  'shimla-chandigarh': {
    toll: 130,
    name: 'Chandimandir-Solan Himalayan Expwy (2 Plazas)',
    plazaCount: 2,
    plazas: ['Sanwara (Solan) Toll Plaza', 'Chandimandir Toll Plaza']
  },
  'zirakpur-shimla': {
    toll: 130,
    name: 'Chandimandir-Solan Himalayan Expwy (2 Plazas)',
    plazaCount: 2,
    plazas: ['Chandimandir Toll Plaza', 'Sanwara (Solan) Toll Plaza']
  },
  'shimla-zirakpur': {
    toll: 130,
    name: 'Chandimandir-Solan Himalayan Expwy (2 Plazas)',
    plazaCount: 2,
    plazas: ['Sanwara (Solan) Toll Plaza', 'Chandimandir Toll Plaza']
  },
  'chandigarh-amritsar': {
    toll: 385,
    name: 'NH-5 / NH-44 Punjab FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Ladowal (Ludhiana) Toll', 'Dhilwan Toll', 'Nijjarpura (Amritsar) Toll']
  },
  'amritsar-chandigarh': {
    toll: 385,
    name: 'NH-5 / NH-44 Punjab FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Nijjarpura (Amritsar) Toll', 'Dhilwan Toll', 'Ladowal (Ludhiana) Toll']
  },
  'chandigarh-dehradun': {
    toll: 175,
    name: 'NH-7 Nahan-Paonta-Dehradun FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Barwala/Kala Amb Toll', 'Lacchiwala/Herbertpur Toll']
  },
  'dehradun-chandigarh': {
    toll: 175,
    name: 'NH-7 Dehradun-Paonta-Chandigarh FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Lacchiwala/Herbertpur Toll', 'Barwala/Kala Amb Toll']
  },
  'chandigarh-haridwar': {
    toll: 195,
    name: 'NH-344 Ambala-Yamunanagar-Haridwar (2 Plazas)',
    plazaCount: 2,
    plazas: ['Sarsawa/Yamunanagar Toll', 'Roorkee/Bahadrabad Toll']
  },
  'haridwar-chandigarh': {
    toll: 195,
    name: 'NH-344 Haridwar-Yamunanagar-Ambala (2 Plazas)',
    plazaCount: 2,
    plazas: ['Roorkee/Bahadrabad Toll', 'Sarsawa/Yamunanagar Toll']
  },
  'chandigarh-jaipur': {
    toll: 740,
    name: 'NH-152D Trans-Haryana Expwy + NH-48 (6 Plazas)',
    plazaCount: 6,
    plazas: ['NH-152D Trans-Haryana Expwy', 'Shahjahanpur Toll', 'Manoharpur Toll']
  },
  'jaipur-chandigarh': {
    toll: 740,
    name: 'NH-48 + NH-152D Trans-Haryana Expwy (6 Plazas)',
    plazaCount: 6,
    plazas: ['Manoharpur Toll', 'Shahjahanpur Toll', 'NH-152D Trans-Haryana Expwy']
  },
  'chandigarh-agra': {
    toll: 895,
    name: 'NH-44 + Yamuna Expressway FASTag (7 Plazas)',
    plazaCount: 7,
    plazas: ['Ghaggar Toll', 'Gharaunda Toll', 'Panipat Toll', 'Murthal Toll', 'Jewar Toll', 'Mathura Toll', 'Agra Toll']
  },
  'agra-chandigarh': {
    toll: 895,
    name: 'Yamuna Expressway + NH-44 FASTag (7 Plazas)',
    plazaCount: 7,
    plazas: ['Agra Toll', 'Mathura Toll', 'Jewar Toll', 'Murthal Toll', 'Panipat Toll', 'Gharaunda Toll', 'Ghaggar Toll']
  },
  // Bihar Verified NHAI Corridors
  'patna-muzaffarpur': {
    toll: 120,
    name: 'NH-22 Hajipur-Muzaffarpur Highway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Goraul (Vaishali) Toll Plaza']
  },
  'muzaffarpur-patna': {
    toll: 120,
    name: 'NH-22 Hajipur-Muzaffarpur Highway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Goraul (Vaishali) Toll Plaza']
  },
  'patna-darbhanga': {
    toll: 215,
    name: 'NH-22 + NH-27 Darbhanga Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Goraul Toll Plaza', 'Maithi (Muzaffarpur-Darbhanga) Toll Plaza']
  },
  'darbhanga-patna': {
    toll: 215,
    name: 'NH-22 + NH-27 Darbhanga Corridor (2 Plazas)',
    plazaCount: 2,
    plazas: ['Maithi (Muzaffarpur-Darbhanga) Toll Plaza', 'Goraul Toll Plaza']
  },
  'patna-gaya': {
    toll: 95,
    name: 'NH-22 Patna-Gaya Highway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Kewali (Jehanabad) Toll Plaza']
  },
  'gaya-patna': {
    toll: 95,
    name: 'NH-22 Patna-Gaya Highway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Kewali (Jehanabad) Toll Plaza']
  },
  'patna-biharsharif': {
    toll: 130,
    name: 'NH-30 / NH-20 Bakhtiyarpur Corridor (1 Plaza)',
    plazaCount: 1,
    plazas: ['Didarganj (Patna-Bakhtiyarpur) Toll Plaza']
  },
  'biharsharif-patna': {
    toll: 130,
    name: 'NH-30 / NH-20 Bakhtiyarpur Corridor (1 Plaza)',
    plazaCount: 1,
    plazas: ['Didarganj (Patna-Bakhtiyarpur) Toll Plaza']
  },
  'patna-rajgir': {
    toll: 130,
    name: 'NH-30 / NH-20 Rajgir Corridor (1 Plaza)',
    plazaCount: 1,
    plazas: ['Didarganj (Patna-Bakhtiyarpur) Toll Plaza']
  },
  'rajgir-patna': {
    toll: 130,
    name: 'NH-30 / NH-20 Rajgir Corridor (1 Plaza)',
    plazaCount: 1,
    plazas: ['Didarganj (Patna-Bakhtiyarpur) Toll Plaza']
  },
  'patna-varanasi': {
    toll: 395,
    name: 'NH-922 / NH-19 Patna-Varanasi FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Buxar/Koilwar Toll', 'Mohania Toll Plaza', 'Dafi (Varanasi) Toll Plaza']
  },
  'varanasi-patna': {
    toll: 395,
    name: 'NH-19 / NH-922 Varanasi-Patna FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Dafi (Varanasi) Toll Plaza', 'Mohania Toll Plaza', 'Buxar/Koilwar Toll']
  },
  'patna-ranchi': {
    toll: 310,
    name: 'NH-20 / NH-19 Patna-Ranchi FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Didarganj Toll', 'Koderma/Barhi Toll', 'Ormanjhi (Ranchi) Toll']
  },
  'ranchi-patna': {
    toll: 310,
    name: 'NH-19 / NH-20 Ranchi-Patna FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Ormanjhi (Ranchi) Toll', 'Koderma/Barhi Toll', 'Didarganj Toll']
  },
  // West, South & East India Expressways
  'mumbai-pune': {
    toll: 320,
    name: 'Mumbai-Pune Expressway (2 Plazas)',
    plazaCount: 2,
    plazas: ['Khalapur Toll Plaza', 'Talegaon Toll Plaza']
  },
  'pune-mumbai': {
    toll: 320,
    name: 'Mumbai-Pune Expressway (2 Plazas)',
    plazaCount: 2,
    plazas: ['Talegaon Toll Plaza', 'Khalapur Toll Plaza']
  },
  'mumbai-lonavala': {
    toll: 240,
    name: 'Mumbai-Pune Expressway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Khalapur Expressway Toll Plaza']
  },
  'lonavala-mumbai': {
    toll: 240,
    name: 'Mumbai-Pune Expressway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Khalapur Expressway Toll Plaza']
  },
  'mumbai-shirdi': {
    toll: 345,
    name: 'NH-160 / Samruddhi FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Padgha Toll', 'Ghoti Toll Plaza', 'Sinnar/Shirdi Toll']
  },
  'shirdi-mumbai': {
    toll: 345,
    name: 'NH-160 / Samruddhi FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Sinnar/Shirdi Toll', 'Ghoti Toll Plaza', 'Padgha Toll']
  },
  'mumbai-nashik': {
    toll: 255,
    name: 'Mumbai-Nashik NH-160 FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Padgha Toll Plaza', 'Ghoti Toll Plaza']
  },
  'nashik-mumbai': {
    toll: 255,
    name: 'Mumbai-Nashik NH-160 FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Ghoti Toll Plaza', 'Padgha Toll Plaza']
  },
  'mumbai-ahmedabad': {
    toll: 665,
    name: 'NH-48 + NE-1 Ahmedabad-Vadodara Expwy (6 Plazas)',
    plazaCount: 6,
    plazas: ['Charoti Toll', 'Bagwada Toll', 'Boriach Toll', 'Bharuch Toll', 'Vadodara-Ahmedabad NE-1']
  },
  'ahmedabad-mumbai': {
    toll: 665,
    name: 'NE-1 Ahmedabad-Vadodara Expwy + NH-48 (6 Plazas)',
    plazaCount: 6,
    plazas: ['Vadodara-Ahmedabad NE-1', 'Bharuch Toll', 'Boriach Toll', 'Bagwada Toll', 'Charoti Toll']
  },
  'ahmedabad-vadodara': {
    toll: 145,
    name: 'NE-1 Ahmedabad-Vadodara Expressway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Ahmedabad-Vadodara Expressway NE-1']
  },
  'vadodara-ahmedabad': {
    toll: 145,
    name: 'NE-1 Ahmedabad-Vadodara Expressway (1 Plaza)',
    plazaCount: 1,
    plazas: ['Ahmedabad-Vadodara Expressway NE-1']
  },
  'ahmedabad-surat': {
    toll: 385,
    name: 'NE-1 + NH-48 Bharuch-Surat FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['NE-1 Expressway', 'Bharuch Toll', 'Kamrej (Surat) Toll']
  },
  'surat-ahmedabad': {
    toll: 385,
    name: 'NH-48 + NE-1 Surat-Ahmedabad FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Kamrej (Surat) Toll', 'Bharuch Toll', 'NE-1 Expressway']
  },
  'mumbai-goa': {
    toll: 565,
    name: 'Mumbai-Pune Expwy + NH-48 FASTag (5 Plazas)',
    plazaCount: 5,
    plazas: ['Khalapur Toll', 'Talegaon Toll', 'Khed Shivapur Toll', 'Anewadi Toll', 'Kini (Kolhapur) Toll']
  },
  'goa-mumbai': {
    toll: 565,
    name: 'NH-48 + Mumbai-Pune Expwy FASTag (5 Plazas)',
    plazaCount: 5,
    plazas: ['Kini (Kolhapur) Toll', 'Anewadi Toll', 'Khed Shivapur Toll', 'Talegaon Toll', 'Khalapur Toll']
  },
  'mumbai-mahabaleshwar': {
    toll: 445,
    name: 'Mumbai-Pune Expwy + NH-48 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Khalapur Toll', 'Talegaon Toll', 'Khed Shivapur Toll']
  },
  'mahabaleshwar-mumbai': {
    toll: 445,
    name: 'Mumbai-Pune Expwy + NH-48 (3 Plazas)',
    plazaCount: 3,
    plazas: ['Khed Shivapur Toll', 'Talegaon Toll', 'Khalapur Toll']
  },
  'pune-shirdi': {
    toll: 215,
    name: 'Pune-Sangamner Highway FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Chakan/Moshi Toll Plaza', 'Chalakhwadi (Alephata) Toll']
  },
  'shirdi-pune': {
    toll: 215,
    name: 'Pune-Sangamner Highway FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Chalakhwadi (Alephata) Toll', 'Chakan/Moshi Toll Plaza']
  },
  'pune-mahabaleshwar': {
    toll: 145,
    name: 'NH-48 Khed-Shivapur FASTag (1 Plaza)',
    plazaCount: 1,
    plazas: ['Khed Shivapur Toll Plaza']
  },
  'mahabaleshwar-pune': {
    toll: 145,
    name: 'NH-48 Khed-Shivapur FASTag (1 Plaza)',
    plazaCount: 1,
    plazas: ['Khed Shivapur Toll Plaza']
  },
  'bangalore-mysore': {
    toll: 340,
    name: 'Bangalore-Mysore Expressway (2 Plazas)',
    plazaCount: 2,
    plazas: ['Kaniminike Toll Plaza', 'Gananguru (Srirangapatna) Toll Plaza']
  },
  'mysore-bangalore': {
    toll: 340,
    name: 'Bangalore-Mysore Expressway (2 Plazas)',
    plazaCount: 2,
    plazas: ['Gananguru (Srirangapatna) Toll Plaza', 'Kaniminike Toll Plaza']
  },
  'bangalore-chennai': {
    toll: 485,
    name: 'NH-48 Krishnagiri-Vellore FASTag (5 Plazas)',
    plazaCount: 5,
    plazas: ['Attibele Toll', 'Krishnagiri Toll', 'Pallikonda Toll', 'Chennasamudram Toll', 'Sriperumbudur Toll']
  },
  'chennai-bangalore': {
    toll: 485,
    name: 'NH-48 Krishnagiri-Vellore FASTag (5 Plazas)',
    plazaCount: 5,
    plazas: ['Sriperumbudur Toll', 'Chennasamudram Toll', 'Pallikonda Toll', 'Krishnagiri Toll', 'Attibele Toll']
  },
  'bangalore-hyderabad': {
    toll: 795,
    name: 'NH-44 Bangalore-Hyderabad FASTag (8 Plazas)',
    plazaCount: 8,
    plazas: ['Devanahalli Toll', 'Bagepalli Toll', 'Marur Toll', 'Kurnool Toll', 'Raikal Toll']
  },
  'hyderabad-bangalore': {
    toll: 795,
    name: 'NH-44 Hyderabad-Bangalore FASTag (8 Plazas)',
    plazaCount: 8,
    plazas: ['Raikal Toll', 'Kurnool Toll', 'Marur Toll', 'Bagepalli Toll', 'Devanahalli Toll']
  },
  'hyderabad-vijayawada': {
    toll: 415,
    name: 'NH-65 Hyderabad-Vijayawada FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Panthangi Toll Plaza', 'Korlapahad Toll Plaza', 'Chillakallu Toll Plaza']
  },
  'vijayawada-hyderabad': {
    toll: 415,
    name: 'NH-65 Vijayawada-Hyderabad FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Chillakallu Toll Plaza', 'Korlapahad Toll Plaza', 'Panthangi Toll Plaza']
  },
  'bangalore-tirupati': {
    toll: 295,
    name: 'NH-75 Mulbagal-Chittoor FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Hoskote Toll Plaza', 'Mulbagal Toll Plaza', 'Gadanki (Tirupati) Toll']
  },
  'tirupati-bangalore': {
    toll: 295,
    name: 'NH-75 Mulbagal-Chittoor FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Gadanki (Tirupati) Toll', 'Mulbagal Toll Plaza', 'Hoskote Toll Plaza']
  },
  'bangalore-ooty': {
    toll: 340,
    name: 'Bangalore-Mysore Expwy (2 Plazas)',
    plazaCount: 2,
    plazas: ['Kaniminike Toll Plaza', 'Gananguru Toll Plaza']
  },
  'ooty-bangalore': {
    toll: 340,
    name: 'Bangalore-Mysore Expwy (2 Plazas)',
    plazaCount: 2,
    plazas: ['Gananguru Toll Plaza', 'Kaniminike Toll Plaza']
  },
  'bangalore-coorg': {
    toll: 340,
    name: 'Bangalore-Mysore Expwy FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Kaniminike Toll Plaza', 'Gananguru Toll Plaza']
  },
  'coorg-bangalore': {
    toll: 340,
    name: 'Bangalore-Mysore Expwy FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Gananguru Toll Plaza', 'Kaniminike Toll Plaza']
  },
  'chennai-pondicherry': {
    toll: 155,
    name: 'East Coast Road (ECR) Toll (2 Plazas)',
    plazaCount: 2,
    plazas: ['Akkarai ECR Toll Plaza', 'Mahabalipuram ECR Toll']
  },
  'pondicherry-chennai': {
    toll: 155,
    name: 'East Coast Road (ECR) Toll (2 Plazas)',
    plazaCount: 2,
    plazas: ['Mahabalipuram ECR Toll', 'Akkarai ECR Toll Plaza']
  },
  'ahmedabad-udaipur': {
    toll: 375,
    name: 'NH-48 Himatnagar-Shamlaji FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Kathpur (Himatnagar) Toll', 'Vantada (Modasa) Toll', 'Khandi Obri (Udaipur) Toll']
  },
  'udaipur-ahmedabad': {
    toll: 375,
    name: 'NH-48 Himatnagar-Shamlaji FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Khandi Obri (Udaipur) Toll', 'Vantada (Modasa) Toll', 'Kathpur (Himatnagar) Toll']
  },
  'jaipur-udaipur': {
    toll: 545,
    name: 'NH-48 Kishangarh-Bhilwara FASTag (5 Plazas)',
    plazaCount: 5,
    plazas: ['Thikariya (Jaipur) Toll', 'Kishangarh Toll', 'Lambiya (Bhilwara) Toll', 'Jojro Ka Khera Toll', 'Narayanpura (Udaipur) Toll']
  },
  'udaipur-jaipur': {
    toll: 545,
    name: 'NH-48 Kishangarh-Bhilwara FASTag (5 Plazas)',
    plazaCount: 5,
    plazas: ['Narayanpura (Udaipur) Toll', 'Jojro Ka Khera Toll', 'Lambiya (Bhilwara) Toll', 'Kishangarh Toll', 'Thikariya (Jaipur) Toll']
  },
  'jaipur-agra': {
    toll: 345,
    name: 'NH-21 Jaipur-Agra FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Rajadhok Toll Plaza', 'Sikandra/Mahwa Toll Plaza', 'Korai (Fatehpur Sikri) Toll Plaza']
  },
  'agra-jaipur': {
    toll: 345,
    name: 'NH-21 Agra-Jaipur FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Korai (Fatehpur Sikri) Toll Plaza', 'Sikandra/Mahwa Toll Plaza', 'Rajadhok Toll Plaza']
  },
  'jaipur-ajmer': {
    toll: 145,
    name: 'NH-48 Jaipur-Ajmer FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Thikariya Toll Plaza', 'Kishangarh Toll Plaza']
  },
  'ajmer-jaipur': {
    toll: 145,
    name: 'NH-48 Ajmer-Jaipur FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Kishangarh Toll Plaza', 'Thikariya Toll Plaza']
  },
  'jaipur-jodhpur': {
    toll: 365,
    name: 'NH-48 + Beawar-Pali FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Thikariya Toll', 'Kishangarh Toll', 'Raipur/Nimbol (Beawar) Toll']
  },
  'jodhpur-jaipur': {
    toll: 365,
    name: 'NH-48 + Beawar-Pali FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Raipur/Nimbol (Beawar) Toll', 'Kishangarh Toll', 'Thikariya Toll']
  },
  'lucknow-varanasi': {
    toll: 465,
    name: 'Purvanchal / NH-731 FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Dakhina Shekhpur Toll', 'Asoga (Sultanpur) Toll', 'Hauz (Jaunpur) Toll']
  },
  'varanasi-lucknow': {
    toll: 465,
    name: 'Purvanchal / NH-731 FASTag (3 Plazas)',
    plazaCount: 3,
    plazas: ['Hauz (Jaunpur) Toll', 'Asoga (Sultanpur) Toll', 'Dakhina Shekhpur Toll']
  },
  'lucknow-ayodhya': {
    toll: 215,
    name: 'NH-27 Barabanki-Ayodhya FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Ahmadpur (Barabanki) Toll Plaza', 'Ronahi (Ayodhya) Toll Plaza']
  },
  'ayodhya-lucknow': {
    toll: 215,
    name: 'NH-27 Barabanki-Ayodhya FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Ronahi (Ayodhya) Toll Plaza', 'Ahmadpur (Barabanki) Toll Plaza']
  },
  'lucknow-prayagraj': {
    toll: 285,
    name: 'NH-30 Raebareli-Prayagraj FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Dakkhinwara (Raebareli) Toll', 'Andhiyari (Prayagraj) Toll']
  },
  'prayagraj-lucknow': {
    toll: 285,
    name: 'NH-30 Prayagraj-Raebareli FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Andhiyari (Prayagraj) Toll', 'Dakkhinwara (Raebareli) Toll']
  },
  'varanasi-ayodhya': {
    toll: 255,
    name: 'NH-31 / NH-27 Ayodhya FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Hauz (Jaunpur) Toll Plaza', 'Tahapur/Akbarpur Toll Plaza']
  },
  'ayodhya-varanasi': {
    toll: 255,
    name: 'NH-31 / NH-27 Ayodhya FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Tahapur/Akbarpur Toll Plaza', 'Hauz (Jaunpur) Toll Plaza']
  },
  'kolkata-digha': {
    toll: 165,
    name: 'NH-16 / NH-116B FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Dhulagarh Toll Plaza', 'Debra/Nandakumar Toll Plaza']
  },
  'digha-kolkata': {
    toll: 165,
    name: 'NH-116B / NH-16 FASTag (2 Plazas)',
    plazaCount: 2,
    plazas: ['Debra/Nandakumar Toll Plaza', 'Dhulagarh Toll Plaza']
  },
  'kolkata-siliguri': {
    toll: 780,
    name: 'NH-12 Kolkata-Siliguri FASTag (7 Plazas)',
    plazaCount: 7,
    plazas: ['Palsit Toll', 'Dankuni Toll', 'Farakka Toll', 'Gazole Toll', 'Dalkhola Toll']
  },
  'siliguri-kolkata': {
    toll: 780,
    name: 'NH-12 Siliguri-Kolkata FASTag (7 Plazas)',
    plazaCount: 7,
    plazas: ['Dalkhola Toll', 'Gazole Toll', 'Farakka Toll', 'Dankuni Toll', 'Palsit Toll']
  }
};

// State detection map for Indian cities & regions
const CITY_STATE_KEYWORDS: Array<{ keywords: string[]; state: string }> = [
  { keywords: ['delhi', 'newdelhi', 'burari', 'dwarka', 'rohini', 'connaught', 'igi', 'aerocity', 'saket', 'vasantkunj', 'karolbagh', 'lajpat'], state: 'Delhi' },
  { keywords: ['noida', 'greaternoida', 'ghaziabad', 'agra', 'lucknow', 'varanasi', 'ayodhya', 'mathura', 'vrindavan', 'prayagraj', 'allahabad', 'kanpur', 'meerut', 'gorakhpur', 'bareilly', 'aligarh', 'jhansi', 'moradabad', 'muzaffarnagar', 'saharanpur', 'bijnor', 'rampur', 'hapur', 'modinagar', 'uttarpradesh'], state: 'Uttar Pradesh' },
  { keywords: ['gurgaon', 'gurugram', 'faridabad', 'panipat', 'ambala', 'karnal', 'sonipat', 'rohtak', 'hisar', 'kurukshetra', 'rewari', 'palwal', 'panchkula', 'bahadurgarh', 'yamunanagar', 'pinjore', 'kalka', 'haryana'], state: 'Haryana' },
  { keywords: ['jaipur', 'udaipur', 'jodhpur', 'ajmer', 'pushkar', 'jaisalmer', 'bikaner', 'kota', 'mountabu', 'alwar', 'bharatpur', 'khatushyam', 'salasar', 'neemrana', 'sikar', 'jhunjhunu', 'rajasthan'], state: 'Rajasthan' },
  { keywords: ['chandigarh', 'amritsar', 'srigururamdas', 'rajasansi', 'ludhiana', 'jalandhar', 'patiala', 'bathinda', 'mohali', 'zirakpur', 'pathankot', 'ropar', 'kiratpur', 'punjab'], state: 'Punjab' },
  { keywords: ['shimla', 'manali', 'dharamshala', 'dharmshala', 'dharmshaala', 'dharamsala', 'mcleodganj', 'dalhousie', 'kasauli', 'kullu', 'solan', 'spiti', 'kasol', 'chamba', 'khajjiar', 'mandi', 'bilaspurhp', 'palampur', 'kangra', 'nagrotabagwan', 'nagrota', 'chamunda', 'baijnath', 'jawalamukhi', 'chintpurni', 'kinnaur', 'kalpa', 'kufri', 'narkanda', 'chitkul', 'sangla', 'kaza', 'paontasahib', 'paonta', 'kalaamb', 'nahan', 'parwanoo', 'baddi', 'nalagarh', 'mehatpur', 'swarghat', 'sirmaur', 'sirmour', 'nurpur', 'damtal', 'gagret', 'sundernagar', 'sundarnagar', 'bhuntar', 'keylong', 'sissu', 'barog', 'chail', 'mashobra', 'tirthan', 'jibhi', 'birbilling', 'banikhet', 'recongpeo', 'unahp', 'unahimachal', 'hamirpurhp', 'himachal'], state: 'Himachal Pradesh' },
  { keywords: ['dehradun', 'haridwar', 'rishikesh', 'nainital', 'mussoorie', 'rudraprayag', 'haldwani', 'kathgodam', 'roorkee', 'jimcorbett', 'corbett', 'ramnagar', 'kedarnath', 'badrinath', 'sonprayag', 'guptkashi', 'joshimath', 'chamoli', 'karnaprayag', 'devprayag', 'tehri', 'uttarkashi', 'pauri', 'kotdwar', 'almora', 'ranikhet', 'kausani', 'bageshwar', 'pithoragarh', 'champawat', 'bhimtal', 'mukteshwar', 'gangotri', 'yamunotri', 'lansdowne', 'auil', 'auli', 'chopta', 'chakrata', 'dhanaulti', 'uttarakhand', 'uttrakhand'], state: 'Uttarakhand' },
  { keywords: ['mumbai', 'pune', 'lonavala', 'khandala', 'mahabaleshwar', 'panchgani', 'shirdi', 'nashik', 'nagpur', 'aurangabad', 'sambhajinagar', 'thane', 'navimumbai', 'andheri', 'bandra', 'dadar', 'borivali', 'kalyan', 'kolhapur', 'solapur', 'maharashtra'], state: 'Maharashtra' },
  { keywords: ['goa', 'panaji', 'margao', 'calangute', 'baga', 'dabolim', 'mopa', 'vasco'], state: 'Goa' },
  { keywords: ['daman', 'diu', 'silvassa', 'dadra', 'nagarhaveli', 'navarhaveli', 'damandiu'], state: 'Dadra and Nagar Haveli and Daman and Diu' },
  { keywords: ['ahmedabad', 'surat', 'vadodara', 'rajkot', 'somnath', 'bhuj', 'kutch', 'gandhinagar', 'statueofunity', 'kevadia', 'vapi', 'valsad', 'saputara', 'gujarat', 'gujrat'], state: 'Gujarat' },
  { keywords: ['bangalore', 'bengaluru', 'mysore', 'mysuru', 'coorg', 'madikeri', 'mangalore', 'hubli', 'belgaum', 'chikmagalur', 'sakleshpur', 'hampi', 'udupi', 'gokarna', 'kempegowda', 'whitefield', 'electroniccity', 'karnataka', 'karnatka'], state: 'Karnataka' },
  { keywords: ['chennai', 'coimbatore', 'madurai', 'ooty', 'coonoor', 'kodaikanal', 'yercaud', 'rameswaram', 'kanyakumari', 'vellore', 'salem', 'trichy', 'thanjavur', 'mahabalipuram', 'hosur', 'tamilnadu'], state: 'Tamil Nadu' },
  { keywords: ['pondicherry', 'puducherry', 'karaikal', 'yanam', 'mahe', 'auroville'], state: 'Puducherry' },
  { keywords: ['hyderabad', 'secunderabad', 'warangal', 'gachibowli', 'hitec', 'shamshabad', 'telangana'], state: 'Telangana' },
  { keywords: ['tirupati', 'visakhapatnam', 'vizag', 'vijayawada', 'guntur', 'nellore', 'kurnool', 'chittoor', 'araku', 'andhrapradesh'], state: 'Andhra Pradesh' },
  { keywords: ['kochi', 'cochin', 'munnar', 'thiruvananthapuram', 'trivandrum', 'alleppey', 'alappuzha', 'wayanad', 'kozhikode', 'calicut', 'thekkady', 'kovalam', 'kerala', 'kerla'], state: 'Kerala' },
  { keywords: ['indore', 'bhopal', 'ujjain', 'omkareshwar', 'gwalior', 'jabalpur', 'khajuraho', 'pachmarhi', 'sanchi', 'madhyapradesh'], state: 'Madhya Pradesh' },
  { keywords: ['kolkata', 'howrah', 'darjeeling', 'kalimpong', 'siliguri', 'digha', 'durgapur', 'asansol', 'westbengal'], state: 'West Bengal' },
  { keywords: ['patna', 'hajipur', 'sonepur', 'sonpur', 'danapur', 'bihta', 'gaya', 'bodhgaya', 'muzaffarpur', 'bhagalpur', 'darbhanga', 'samastipur', 'begusarai', 'barauni', 'ara', 'arrah', 'bhojpur', 'chhapra', 'chapra', 'biharsharif', 'rajgir', 'nalanda', 'sitamarhi', 'motihari', 'champaran', 'bettiah', 'raxaul', 'buxar', 'sasaram', 'rohtas', 'dehri', 'bhabua', 'kaimur', 'purnia', 'purnea', 'katihar', 'kishanganj', 'araria', 'forbesganj', 'supaul', 'saharsa', 'madhepura', 'khagaria', 'munger', 'jamalpur', 'lakhisarai', 'sheikhpura', 'jamui', 'nawada', 'jehanabad', 'arwal', 'aurangabadbihar', 'siwan', 'gopalganj', 'madhubani', 'jhanjharpur', 'mokama', 'barh', 'bakhtiyarpur', 'fatuha', 'vaishali', 'saran', 'bihar'], state: 'Bihar' },
  { keywords: ['ranchi', 'jamshedpur', 'tatanagar', 'deoghar', 'baidyanathdham', 'jasidih', 'madhupur', 'dhanbad', 'jharia', 'bokaro', 'chas', 'phusro', 'hazaribagh', 'barhi', 'giridih', 'parasnath', 'shikharji', 'ramgarhjharkhand', 'patratu', 'medininagar', 'daltonganj', 'palamu', 'garhwa', 'latehar', 'dumka', 'basukinath', 'jamtara', 'koderma', 'jhumritelaiya', 'chatra', 'chaibasa', 'chakradharpur', 'saraikela', 'gumla', 'lohardaga', 'simdega', 'khunti', 'godda', 'sahibganj', 'pakur', 'jharkhand'], state: 'Jharkhand' },
  { keywords: ['bhubaneswar', 'puri', 'konark', 'cuttack', 'rourkela', 'odisha'], state: 'Odisha' },
  { keywords: ['raipur', 'bilaspur', 'bhilai', 'durg', 'korba', 'jagdalpur', 'ambikapur', 'chhattisgarh', 'chattishgarh', 'chhatisgarh'], state: 'Chhattisgarh' },
  { keywords: ['guwahati', 'kaziranga', 'dibrugarh', 'jorhat', 'silchar', 'tezpur', 'nagaon', 'tinsukia', 'assam', 'aasam'], state: 'Assam' },
  { keywords: ['gangtok', 'pelling', 'namchi', 'lachung', 'lachen', 'nathula', 'sikkim'], state: 'Sikkim' },
  { keywords: ['agartala', 'dharmanagar', 'udaipurtripura', 'tripura'], state: 'Tripura' },
  { keywords: ['aizawl', 'lunglei', 'champhai', 'mizoram'], state: 'Mizoram' },
  { keywords: ['shillong', 'cherrapunji', 'tawang', 'itanagar', 'arunachal', 'meghalaya', 'kohima', 'dimapur', 'nagaland', 'imphal', 'manipur'], state: 'North East' },
  { keywords: ['jammu', 'srinagar', 'katra', 'vaishnodevi', 'gulmarg', 'pahalgam', 'sonamarg', 'patnitop', 'leh', 'ladakh', 'kashmir'], state: 'Jammu & Kashmir' }
];

export interface RegionalFixedRouteEntry {
  routeKey: string;
  corridorName: string;
  km: number;
  tollRule: 'toll_free' | 'intra_state_nhai' | 'inter_state_border';
  tollPolicyNote: string;
  marketBeat: number; // Strictly ₹150 to ₹200 cheaper than PatnaGo / RP Shakti local market
  rates: Partial<Record<CabCategoryId, number>> & {
    hatchback: number;
    sedan: number;
    exec_sedan: number;
    suv: number;
    innova: number;
    tempo: number;
  };
}

const REGIONAL_CITY_TOKEN_MAP: Array<{ key: string; tokens: string[] }> = [
  { key: 'patna', tokens: ['patna', 'patnajunction', 'patnasaheb', 'jayprakashnarayan', 'kankarbagh', 'boringroad', 'baileyroad', 'phulwarisharif', 'patliputra', 'rajendranagarpatna'] },
  { key: 'hajipur', tokens: ['hajipur', 'vaishalihajipur', 'vaishali', 'ramashishchowk'] },
  { key: 'sonepur', tokens: ['sonepur', 'sonpur', 'hariharkshetra'] },
  { key: 'danapur', tokens: ['danapur', 'khagaul'] },
  { key: 'bihta', tokens: ['bihta', 'iitpatna'] },
  { key: 'ara', tokens: ['arrah', 'ara', 'bhojpur'] },
  { key: 'jehanabad', tokens: ['jehanabad', 'arwal'] },
  { key: 'chhapra', tokens: ['chhapra', 'chapra', 'saran'] },
  { key: 'muzaffarpur', tokens: ['muzaffarpur', 'motijheel'] },
  { key: 'biharsharif', tokens: ['biharsharif', 'pawapuri', 'harnaut'] },
  { key: 'nalanda', tokens: ['nalanda'] },
  { key: 'mokama', tokens: ['mokama', 'barh', 'bakhtiyarpur', 'fatuha'] },
  { key: 'samastipur', tokens: ['samastipur', 'dalsinghsarai'] },
  { key: 'rajgir', tokens: ['rajgir'] },
  { key: 'gaya', tokens: ['bodhgaya', 'gaya', 'mahabodhi'] },
  { key: 'nawada', tokens: ['nawada'] },
  { key: 'lakhisarai', tokens: ['lakhisarai', 'sheikhpura'] },
  { key: 'begusarai', tokens: ['begusarai', 'barauni'] },
  { key: 'buxar', tokens: ['buxar', 'dumraon'] },
  { key: 'siwan', tokens: ['siwan'] },
  { key: 'sitamarhi', tokens: ['sitamarhi', 'sheohar'] },
  { key: 'darbhanga', tokens: ['darbhanga', 'laheriasarai'] },
  { key: 'aurangabadbihar', tokens: ['aurangabadbihar', 'daudnagar'] },
  { key: 'gopalganj', tokens: ['gopalganj'] },
  { key: 'motihari', tokens: ['motihari', 'eastchamparan', 'champaran'] },
  { key: 'sasaram', tokens: ['sasaram', 'rohtas', 'dehrionsone', 'dehri', 'bhabua', 'kaimur'] },
  { key: 'jamui', tokens: ['jamui'] },
  { key: 'khagaria', tokens: ['khagaria'] },
  { key: 'madhubani', tokens: ['madhubani', 'jhanjharpur', 'jaynagar'] },
  { key: 'munger', tokens: ['munger', 'jamalpur'] },
  { key: 'bettiah', tokens: ['bettiah', 'westchamparan', 'bagaha'] },
  { key: 'raxaul', tokens: ['raxaul'] },
  { key: 'saharsa', tokens: ['saharsa'] },
  { key: 'supaul', tokens: ['supaul'] },
  { key: 'madhepura', tokens: ['madhepura'] },
  { key: 'bhagalpur', tokens: ['bhagalpur', 'kahalgaon', 'naugachia', 'sultanganj'] },
  { key: 'katihar', tokens: ['katihar'] },
  { key: 'purnia', tokens: ['purnia', 'purnea'] },
  { key: 'araria', tokens: ['araria', 'forbesganj'] },
  { key: 'kishanganj', tokens: ['kishanganj'] },
  { key: 'ranchi', tokens: ['ranchi', 'birsamunda', 'hatia', 'doranda'] },
  { key: 'deoghar', tokens: ['deoghar', 'baidyanathdham', 'jasidih', 'madhupur'] },
  { key: 'dhanbad', tokens: ['dhanbad', 'jharia', 'katras', 'gomoh'] },
  { key: 'jamshedpur', tokens: ['jamshedpur', 'tatanagar', 'sakchi', 'bistupur', 'adityapur'] },
  { key: 'bokaro', tokens: ['bokaro', 'bokarosteelcity', 'chas', 'phusro', 'bermo'] },
  { key: 'hazaribagh', tokens: ['hazaribagh', 'barhi'] },
  { key: 'giridih', tokens: ['giridih', 'parasnath', 'shikharji', 'isri'] },
  { key: 'ramgarh', tokens: ['ramgarhjharkhand', 'ramgarh', 'patratu'] },
  { key: 'daltonganj', tokens: ['medininagar', 'daltonganj', 'palamu', 'garhwa', 'latehar'] },
  { key: 'dumka', tokens: ['dumka', 'basukinath', 'jamtara'] },
  { key: 'koderma', tokens: ['koderma', 'jhumritelaiya'] },
  { key: 'chatra', tokens: ['chatra'] },
  { key: 'chaibasa', tokens: ['chaibasa', 'chakradharpur', 'saraikela'] },
  { key: 'gumla', tokens: ['gumla', 'simdega', 'khunti'] },
  { key: 'lohardaga', tokens: ['lohardaga'] }
];

/**
 * Predefined Fixed Route-Rate Table for Bihar & Jharkhand Regional Pricing Engine.
 * Calibrated against PatnaGo & RP Shakti local competitor benchmarks so every route
 * automatically beats local competitor market rates by strictly ₹150 to ₹200.
 */
export const BIHAR_JHARKHAND_FIXED_ROUTES: Record<string, RegionalFixedRouteEntry> = {
  'patna-danapur': {
    routeKey: 'patna-danapur',
    corridorName: 'Patna ↔ Danapur Local-Intercity Corridor',
    km: 14,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Urban Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 150,
    rates: { hatchback: 549, sedan: 599, exec_sedan: 699, suv: 799, innova: 999, tempo: 1499 }
  },
  'patna-sonepur': {
    routeKey: 'patna-sonepur',
    corridorName: 'Patna ↔ Sonepur (JP Setu Corridor)',
    km: 25,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Ganga Bridge Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 160,
    rates: { hatchback: 680, sedan: 740, exec_sedan: 860, suv: 999, innova: 1250, tempo: 1799 }
  },
  'patna-hajipur': {
    routeKey: 'patna-hajipur',
    corridorName: 'Patna ↔ Hajipur (MG Setu / JP Setu Corridor)',
    km: 27,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 699, sedan: 780, exec_sedan: 899, suv: 1050, innova: 1299, tempo: 1850 }
  },
  'patna-bihta': {
    routeKey: 'patna-bihta',
    corridorName: 'Patna ↔ Bihta / IIT Patna Corridor',
    km: 32,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 160,
    rates: { hatchback: 760, sedan: 840, exec_sedan: 960, suv: 1120, innova: 1399, tempo: 1950 }
  },
  'patna-jehanabad': {
    routeKey: 'patna-jehanabad',
    corridorName: 'Patna ↔ Jehanabad (NH-22 Corridor)',
    km: 52,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Intra-State Bihar Corridor (₹0 State Border Tax · Toll Extra As Per Actuals)',
    marketBeat: 170,
    rates: { hatchback: 980, sedan: 1080, exec_sedan: 1220, suv: 1420, innova: 1780, tempo: 2450 }
  },
  'patna-ara': {
    routeKey: 'patna-ara',
    corridorName: 'Patna ↔ Ara / Bhojpur (Koilwar Corridor)',
    km: 55,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 180,
    rates: { hatchback: 1020, sedan: 1120, exec_sedan: 1280, suv: 1480, innova: 1850, tempo: 2550 }
  },
  'patna-chhapra': {
    routeKey: 'patna-chhapra',
    corridorName: 'Patna ↔ Chhapra / Saran (JP Setu Highway)',
    km: 72,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 180,
    rates: { hatchback: 1240, sedan: 1370, exec_sedan: 1550, suv: 1790, innova: 2250, tempo: 3050 }
  },
  'patna-muzaffarpur': {
    routeKey: 'patna-muzaffarpur',
    corridorName: 'Patna ↔ Muzaffarpur (NH-22 Fixed Corridor)',
    km: 74,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-22 Corridor (₹0 State Tax · 1 NHAI Toll Plaza Extra)',
    marketBeat: 180,
    rates: { hatchback: 1250, sedan: 1420, exec_sedan: 1599, suv: 1850, innova: 2299, tempo: 3150 }
  },
  'patna-biharsharif': {
    routeKey: 'patna-biharsharif',
    corridorName: 'Patna ↔ Bihar Sharif (NH-20 Bakhtiyarpur Four-Lane)',
    km: 75,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-20 Corridor (₹0 State Tax · 1 NHAI Toll Plaza Extra)',
    marketBeat: 180,
    rates: { hatchback: 1260, sedan: 1420, exec_sedan: 1599, suv: 1850, innova: 2299, tempo: 3150 }
  },
  'patna-nalanda': {
    routeKey: 'patna-nalanda',
    corridorName: 'Patna ↔ Nalanda University Corridor',
    km: 88,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 180,
    rates: { hatchback: 1420, sedan: 1570, exec_sedan: 1780, suv: 2050, innova: 2550, tempo: 3450 }
  },
  'patna-mokama': {
    routeKey: 'patna-mokama',
    corridorName: 'Patna ↔ Barh / Mokama (NH-31 Four-Lane)',
    km: 92,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-31 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 180,
    rates: { hatchback: 1460, sedan: 1620, exec_sedan: 1820, suv: 2120, innova: 2620, tempo: 3550 }
  },
  'patna-samastipur': {
    routeKey: 'patna-samastipur',
    corridorName: 'Patna ↔ Samastipur Regional Corridor',
    km: 95,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · Toll Extra As Per Actuals)',
    marketBeat: 180,
    rates: { hatchback: 1499, sedan: 1670, exec_sedan: 1880, suv: 2199, innova: 2699, tempo: 3650 }
  },
  'patna-rajgir': {
    routeKey: 'patna-rajgir',
    corridorName: 'Patna ↔ Rajgir (Glass Bridge / Tourist Corridor)',
    km: 102,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-20 Corridor (₹0 State Tax · 1 NHAI Toll Plaza Extra)',
    marketBeat: 190,
    rates: { hatchback: 1590, sedan: 1760, exec_sedan: 1990, suv: 2299, innova: 2850, tempo: 3850 }
  },
  'patna-gaya': {
    routeKey: 'patna-gaya',
    corridorName: 'Patna ↔ Gaya & Bodh Gaya (NH-22 Fixed Corridor)',
    km: 105,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-22 Corridor (₹0 State Tax · 1 NHAI Toll Plaza Extra)',
    marketBeat: 190,
    rates: { hatchback: 1650, sedan: 1810, exec_sedan: 2050, suv: 2380, innova: 2950, tempo: 3950 }
  },
  'patna-nawada': {
    routeKey: 'patna-nawada',
    corridorName: 'Patna ↔ Nawada (NH-20 Fixed Corridor)',
    km: 112,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1740, sedan: 1910, exec_sedan: 2160, suv: 2499, innova: 3099, tempo: 4150 }
  },
  'patna-lakhisarai': {
    routeKey: 'patna-lakhisarai',
    corridorName: 'Patna ↔ Lakhisarai / Sheikhpura Corridor',
    km: 122,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1880, sedan: 2060, exec_sedan: 2320, suv: 2680, innova: 3320, tempo: 4450 }
  },
  'patna-begusarai': {
    routeKey: 'patna-begusarai',
    corridorName: 'Patna ↔ Begusarai / Barauni (Simaria Setu Corridor)',
    km: 125,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1920, sedan: 2110, exec_sedan: 2380, suv: 2750, innova: 3399, tempo: 4550 }
  },
  'patna-buxar': {
    routeKey: 'patna-buxar',
    corridorName: 'Patna ↔ Buxar (NH-922 Four-Lane Expressway)',
    km: 125,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-922 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1920, sedan: 2110, exec_sedan: 2380, suv: 2750, innova: 3399, tempo: 4550 }
  },
  'patna-siwan': {
    routeKey: 'patna-siwan',
    corridorName: 'Patna ↔ Siwan Regional Corridor',
    km: 132,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · Toll Extra As Per Actuals)',
    marketBeat: 190,
    rates: { hatchback: 1999, sedan: 2210, exec_sedan: 2490, suv: 2880, innova: 3550, tempo: 4750 }
  },
  'patna-sitamarhi': {
    routeKey: 'patna-sitamarhi',
    corridorName: 'Patna ↔ Sitamarhi (Janaki Mandir Corridor)',
    km: 135,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2050, sedan: 2260, exec_sedan: 2550, suv: 2950, innova: 3650, tempo: 4850 }
  },
  'patna-darbhanga': {
    routeKey: 'patna-darbhanga',
    corridorName: 'Patna ↔ Darbhanga / Mithila (NH-22 + NH-27 Fixed Corridor)',
    km: 138,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · 2 NHAI Toll Plazas Extra)',
    marketBeat: 200,
    rates: { hatchback: 1999, sedan: 2299, exec_sedan: 2599, suv: 2999, innova: 3699, tempo: 4950 }
  },
  'patna-aurangabadbihar': {
    routeKey: 'patna-aurangabadbihar',
    corridorName: 'Patna ↔ Aurangabad (Bihar) Corridor',
    km: 145,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2140, sedan: 2360, exec_sedan: 2660, suv: 3080, innova: 3799, tempo: 5099 }
  },
  'patna-gopalganj': {
    routeKey: 'patna-gopalganj',
    corridorName: 'Patna ↔ Gopalganj Highway Corridor',
    km: 150,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2220, sedan: 2460, exec_sedan: 2780, suv: 3199, innova: 3950, tempo: 5250 }
  },
  'patna-motihari': {
    routeKey: 'patna-motihari',
    corridorName: 'Patna ↔ Motihari (East Champaran Corridor)',
    km: 152,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2250, sedan: 2490, exec_sedan: 2810, suv: 3240, innova: 3999, tempo: 5320 }
  },
  'patna-sasaram': {
    routeKey: 'patna-sasaram',
    corridorName: 'Patna ↔ Sasaram / Dehri-on-Sone Corridor',
    km: 156,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2310, sedan: 2550, exec_sedan: 2880, suv: 3320, innova: 4099, tempo: 5450 }
  },
  'patna-jamui': {
    routeKey: 'patna-jamui',
    corridorName: 'Patna ↔ Jamui Highway Corridor',
    km: 162,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2399, sedan: 2650, exec_sedan: 2990, suv: 3450, innova: 4250, tempo: 5650 }
  },
  'patna-khagaria': {
    routeKey: 'patna-khagaria',
    corridorName: 'Patna ↔ Khagaria (NH-31 Corridor)',
    km: 165,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-31 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2440, sedan: 2690, exec_sedan: 3040, suv: 3499, innova: 4320, tempo: 5750 }
  },
  'patna-madhubani': {
    routeKey: 'patna-madhubani',
    corridorName: 'Patna ↔ Madhubani / Jhanjharpur (NH-27 Corridor)',
    km: 172,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2520, sedan: 2790, exec_sedan: 3150, suv: 3640, innova: 4490, tempo: 5950 }
  },
  'patna-munger': {
    routeKey: 'patna-munger',
    corridorName: 'Patna ↔ Munger / Jamalpur Corridor',
    km: 180,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2620, sedan: 2900, exec_sedan: 3280, suv: 3780, innova: 4650, tempo: 6190 }
  },
  'patna-bettiah': {
    routeKey: 'patna-bettiah',
    corridorName: 'Patna ↔ Bettiah (West Champaran Corridor)',
    km: 195,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2850, sedan: 3150, exec_sedan: 3550, suv: 4099, innova: 5050, tempo: 6690 }
  },
  'patna-raxaul': {
    routeKey: 'patna-raxaul',
    corridorName: 'Patna ↔ Raxaul (Indo-Nepal Border Corridor)',
    km: 205,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 2990, sedan: 3300, exec_sedan: 3720, suv: 4290, innova: 5290, tempo: 6990 }
  },
  'patna-saharsa': {
    routeKey: 'patna-saharsa',
    corridorName: 'Patna ↔ Saharsa (Kosi Regional Corridor)',
    km: 215,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 3120, sedan: 3450, exec_sedan: 3890, suv: 4490, innova: 5520, tempo: 7290 }
  },
  'patna-supaul': {
    routeKey: 'patna-supaul',
    corridorName: 'Patna ↔ Supaul (Kosi Mahasetu Corridor)',
    km: 225,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 3250, sedan: 3600, exec_sedan: 4060, suv: 4680, innova: 5760, tempo: 7590 }
  },
  'patna-madhepura': {
    routeKey: 'patna-madhepura',
    corridorName: 'Patna ↔ Madhepura Regional Corridor',
    km: 230,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 3320, sedan: 3680, exec_sedan: 4150, suv: 4790, innova: 5890, tempo: 7750 }
  },
  'patna-bhagalpur': {
    routeKey: 'patna-bhagalpur',
    corridorName: 'Patna ↔ Bhagalpur (Silk City Fixed Corridor)',
    km: 235,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 3390, sedan: 3750, exec_sedan: 4240, suv: 4890, innova: 5999, tempo: 7890 }
  },
  'patna-hazaribagh': {
    routeKey: 'patna-hazaribagh',
    corridorName: 'Patna ↔ Hazaribagh (Bihar–Jharkhand NH-20 Corridor)',
    km: 235,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 3420, sedan: 3790, exec_sedan: 4280, suv: 4940, innova: 6050, tempo: 7950 }
  },
  'patna-deoghar': {
    routeKey: 'patna-deoghar',
    corridorName: 'Patna ↔ Deoghar / Baidyanath Dham Corridor',
    km: 255,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Pilgrimage Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 3660, sedan: 4050, exec_sedan: 4580, suv: 5280, innova: 6490, tempo: 8550 }
  },
  'patna-katihar': {
    routeKey: 'patna-katihar',
    corridorName: 'Patna ↔ Katihar (Seemanchal NH-31 Corridor)',
    km: 295,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-31 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 4199, sedan: 4650, exec_sedan: 5250, suv: 6050, innova: 7450, tempo: 9790 }
  },
  'patna-purnia': {
    routeKey: 'patna-purnia',
    corridorName: 'Patna ↔ Purnia (Seemanchal Express Corridor)',
    km: 305,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 4320, sedan: 4790, exec_sedan: 5390, suv: 6240, innova: 7680, tempo: 10090 }
  },
  'patna-dhanbad': {
    routeKey: 'patna-dhanbad',
    corridorName: 'Patna ↔ Dhanbad (Bihar–Jharkhand GT Road Corridor)',
    km: 310,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 4420, sedan: 4900, exec_sedan: 5520, suv: 6380, innova: 7850, tempo: 10290 }
  },
  'patna-bokaro': {
    routeKey: 'patna-bokaro',
    corridorName: 'Patna ↔ Bokaro Steel City Corridor',
    km: 315,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 4490, sedan: 4980, exec_sedan: 5620, suv: 6490, innova: 7980, tempo: 10450 }
  },
  'patna-araria': {
    routeKey: 'patna-araria',
    corridorName: 'Patna ↔ Araria / Forbesganj (NH-27 Corridor)',
    km: 315,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 4460, sedan: 4950, exec_sedan: 5580, suv: 6440, innova: 7920, tempo: 10390 }
  },
  'patna-ranchi': {
    routeKey: 'patna-ranchi',
    corridorName: 'Patna ↔ Ranchi (Capital-to-Capital NH-20 Corridor)',
    km: 325,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 4650, sedan: 5150, exec_sedan: 5790, suv: 6690, innova: 8250, tempo: 10850 }
  },
  'patna-kishanganj': {
    routeKey: 'patna-kishanganj',
    corridorName: 'Patna ↔ Kishanganj (NH-27 East-West Corridor)',
    km: 375,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 5320, sedan: 5900, exec_sedan: 6650, suv: 7680, innova: 9450, tempo: 12390 }
  },
  'patna-jamshedpur': {
    routeKey: 'patna-jamshedpur',
    corridorName: 'Patna ↔ Jamshedpur / Tatanagar Corridor',
    km: 445,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 6280, sedan: 6950, exec_sedan: 7850, suv: 9050, innova: 11120, tempo: 14590 }
  },
  'hajipur-muzaffarpur': {
    routeKey: 'hajipur-muzaffarpur',
    corridorName: 'Hajipur ↔ Muzaffarpur (NH-22 Four-Lane)',
    km: 54,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-22 Corridor (₹0 State Tax · 1 NHAI Toll Plaza Extra)',
    marketBeat: 170,
    rates: { hatchback: 980, sedan: 1080, exec_sedan: 1220, suv: 1420, innova: 1760, tempo: 2420 }
  },
  'hajipur-darbhanga': {
    routeKey: 'hajipur-darbhanga',
    corridorName: 'Hajipur ↔ Darbhanga Corridor',
    km: 115,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1780, sedan: 1960, exec_sedan: 2210, suv: 2560, innova: 3160, tempo: 4250 }
  },
  'muzaffarpur-samastipur': {
    routeKey: 'muzaffarpur-samastipur',
    corridorName: 'Muzaffarpur ↔ Samastipur (NH-28 Corridor)',
    km: 55,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 999, sedan: 1110, exec_sedan: 1250, suv: 1450, innova: 1790, tempo: 2480 }
  },
  'muzaffarpur-sitamarhi': {
    routeKey: 'muzaffarpur-sitamarhi',
    corridorName: 'Muzaffarpur ↔ Sitamarhi (NH-22 Corridor)',
    km: 62,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State Corridor (₹0 State Tax · Toll Extra As Per Actuals)',
    marketBeat: 170,
    rates: { hatchback: 1090, sedan: 1210, exec_sedan: 1360, suv: 1580, innova: 1950, tempo: 2680 }
  },
  'muzaffarpur-darbhanga': {
    routeKey: 'muzaffarpur-darbhanga',
    corridorName: 'Muzaffarpur ↔ Darbhanga (NH-27 East-West Four-Lane)',
    km: 68,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · 1 NHAI Toll Plaza Extra)',
    marketBeat: 170,
    rates: { hatchback: 1150, sedan: 1280, exec_sedan: 1440, suv: 1660, innova: 2060, tempo: 2820 }
  },
  'muzaffarpur-motihari': {
    routeKey: 'muzaffarpur-motihari',
    corridorName: 'Muzaffarpur ↔ Motihari (NH-27 Corridor)',
    km: 82,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Bihar Intra-State NH-27 Corridor (₹0 State Tax · NHAI FASTag Toll Extra)',
    marketBeat: 180,
    rates: { hatchback: 1350, sedan: 1499, exec_sedan: 1690, suv: 1950, innova: 2410, tempo: 3280 }
  },
  'darbhanga-madhubani': {
    routeKey: 'darbhanga-madhubani',
    corridorName: 'Darbhanga ↔ Madhubani Mithila Corridor',
    km: 36,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Mithila Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 160,
    rates: { hatchback: 799, sedan: 890, exec_sedan: 999, suv: 1160, innova: 1450, tempo: 1999 }
  },
  'darbhanga-samastipur': {
    routeKey: 'darbhanga-samastipur',
    corridorName: 'Darbhanga ↔ Samastipur Corridor',
    km: 42,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 160,
    rates: { hatchback: 860, sedan: 960, exec_sedan: 1080, suv: 1250, innova: 1560, tempo: 2150 }
  },
  'gaya-rajgir': {
    routeKey: 'gaya-rajgir',
    corridorName: 'Gaya / Bodh Gaya ↔ Rajgir Buddhist Circuit',
    km: 65,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Buddhist Circuit Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 1120, sedan: 1250, exec_sedan: 1410, suv: 1630, innova: 2020, tempo: 2760 }
  },
  'gaya-nalanda': {
    routeKey: 'gaya-nalanda',
    corridorName: 'Gaya / Bodh Gaya ↔ Nalanda Corridor',
    km: 78,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Heritage Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 180,
    rates: { hatchback: 1299, sedan: 1440, exec_sedan: 1620, suv: 1880, innova: 2320, tempo: 3180 }
  },
  'gaya-deoghar': {
    routeKey: 'gaya-deoghar',
    corridorName: 'Gaya ↔ Deoghar / Baidyanath Dham Corridor',
    km: 210,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 3060, sedan: 3400, exec_sedan: 3840, suv: 4420, innova: 5450, tempo: 7190 }
  },
  'gaya-ranchi': {
    routeKey: 'gaya-ranchi',
    corridorName: 'Gaya ↔ Ranchi (NH-19 + NH-20 Corridor)',
    km: 220,
    tollRule: 'inter_state_border',
    tollPolicyNote: 'Bihar–Jharkhand Inter-State Corridor (FASTag Toll Extra · State Tax Included)',
    marketBeat: 200,
    rates: { hatchback: 3199, sedan: 3550, exec_sedan: 3990, suv: 4620, innova: 5690, tempo: 7490 }
  },
  'ranchi-ramgarh': {
    routeKey: 'ranchi-ramgarh',
    corridorName: 'Ranchi ↔ Ramgarh / Patratu Valley Corridor',
    km: 46,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · Toll Extra As Per Actuals)',
    marketBeat: 170,
    rates: { hatchback: 880, sedan: 980, exec_sedan: 1110, suv: 1280, innova: 1590, tempo: 2190 }
  },
  'ranchi-hazaribagh': {
    routeKey: 'ranchi-hazaribagh',
    corridorName: 'Ranchi ↔ Hazaribagh (NH-20 Four-Lane Corridor)',
    km: 93,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State NH-20 Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 180,
    rates: { hatchback: 1499, sedan: 1670, exec_sedan: 1880, suv: 2180, innova: 2690, tempo: 3650 }
  },
  'ranchi-bokaro': {
    routeKey: 'ranchi-bokaro',
    corridorName: 'Ranchi ↔ Bokaro Steel City Fixed Corridor',
    km: 112,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1760, sedan: 1960, exec_sedan: 2210, suv: 2560, innova: 3150, tempo: 4250 }
  },
  'ranchi-jamshedpur': {
    routeKey: 'ranchi-jamshedpur',
    corridorName: 'Ranchi ↔ Jamshedpur / Tatanagar (NH-33 Four-Lane)',
    km: 130,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State NH-33 Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1999, sedan: 2199, exec_sedan: 2480, suv: 2860, innova: 3520, tempo: 4750 }
  },
  'ranchi-dhanbad': {
    routeKey: 'ranchi-dhanbad',
    corridorName: 'Ranchi ↔ Dhanbad Coal Capital Fixed Corridor',
    km: 150,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2250, sedan: 2499, exec_sedan: 2820, suv: 3250, innova: 3999, tempo: 5350 }
  },
  'ranchi-daltonganj': {
    routeKey: 'ranchi-daltonganj',
    corridorName: 'Ranchi ↔ Daltonganj / Medininagar (Palamu Corridor)',
    km: 172,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · Toll Extra As Per Actuals)',
    marketBeat: 190,
    rates: { hatchback: 2520, sedan: 2799, exec_sedan: 3160, suv: 3650, innova: 4490, tempo: 5950 }
  },
  'ranchi-giridih': {
    routeKey: 'ranchi-giridih',
    corridorName: 'Ranchi ↔ Giridih / Parasnath Shikharji Corridor',
    km: 185,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2699, sedan: 2999, exec_sedan: 3380, suv: 3899, innova: 4799, tempo: 6350 }
  },
  'ranchi-deoghar': {
    routeKey: 'ranchi-deoghar',
    corridorName: 'Ranchi ↔ Deoghar / Baidyanath Dham Fixed Corridor',
    km: 250,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 3590, sedan: 3990, exec_sedan: 4490, suv: 5190, innova: 6390, tempo: 8390 }
  },
  'ranchi-dumka': {
    routeKey: 'ranchi-dumka',
    corridorName: 'Ranchi ↔ Dumka / Basukinath Corridor',
    km: 285,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 200,
    rates: { hatchback: 4050, sedan: 4490, exec_sedan: 5060, suv: 5850, innova: 7190, tempo: 9450 }
  },
  'dhanbad-bokaro': {
    routeKey: 'dhanbad-bokaro',
    corridorName: 'Dhanbad ↔ Bokaro Steel City Twin-City Corridor',
    km: 44,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 850, sedan: 950, exec_sedan: 1080, suv: 1240, innova: 1540, tempo: 2120 }
  },
  'dhanbad-giridih': {
    routeKey: 'dhanbad-giridih',
    corridorName: 'Dhanbad ↔ Giridih / Parasnath Corridor',
    km: 66,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 1150, sedan: 1280, exec_sedan: 1440, suv: 1660, innova: 2060, tempo: 2820 }
  },
  'dhanbad-hazaribagh': {
    routeKey: 'dhanbad-hazaribagh',
    corridorName: 'Dhanbad ↔ Hazaribagh (NH-19 GT Road Corridor)',
    km: 125,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State GT Road Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 1910, sedan: 2110, exec_sedan: 2380, suv: 2750, innova: 3390, tempo: 4550 }
  },
  'dhanbad-deoghar': {
    routeKey: 'dhanbad-deoghar',
    corridorName: 'Dhanbad ↔ Deoghar / Baidyanath Dham Corridor',
    km: 130,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · Toll Extra As Per Actuals)',
    marketBeat: 190,
    rates: { hatchback: 1990, sedan: 2199, exec_sedan: 2480, suv: 2860, innova: 3520, tempo: 4750 }
  },
  'dhanbad-jamshedpur': {
    routeKey: 'dhanbad-jamshedpur',
    corridorName: 'Dhanbad ↔ Jamshedpur Industrial Corridor',
    km: 145,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2160, sedan: 2399, exec_sedan: 2710, suv: 3120, innova: 3850, tempo: 5150 }
  },
  'bokaro-jamshedpur': {
    routeKey: 'bokaro-jamshedpur',
    corridorName: 'Bokaro ↔ Jamshedpur / Tatanagar Corridor',
    km: 132,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · NHAI Toll Extra)',
    marketBeat: 190,
    rates: { hatchback: 2010, sedan: 2230, exec_sedan: 2520, suv: 2899, innova: 3580, tempo: 4790 }
  },
  'bokaro-deoghar': {
    routeKey: 'bokaro-deoghar',
    corridorName: 'Bokaro ↔ Deoghar / Baidyanath Dham Corridor',
    km: 165,
    tollRule: 'intra_state_nhai',
    tollPolicyNote: 'Jharkhand Intra-State Corridor (₹0 State Border Tax · Toll Extra As Per Actuals)',
    marketBeat: 200,
    rates: { hatchback: 2430, sedan: 2690, exec_sedan: 3040, suv: 3499, innova: 4320, tempo: 5750 }
  },
  'deoghar-dumka': {
    routeKey: 'deoghar-dumka',
    corridorName: 'Deoghar (Baidyanath) ↔ Dumka (Basukinath) Yatra Corridor',
    km: 68,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Baidyanath–Basukinath Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 1150, sedan: 1280, exec_sedan: 1440, suv: 1660, innova: 2060, tempo: 2820 }
  },
  'deoghar-giridih': {
    routeKey: 'deoghar-giridih',
    corridorName: 'Deoghar ↔ Giridih / Parasnath Corridor',
    km: 68,
    tollRule: 'toll_free',
    tollPolicyNote: 'Zero-Toll Regional Corridor (0 Toll Plazas · ₹0 Highway Toll)',
    marketBeat: 170,
    rates: { hatchback: 1150, sedan: 1280, exec_sedan: 1440, suv: 1660, innova: 2060, tempo: 2820 }
  }
};

const NON_BIHAR_JHARKHAND_STATE_TOKENS = new Set([
  'uttarakhand',
  'uttarpradesh',
  'himachalpradesh',
  'maharashtra',
  'rajasthan',
  'haryana',
  'gujarat',
  'karnataka',
  'tamilnadu',
  'madhyapradesh',
  'westbengal',
  'punjab',
  'chandigarh',
  'delhi',
  'newdelhi',
  'ncr',
  'delhincr',
  'jammukashmir',
  'ladakh',
  'telangana',
  'andhrapradesh',
  'kerala',
  'odisha',
  'chhattisgarh',
  'assam',
  'goa'
]);

export function extractRegionalCanonicalCity(locationStr?: string): string | null {
  if (!locationStr) return null;
  const rawParts = locationStr
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (rawParts.length === 0) return null;

  const normalizedParts = rawParts
    .map((p) => p.toLowerCase().replace(/[^a-z]/g, ''))
    .filter(Boolean);
  if (normalizedParts.length === 0) return null;

  // If the location explicitly specifies a non-Bihar/non-Jharkhand state (e.g., Dehradun, Uttarakhand), never match Bihar/Jharkhand
  if (
    normalizedParts.some((p) => NON_BIHAR_JHARKHAND_STATE_TOKENS.has(p)) &&
    !normalizedParts.some((p) => p === 'bihar' || p === 'jharkhand')
  ) {
    return null;
  }

  // 1. Exact comma-segment match
  for (const part of normalizedParts) {
    for (const entry of REGIONAL_CITY_TOKEN_MAP) {
      if (entry.tokens.some((tok) => part === tok)) {
        return entry.key;
      }
    }
  }

  // 2. Exact word-boundary match (prevents 'ara' from matching inside 'uttarakhand', 'varanasi', 'maharashtra', etc.)
  const words = rawParts
    .flatMap((p) => p.toLowerCase().split(/[^a-z]+/))
    .filter(Boolean);
  for (const word of words) {
    for (const entry of REGIONAL_CITY_TOKEN_MAP) {
      if (entry.tokens.some((tok) => word === tok)) {
        return entry.key;
      }
    }
  }

  // 3. Substring match ONLY for distinctive long tokens (>= 6 chars)
  for (const part of normalizedParts) {
    if (part.length < 6 || NON_BIHAR_JHARKHAND_STATE_TOKENS.has(part)) continue;
    for (const entry of REGIONAL_CITY_TOKEN_MAP) {
      if (entry.tokens.some((tok) => tok.length >= 6 && part.includes(tok))) {
        return entry.key;
      }
    }
  }

  return null;
}

export function lookupBiharJharkhandFixedRoute(
  pickupCity?: string,
  dropCity?: string
): RegionalFixedRouteEntry | null {
  if (!pickupCity || !dropCity) return null;
  const cityA = extractRegionalCanonicalCity(pickupCity);
  const cityB = extractRegionalCanonicalCity(dropCity);
  if (!cityA || !cityB || cityA === cityB) return null;

  const directKey = `${cityA}-${cityB}`;
  if (BIHAR_JHARKHAND_FIXED_ROUTES[directKey]) {
    return BIHAR_JHARKHAND_FIXED_ROUTES[directKey];
  }
  const reverseKey = `${cityB}-${cityA}`;
  if (BIHAR_JHARKHAND_FIXED_ROUTES[reverseKey]) {
    return BIHAR_JHARKHAND_FIXED_ROUTES[reverseKey];
  }
  return null;
}

export function isBiharJharkhandRegionalTrip(
  pickupCity?: string,
  dropCity?: string,
  originState?: string,
  destState?: string
): boolean {
  if (
    originState === 'Bihar' ||
    originState === 'Jharkhand' ||
    destState === 'Bihar' ||
    destState === 'Jharkhand'
  ) {
    return true;
  }
  // If both states were explicitly detected and neither is Bihar or Jharkhand, it is NOT a Bihar-Jharkhand regional trip
  if (originState && destState) {
    return false;
  }
  return Boolean(
    extractRegionalCanonicalCity(pickupCity) || extractRegionalCanonicalCity(dropCity)
  );
}

const PUNJAB_TRANSIT_HIMACHAL_CITIES = [
  'manali', 'kullu', 'kasol', 'spiti', 'kangra', 'nagrotabagwan', 'nagrota', 'palampur', 'dharamshala', 'dharmshala', 'dharmshaala', 'dharamsala', 'mcleodganj', 'dalhousie', 'chamba', 'khajjiar', 'mandi'
];

const EXPLICIT_HIGHWAY_STATE_CORRIDORS: Record<string, string[]> = {
  'Delhi|Uttarakhand': ['Delhi', 'Uttar Pradesh', 'Uttarakhand'],
  'Uttarakhand|Delhi': ['Uttarakhand', 'Uttar Pradesh', 'Delhi'],
  'Delhi|Himachal Pradesh': ['Delhi', 'Haryana', 'Himachal Pradesh'],
  'Himachal Pradesh|Delhi': ['Himachal Pradesh', 'Haryana', 'Delhi'],
  'Delhi|Punjab': ['Delhi', 'Haryana', 'Punjab'],
  'Punjab|Delhi': ['Punjab', 'Haryana', 'Delhi'],
  'Delhi|Jammu & Kashmir': ['Delhi', 'Haryana', 'Punjab', 'Jammu & Kashmir'],
  'Jammu & Kashmir|Delhi': ['Jammu & Kashmir', 'Punjab', 'Haryana', 'Delhi'],
  'Delhi|Rajasthan': ['Delhi', 'Haryana', 'Rajasthan'],
  'Rajasthan|Delhi': ['Rajasthan', 'Haryana', 'Delhi'],
  'Delhi|Madhya Pradesh': ['Delhi', 'Uttar Pradesh', 'Madhya Pradesh'],
  'Madhya Pradesh|Delhi': ['Madhya Pradesh', 'Uttar Pradesh', 'Delhi'],
  'Delhi|Bihar': ['Delhi', 'Uttar Pradesh', 'Bihar'],
  'Bihar|Delhi': ['Bihar', 'Uttar Pradesh', 'Delhi'],
  'Haryana|Uttarakhand': ['Haryana', 'Delhi', 'Uttar Pradesh', 'Uttarakhand'],
  'Uttarakhand|Haryana': ['Uttarakhand', 'Uttar Pradesh', 'Delhi', 'Haryana'],
  'Uttar Pradesh|Himachal Pradesh': ['Uttar Pradesh', 'Delhi', 'Haryana', 'Himachal Pradesh'],
  'Himachal Pradesh|Uttar Pradesh': ['Himachal Pradesh', 'Haryana', 'Delhi', 'Uttar Pradesh'],
  'Uttar Pradesh|Punjab': ['Uttar Pradesh', 'Delhi', 'Haryana', 'Punjab'],
  'Punjab|Uttar Pradesh': ['Punjab', 'Haryana', 'Delhi', 'Uttar Pradesh'],
  'Maharashtra|Goa': ['Maharashtra', 'Karnataka', 'Goa'],
  'Goa|Maharashtra': ['Goa', 'Karnataka', 'Maharashtra']
};

const INDIA_STATE_ADJACENCY: Record<string, string[]> = {
  'Delhi': ['Uttar Pradesh', 'Haryana'],
  'Haryana': ['Delhi', 'Punjab', 'Himachal Pradesh', 'Rajasthan', 'Uttar Pradesh'],
  'Punjab': ['Haryana', 'Himachal Pradesh', 'Jammu & Kashmir', 'Rajasthan'],
  'Himachal Pradesh': ['Haryana', 'Punjab', 'Uttarakhand', 'Jammu & Kashmir'],
  'Jammu & Kashmir': ['Punjab', 'Himachal Pradesh'],
  'Uttarakhand': ['Uttar Pradesh', 'Himachal Pradesh'],
  'Uttar Pradesh': ['Delhi', 'Uttarakhand', 'Haryana', 'Rajasthan', 'Madhya Pradesh', 'Bihar', 'Jharkhand', 'Chhattisgarh'],
  'Rajasthan': ['Haryana', 'Punjab', 'Uttar Pradesh', 'Madhya Pradesh', 'Gujarat'],
  'Gujarat': ['Rajasthan', 'Madhya Pradesh', 'Maharashtra', 'Dadra and Nagar Haveli and Daman and Diu'],
  'Dadra and Nagar Haveli and Daman and Diu': ['Gujarat', 'Maharashtra'],
  'Madhya Pradesh': ['Uttar Pradesh', 'Rajasthan', 'Gujarat', 'Maharashtra', 'Chhattisgarh'],
  'Maharashtra': ['Gujarat', 'Dadra and Nagar Haveli and Daman and Diu', 'Madhya Pradesh', 'Chhattisgarh', 'Telangana', 'Karnataka', 'Goa'],
  'Goa': ['Maharashtra', 'Karnataka'],
  'Karnataka': ['Maharashtra', 'Goa', 'Telangana', 'Andhra Pradesh', 'Tamil Nadu', 'Kerala'],
  'Kerala': ['Karnataka', 'Tamil Nadu'],
  'Tamil Nadu': ['Karnataka', 'Kerala', 'Andhra Pradesh', 'Puducherry'],
  'Puducherry': ['Tamil Nadu'],
  'Andhra Pradesh': ['Tamil Nadu', 'Karnataka', 'Telangana', 'Odisha', 'Chhattisgarh'],
  'Telangana': ['Maharashtra', 'Karnataka', 'Andhra Pradesh', 'Chhattisgarh'],
  'Chhattisgarh': ['Madhya Pradesh', 'Uttar Pradesh', 'Jharkhand', 'Odisha', 'Telangana', 'Maharashtra'],
  'Odisha': ['West Bengal', 'Jharkhand', 'Chhattisgarh', 'Andhra Pradesh'],
  'Bihar': ['Uttar Pradesh', 'Jharkhand', 'West Bengal'],
  'Jharkhand': ['Bihar', 'Uttar Pradesh', 'Chhattisgarh', 'Odisha', 'West Bengal'],
  'West Bengal': ['Bihar', 'Jharkhand', 'Odisha', 'Sikkim', 'Assam', 'North East'],
  'Sikkim': ['West Bengal'],
  'Assam': ['West Bengal', 'Tripura', 'Mizoram', 'North East'],
  'Tripura': ['Assam', 'Mizoram'],
  'Mizoram': ['Assam', 'Tripura'],
  'North East': ['West Bengal', 'Assam']
};

const STATE_PERMIT_BASE_RATES_SEDAN: Record<string, { tax: number; desc: string }> = {
  'Uttar Pradesh': { tax: 150, desc: 'UP State Tax' },
  'Rajasthan': { tax: 300, desc: 'Rajasthan State Tax' },
  'Andhra Pradesh': { tax: 250, desc: 'Andhra Pradesh State Tax' },
  'Maharashtra': { tax: 200, desc: 'Maharashtra State Tax' },
  'Gujarat': { tax: 100, desc: 'Gujarat State Tax' },
  'Tamil Nadu': { tax: 100, desc: 'Tamil Nadu State Tax' },
  'Bihar': { tax: 325, desc: 'Bihar State Tax' },
  'Assam': { tax: 250, desc: 'Assam State Tax' },
  'Chhattisgarh': { tax: 160, desc: 'Chhattisgarh State Tax' },
  'Himachal Pradesh': { tax: 250, desc: 'Himachal Pradesh State Tax' },
  'Haryana': { tax: 120, desc: 'Haryana State Tax' },
  'Jharkhand': { tax: 300, desc: 'Jharkhand State Tax' },
  'Karnataka': { tax: 100, desc: 'Karnataka State Tax' },
  'Kerala': { tax: 250, desc: 'Kerala State Tax' },
  'Madhya Pradesh': { tax: 283, desc: 'Madhya Pradesh State Tax' },
  'Mizoram': { tax: 250, desc: 'Mizoram State Tax' },
  'Odisha': { tax: 475, desc: 'Odisha State Tax' },
  'Punjab': { tax: 200, desc: 'Punjab State Tax' },
  'Puducherry': { tax: 230, desc: 'Puducherry State Tax' },
  'Sikkim': { tax: 250, desc: 'Sikkim State Tax' },
  'Tripura': { tax: 250, desc: 'Tripura State Tax' },
  'Telangana': { tax: 350, desc: 'Telangana State Tax' },
  'Dadra and Nagar Haveli and Daman and Diu': { tax: 100, desc: 'Dadra & Nagar Haveli and Daman & Diu Tax' },
  'Uttarakhand': { tax: 290, desc: 'Uttarakhand State Tax' },
  'West Bengal': { tax: 800, desc: 'West Bengal State Tax' },
  'Delhi': { tax: 100, desc: 'Delhi MCD Entry Toll' },
  'Goa': { tax: 280, desc: 'Goa State Tax' },
  'Jammu & Kashmir': { tax: 280, desc: 'J&K State Tax' },
  'North East': { tax: 250, desc: 'North-East State Tax' }
};

function normalizeRouteToken(str?: string): string {
  return (str || '').toLowerCase().replace(/[^a-z]/g, '');
}

export function isLocationInHillArea(locationStr?: string): boolean {
  if (!locationStr) return false;
  const norm = normalizeRouteToken(locationStr);
  if (!norm) return false;
  return HILL_STATION_KEYWORDS.some((kw) => norm.includes(kw));
}

export function isLocationInDeepMountain(locationStr?: string): boolean {
  if (!locationStr) return false;
  const norm = normalizeRouteToken(locationStr);
  if (!norm) return false;
  return DEEP_MOUNTAIN_HILL_KEYWORDS.some((kw) => norm.includes(kw));
}

export function isLocationFoothillGateway(locationStr?: string): boolean {
  if (!locationStr) return false;
  const norm = normalizeRouteToken(locationStr);
  if (!norm) return false;
  return FOOTHILL_GATEWAY_KEYWORDS.some((kw) => norm.includes(kw));
}

export function isDailyRouteCity(locationStr?: string): boolean {
  if (!locationStr) return true;
  const norm = normalizeRouteToken(locationStr);
  if (!norm) return true;
  if (isLocationInHillArea(locationStr)) return false;
  return DAILY_ROUTE_HUB_KEYWORDS.some((kw) => norm.includes(kw));
}

/**
 * Parses a pickup time string (e.g., "07:00 AM", "03:00 PM", "18:00") into fractional hours (0 - 23.99)
 */
export function parsePickupHourOfDay(pickupTime?: string): number {
  const raw = (pickupTime || '').trim().toUpperCase();
  if (!raw) return 7.0;

  const amPmMatch = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (amPmMatch) {
    let hr = parseInt(amPmMatch[1], 10);
    const min = parseInt(amPmMatch[2], 10) || 0;
    const period = amPmMatch[3];
    if (period === 'PM' && hr < 12) hr += 12;
    if (period === 'AM' && hr === 12) hr = 0;
    return hr + min / 60;
  }

  const h24Match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (h24Match) {
    const hr = parseInt(h24Match[1], 10);
    const min = parseInt(h24Match[2], 10) || 0;
    if (hr >= 0 && hr < 24) return hr + min / 60;
  }

  return 7.0;
}

/**
 * Formats fractional hour of day (can exceed 24 for next-day arrival) into "HH:MM AM/PM"
 */
export function formatHourOfDay(fractionalHour: number): string {
  const totalMinutes = Math.round(((fractionalHour % 24) + 24) % 24 * 60);
  const h24 = Math.floor(totalMinutes / 60) % 24;
  const mins = totalMinutes % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const padH = String(h12).padStart(2, '0');
  const padM = String(mins).padStart(2, '0');
  const nextDaySuffix = fractionalHour >= 24 ? ' (+1 Day)' : '';
  return `${padH}:${padM} ${period}${nextDaySuffix}`;
}

/**
 * Computes Pickup Timing, Drop Timing (Estimated Arrival Time at Drop Location), and Lead-Time Pricing:
 * - Realistic highway speed: 55 km/h plains, 44 km/h one-end hill (half highway + half hill), 32 km/h hill-to-hill.
 * - Night Pickup only triggers for late-night/dawn pickups (10:30 PM to 05:30 AM).
 * - Late Night Drop only triggers if the cab arrives at a Hill Drop after 09:30 PM (21.5) or Plains Drop after 11:00 PM (23.0).
 *   (e.g., 3:00 PM pickup from Dharamshala to Amritsar 200 km arrives at ~07:45 PM in Amritsar -> 0 night surcharge!)
 */
export function computeLeadTimePricing(
  pickupDate?: string,
  pickupTime?: string,
  distanceKm = 230,
  isHillRoute = false,
  hillTier: 'none' | 'foothill_gateway' | 'one_end_hill' | 'both_hills' = 'none',
  dropIsHill = false
): {
  leadTimeTier: 'same_day' | 'tomorrow' | 'advance';
  leadTimeMultiplier: number;
  leadTimeLabel: string;
  estimatedDropTime: string;
  isLateNightDrop: boolean;
  isEarlyOrNightPickup: boolean;
  timingAllowance: number;
} {
  const pickupHour = parsePickupHourOfDay(pickupTime);
  const avgSpeedKmph =
    hillTier === 'both_hills'
      ? 32
      : hillTier === 'one_end_hill' || isHillRoute
      ? 44
      : 55;
  const estimatedDriveHours = Math.max(1.0, distanceKm / avgSpeedKmph + 0.25);
  const arrivalHourContinuous = pickupHour + estimatedDriveHours;
  const arrivalHourOfDay = ((arrivalHourContinuous % 24) + 24) % 24;
  const estimatedDropTime = formatHourOfDay(arrivalHourContinuous);

  // Night / Early Dawn Pickup: 10:30 PM (22.5) to 5:30 AM (5.5)
  const isEarlyOrNightPickup = pickupHour >= 22.5 || pickupHour <= 5.5;

  // Late Night Drop: Only when dropping in Hills after 9:30 PM (21.5) or dropping in Plains after 11:00 PM (23.0)
  const isLateNightDrop = dropIsHill
    ? arrivalHourContinuous >= 21.5 || arrivalHourOfDay <= 4.5
    : arrivalHourContinuous >= 23.0 || arrivalHourOfDay <= 4.5;

  let timingBonusFactor = 0;
  let timingAllowance = 0;

  // Keep Night & Driver charges included in standard one-way/outstation fares (matching CabBazar's Included policy)
  try {
    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const cleanPickup = (pickupDate || '').trim().slice(0, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanPickup)) {
      return {
        leadTimeTier: 'tomorrow',
        leadTimeMultiplier: 1.0,
        leadTimeLabel: isLateNightDrop
          ? `Late Drop (${estimatedDropTime})`
          : isEarlyOrNightPickup
          ? 'Night/Dawn Pickup Slot'
          : 'Standard Rate',
        estimatedDropTime,
        isLateNightDrop,
        isEarlyOrNightPickup,
        timingAllowance
      };
    }

    const pickupMs = Date.parse(`${cleanPickup}T00:00:00Z`);
    const todayMs = Date.parse(`${todayIST}T00:00:00Z`);
    if (!Number.isFinite(pickupMs) || !Number.isFinite(todayMs)) {
      return {
        leadTimeTier: 'tomorrow',
        leadTimeMultiplier: 1.0,
        leadTimeLabel: 'Standard Rate',
        estimatedDropTime,
        isLateNightDrop,
        isEarlyOrNightPickup,
        timingAllowance
      };
    }

    const daysAhead = Math.round((pickupMs - todayMs) / 86400000);
    if (daysAhead <= 0) {
      return {
        leadTimeTier: 'same_day',
        leadTimeMultiplier: Number((1.0 + timingBonusFactor).toFixed(2)),
        leadTimeLabel: 'Same-Day Assured Rate',
        estimatedDropTime,
        isLateNightDrop,
        isEarlyOrNightPickup,
        timingAllowance
      };
    }
    if (daysAhead === 1) {
      return {
        leadTimeTier: 'tomorrow',
        leadTimeMultiplier: Number((1.0 + timingBonusFactor).toFixed(2)),
        leadTimeLabel: 'Next-Day Assured Rate',
        estimatedDropTime,
        isLateNightDrop,
        isEarlyOrNightPickup,
        timingAllowance
      };
    }
    return {
      leadTimeTier: 'advance',
      leadTimeMultiplier: Number((1.0 + timingBonusFactor).toFixed(2)),
      leadTimeLabel: 'Advance Assured Rate',
      estimatedDropTime,
      isLateNightDrop,
      isEarlyOrNightPickup,
      timingAllowance
    };
  } catch {
    return {
      leadTimeTier: 'tomorrow',
      leadTimeMultiplier: 1.0,
      leadTimeLabel: 'Standard Rate',
      estimatedDropTime,
      isLateNightDrop,
      isEarlyOrNightPickup,
      timingAllowance
    };
  }
}

/**
 * Computes Hill Station & Mountain Terrain Pricing (Calibrated ₹150–₹200 below CabBazar):
 * - Example: Dharamshala to Amritsar Airport (200 km, Deep Hill Pickup to Plains):
 *   11.2 * 1.32 = ₹14.8/km -> 200 * 14.8 (₹2,960) + ₹420 hill + ₹420 bata + 5% GST = ₹3,990 (CabBazar is ₹4,200!)
 * - Both Pickup & Drop in Hills (e.g. Rudraprayag to Nainital 223 km): 1.36x
 * - One End in Deep Mountain Hills: 1.32x (Hill Pickup) / 1.24x (Hill Drop)
 * - One End in Standard Hill Station: 1.24x (Hill Pickup) / 1.20x (Hill Drop)
 * - Foothill Gateway Corridor (Dehradun, Haridwar, Haldwani, Kathgodam, Corbett, Pathankot): 1.06x
 */
export function getHillAreaPerKmRate(
  cabId: CabCategoryId,
  pickupIsHill: boolean,
  dropIsHill: boolean
): number {
  // All-India Hill Area Per-KM Rule:
  // - If Pickup is from any Hill Area in India -> Base ₹16/km
  // - If Drop is in any Hill Area in India (and Pickup is Plains/Foothill) -> Base ₹13/km
  if (pickupIsHill) {
    const hillPickupRates: Record<string, number> = {
      hatchback: 16,
      dzire: 16,
      sedan: 16,
      exec_sedan: 17.5,
      ertiga: 19,
      suv: 19.5,
      innova: 23,
      innova_crysta: 24,
      premium_suv: 32,
      tempo: 29
    };
    return hillPickupRates[cabId] ?? 16;
  }
  if (dropIsHill) {
    const hillDropRates: Record<string, number> = {
      hatchback: 13,
      dzire: 13,
      sedan: 13,
      exec_sedan: 14.5,
      ertiga: 16,
      suv: 16.5,
      innova: 20,
      innova_crysta: 21,
      premium_suv: 28,
      tempo: 26
    };
    return hillDropRates[cabId] ?? 13;
  }
  return 13;
}

export function computeHillTerrainPricing(
  tripType: TripType,
  pickupCity?: string,
  dropCity?: string
): {
  isHillRoute: boolean;
  pickupIsHill: boolean;
  dropIsHill: boolean;
  hillTier: 'none' | 'foothill_gateway' | 'one_end_hill' | 'both_hills';
  hillRateMultiplier: number;
  hillTierLabel: string;
} {
  const pickupIsHill = isLocationInHillArea(pickupCity);
  const dropIsHill = tripType === 'local' ? pickupIsHill : isLocationInHillArea(dropCity);
  const pickupIsGateway = isLocationFoothillGateway(pickupCity);
  const dropIsGateway = tripType === 'local' ? pickupIsGateway : isLocationFoothillGateway(dropCity);

  const isHillRoute = pickupIsHill || dropIsHill;

  if (!isHillRoute) {
    if (pickupIsGateway || dropIsGateway) {
      return {
        isHillRoute: false,
        pickupIsHill: false,
        dropIsHill: false,
        hillTier: 'foothill_gateway',
        hillRateMultiplier: 1.0,
        hillTierLabel: 'Foothill Gateway Corridor'
      };
    }
    return {
      isHillRoute: false,
      pickupIsHill: false,
      dropIsHill: false,
      hillTier: 'none',
      hillRateMultiplier: 1.0,
      hillTierLabel: ''
    };
  }

  if (pickupIsHill && dropIsHill && tripType !== 'local') {
    return {
      isHillRoute: true,
      pickupIsHill: true,
      dropIsHill: true,
      hillTier: 'both_hills',
      hillRateMultiplier: 1.0,
      hillTierLabel: 'Hill Area Pickup (₹16/km)'
    };
  }

  return {
    isHillRoute: true,
    pickupIsHill,
    dropIsHill,
    hillTier: 'one_end_hill',
    hillRateMultiplier: 1.0,
    hillTierLabel: pickupIsHill ? 'Hill Area Pickup (₹16/km)' : 'Hill Area Drop (₹13/km)'
  };
}

/**
 * Computes Pickup & Drop Area Tier Multiplier (Plains Hub vs Outer/Interior Empty Return):
 * - Hill Routes already include hillRateMultiplier so routeTierMultiplier stays 1.00x
 * - Daily Hub Cities: 1.00x
 * - Outer Pickup + Outer Drop: 1.03x
 */
export function computeRouteTierPricing(
  tripType: TripType,
  pickupCity?: string,
  dropCity?: string,
  distanceKm = 200,
  isHillRoute = false
): {
  isOuterRoute: boolean;
  pickupIsOuter: boolean;
  dropIsOuter: boolean;
  routeTierMultiplier: number;
  routeTierLabel: string;
} {
  const pickupIsDaily = isDailyRouteCity(pickupCity);
  const dropIsDaily = tripType === 'local' ? pickupIsDaily : isDailyRouteCity(dropCity);
  const pickupIsOuter = !pickupIsDaily;
  const dropIsOuter = !dropIsDaily;

  // Never stack outer route multiplier on top of hill terrain multiplier
  if (isHillRoute) {
    return {
      isOuterRoute: false,
      pickupIsOuter,
      dropIsOuter,
      routeTierMultiplier: 1.0,
      routeTierLabel: 'Hill Highway Corridor'
    };
  }

  if (tripType === 'local' || tripType === 'airport') {
    if (pickupIsDaily) {
      return {
        isOuterRoute: false,
        pickupIsOuter: false,
        dropIsOuter: false,
        routeTierMultiplier: 1.0,
        routeTierLabel: 'Daily City Hub (Standard Rate)'
      };
    }
    return {
      isOuterRoute: true,
      pickupIsOuter: true,
      dropIsOuter: true,
      routeTierMultiplier: 1.02,
      routeTierLabel: 'Outer City Pickup Zone'
    };
  }

  if (pickupIsDaily && dropIsDaily) {
    return {
      isOuterRoute: false,
      pickupIsOuter: false,
      dropIsOuter: false,
      routeTierMultiplier: 1.0,
      routeTierLabel: 'Daily Highway Corridor'
    };
  }

  if (pickupIsOuter && dropIsOuter) {
    return {
      isOuterRoute: true,
      pickupIsOuter: true,
      dropIsOuter: true,
      routeTierMultiplier: distanceKm > 250 ? 1.03 : 1.02,
      routeTierLabel: 'Outer Pickup & Empty Return Corridor'
    };
  }

  if (pickupIsOuter) {
    return {
      isOuterRoute: true,
      pickupIsOuter: true,
      dropIsOuter: false,
      routeTierMultiplier: 1.02,
      routeTierLabel: 'Outer Pickup Dispatch Zone'
    };
  }

  return {
    isOuterRoute: true,
    pickupIsOuter: false,
    dropIsOuter: true,
    routeTierMultiplier: 1.0,
    routeTierLabel: 'Standard Highway Corridor'
  };
}

export function detectLocationState(locationStr?: string, fallbackState = 'Delhi'): string {
  if (!locationStr) return fallbackState;
  const norm = normalizeRouteToken(locationStr);
  for (const entry of CITY_STATE_KEYWORDS) {
    for (const kw of entry.keywords) {
      if (norm.includes(kw)) {
        return entry.state;
      }
    }
  }
  return fallbackState;
}

export function isHillStationRoute(pickupCity?: string, dropCity?: string): boolean {
  return isLocationInHillArea(pickupCity) || isLocationInHillArea(dropCity);
}

export function doesRouteGeometryCrossDelhi(routeGeometry?: Array<[number, number]>): boolean {
  if (!Array.isArray(routeGeometry) || routeGeometry.length < 2) return false;
  return routeGeometry.some(([lng, lat]) => lat >= 28.515 && lat <= 28.845 && lng >= 76.96 && lng <= 77.295);
}

export function computeStateTaxCalendarDays(params: {
  tripType: TripType;
  distanceKm: number;
  pickupDate?: string;
  pickupTime?: string;
  returnDate?: string;
  returnTime?: string;
  daysCount: number;
  isHillRoute?: boolean;
  hillTier?: 'none' | 'foothill_gateway' | 'one_end_hill' | 'both_hills';
}): number {
  const {
    tripType,
    distanceKm,
    pickupTime = '',
    returnTime = '',
    daysCount,
    isHillRoute = false,
    hillTier = 'none'
  } = params;

  if (tripType === 'local') return 1;

  const avgSpeedKmph =
    hillTier === 'both_hills'
      ? 32
      : hillTier === 'one_end_hill' || isHillRoute
      ? 44
      : 55;
  const pickupHour = parsePickupHourOfDay(pickupTime);

  if (tripType === 'roundtrip') {
    if (daysCount > 1) {
      return Math.max(1, daysCount);
    }
    const twoWayDriveHours = Math.max(1.5, (distanceKm * 2) / avgSpeedKmph + 0.5);
    const twoWayEndHour = pickupHour + twoWayDriveHours;
    if (twoWayEndHour >= 24.0) {
      return Math.max(2, 1 + Math.floor(twoWayEndHour / 24));
    }
    if (returnTime) {
      const returnHour = parsePickupHourOfDay(returnTime);
      if (returnHour < pickupHour && (returnHour < 6 || pickupHour >= 12)) {
        return 2;
      }
    }
    return 1;
  }

  const estimatedDriveHours = Math.max(1.0, distanceKm / avgSpeedKmph + 0.25);
  const arrivalHourContinuous = pickupHour + estimatedDriveHours;
  return Math.max(1, 1 + Math.floor(arrivalHourContinuous / 24));
}

export function computeMultiStateRouteCorridor(
  originState: string,
  destState: string,
  pickupCity = '',
  dropCity = '',
  routeGeometry?: Array<[number, number]>
): string[] {
  if (!originState || !destState) return [originState || 'Delhi'];

  const geometryCrossesDelhi = originState !== 'Delhi' && doesRouteGeometryCrossDelhi(routeGeometry);

  if (originState === destState) {
    return geometryCrossesDelhi ? [originState, 'Delhi', destState] : [originState];
  }

  const combinedCities = normalizeRouteToken(pickupCity) + ' ' + normalizeRouteToken(dropCity);
  const northHaryanaBypassDelhi = ['ambala', 'panchkula', 'kurukshetra', 'karnal', 'yamunanagar', 'kalka', 'pinjore'];
  const ncrHaryanaCities = ['gurgaon', 'gurugram', 'faridabad', 'sonipat', 'rohtak', 'rewari', 'bahadurgarh', 'hisar', 'palwal', 'jhajjar'];
  const westUpNcrCities = ['noida', 'greaternoida', 'ghaziabad', 'meerut', 'hapur', 'modinagar', 'muzaffarnagar', 'moradabad', 'bijnor', 'rampur', 'lucknow', 'bareilly'];

  let resolvedPath: string[] | null = null;

  if (
    (originState === 'Delhi' || originState === 'Haryana' || originState === 'Uttar Pradesh') &&
    destState === 'Himachal Pradesh' &&
    PUNJAB_TRANSIT_HIMACHAL_CITIES.some((city) => combinedCities.includes(city))
  ) {
    if (originState === 'Uttar Pradesh') {
      resolvedPath = ['Uttar Pradesh', 'Delhi', 'Haryana', 'Punjab', 'Himachal Pradesh'];
    } else if (originState === 'Delhi') {
      resolvedPath = ['Delhi', 'Haryana', 'Punjab', 'Himachal Pradesh'];
    } else {
      resolvedPath = ['Haryana', 'Punjab', 'Himachal Pradesh'];
    }
  } else if (
    destState === 'Delhi' &&
    originState === 'Himachal Pradesh' &&
    PUNJAB_TRANSIT_HIMACHAL_CITIES.some((city) => combinedCities.includes(city))
  ) {
    resolvedPath = ['Himachal Pradesh', 'Punjab', 'Haryana', 'Delhi'];
  } else if (
    ((originState === 'Haryana' && destState === 'Uttarakhand') ||
      (originState === 'Uttarakhand' && destState === 'Haryana')) &&
    northHaryanaBypassDelhi.some((c) => combinedCities.includes(c)) &&
    !geometryCrossesDelhi
  ) {
    resolvedPath =
      originState === 'Haryana'
        ? ['Haryana', 'Uttar Pradesh', 'Uttarakhand']
        : ['Uttarakhand', 'Uttar Pradesh', 'Haryana'];
  } else if (
    (originState === 'Haryana' && destState === 'Uttar Pradesh') ||
    (originState === 'Uttar Pradesh' && destState === 'Haryana')
  ) {
    const usesDelhiNcrCorridor =
      geometryCrossesDelhi ||
      (ncrHaryanaCities.some((c) => combinedCities.includes(c)) &&
        westUpNcrCities.some((c) => combinedCities.includes(c)));
    if (usesDelhiNcrCorridor) {
      resolvedPath =
        originState === 'Haryana'
          ? ['Haryana', 'Delhi', 'Uttar Pradesh']
          : ['Uttar Pradesh', 'Delhi', 'Haryana'];
    } else {
      resolvedPath = [originState, destState];
    }
  } else if (
    ((originState === 'Uttar Pradesh' && destState === 'Rajasthan') ||
      (originState === 'Rajasthan' && destState === 'Uttar Pradesh')) &&
    (geometryCrossesDelhi ||
      combinedCities.includes('noida') ||
      combinedCities.includes('ghaziabad') ||
      combinedCities.includes('meerut') ||
      combinedCities.includes('muzaffarnagar'))
  ) {
    resolvedPath =
      originState === 'Uttar Pradesh'
        ? ['Uttar Pradesh', 'Delhi', 'Haryana', 'Rajasthan']
        : ['Rajasthan', 'Haryana', 'Delhi', 'Uttar Pradesh'];
  } else {
    const pairKey = `${originState}|${destState}`;
    if (EXPLICIT_HIGHWAY_STATE_CORRIDORS[pairKey]) {
      resolvedPath = EXPLICIT_HIGHWAY_STATE_CORRIDORS[pairKey];
    } else {
      const queue: string[][] = [[originState]];
      const visited = new Set<string>([originState]);

      while (queue.length > 0) {
        const path = queue.shift()!;
        const current = path[path.length - 1];
        if (current === destState) {
          resolvedPath = path;
          break;
        }
        const neighbors = INDIA_STATE_ADJACENCY[current] || [];
        for (const nextState of neighbors) {
          if (!visited.has(nextState)) {
            visited.add(nextState);
            queue.push([...path, nextState]);
          }
        }
      }
    }
  }

  const basePath = resolvedPath || [originState, destState];
  if (geometryCrossesDelhi && !basePath.includes('Delhi')) {
    return [basePath[0], 'Delhi', ...basePath.slice(1)];
  }
  return basePath;
}

export function computeMultiStatePermitBreakdown(
  originState: string,
  destState: string,
  pickupCity = '',
  dropCity = '',
  _cabId: CabCategoryId = 'sedan',
  stateTaxDays = 1,
  routeGeometry?: Array<[number, number]>
): {
  stateRoutePath: string[];
  statePermitBreakdown: StatePermitBreakdownItem[];
  totalStatePermitTax: number;
  delhiMcdToll: number;
} {
  const stateRoutePath = computeMultiStateRouteCorridor(
    originState,
    destState,
    pickupCity,
    dropCity,
    routeGeometry
  );

  // Exclude pickup state completely; charge every unique entered/crossed state & final drop state
  const chargeableStates = stateRoutePath
    .slice(1)
    .filter((stateName, idx, arr) => stateName !== originState && arr.indexOf(stateName) === idx);

  if (chargeableStates.length === 0) {
    return {
      stateRoutePath,
      statePermitBreakdown: [],
      totalStatePermitTax: 0,
      delhiMcdToll: 0
    };
  }

  const effectiveDays = Math.max(1, Math.round(stateTaxDays || 1));
  let delhiMcdToll = 0;

  const breakdown: StatePermitBreakdownItem[] = chargeableStates.map((stateName, idx) => {
    const isFinalDest = stateName === destState || idx === chargeableStates.length - 1;
    const role: 'transit' | 'destination' = isFinalDest ? 'destination' : 'transit';

    if (stateName === 'Delhi') {
      const mcdFee = 100;
      delhiMcdToll += mcdFee;
      return {
        state: 'Delhi',
        role,
        label: destState === 'Delhi' ? 'Delhi MCD Entry Toll' : 'Delhi Transit MCD Entry Toll',
        taxAmount: mcdFee
      };
    }

    const baseInfo = STATE_PERMIT_BASE_RATES_SEDAN[stateName] || {
      tax: 200,
      desc: `${stateName} State Tax`
    };
    const taxAmount = baseInfo.tax * effectiveDays;
    const label =
      effectiveDays > 1
        ? `${stateName} State Tax (${effectiveDays} Days)`
        : `${stateName} State Tax`;

    return {
      state: stateName,
      role,
      label,
      taxAmount
    };
  });

  const totalStatePermitTax = breakdown.reduce((sum, item) => sum + item.taxAmount, 0);

  return {
    stateRoutePath,
    statePermitBreakdown: breakdown,
    totalStatePermitTax,
    delhiMcdToll
  };
}

const VERIFIED_TOLL_FREE_CORRIDORS: string[] = [
  'patna-hajipur',
  'hajipur-patna',
  'patna-sonepur',
  'sonepur-patna',
  'patna-sonpur',
  'sonpur-patna',
  'patna-danapur',
  'danapur-patna',
  'patna-bihta',
  'bihta-patna',
  'patna-arrah',
  'arrah-patna',
  'patna-ara',
  'ara-patna',
  'patna-chhapra',
  'chhapra-patna',
  'patna-chapra',
  'chapra-patna',
  'hajipur-sonepur',
  'sonepur-hajipur',
  'hajipur-danapur',
  'danapur-hajipur',
  'hajipur-bihta',
  'bihta-hajipur',
  'gaya-bodhgaya',
  'bodhgaya-gaya',
  'rajgir-nalanda',
  'nalanda-rajgir',
  'biharsharif-rajgir',
  'rajgir-biharsharif',
  'biharsharif-nalanda',
  'nalanda-biharsharif',
  'delhi-noida',
  'noida-delhi',
  'delhi-greaternoida',
  'greaternoida-delhi',
  'delhi-gurgaon',
  'gurgaon-delhi',
  'delhi-gurugram',
  'gurugram-delhi',
  'delhi-ghaziabad',
  'ghaziabad-delhi',
  'delhi-faridabad',
  'faridabad-delhi',
  'noida-ghaziabad',
  'ghaziabad-noida',
  'noida-greaternoida',
  'greaternoida-noida',
  'gurgaon-faridabad',
  'faridabad-gurgaon',
  'chandigarh-mohali',
  'mohali-chandigarh',
  'chandigarh-panchkula',
  'panchkula-chandigarh',
  'chandigarh-zirakpur',
  'zirakpur-chandigarh',
  'zirakpur-mohali',
  'mohali-zirakpur',
  'zirakpur-panchkula',
  'panchkula-zirakpur',
  'mohali-panchkula',
  'panchkula-mohali',
  'mathura-vrindavan',
  'vrindavan-mathura',
  'agra-fatehpursikri',
  'fatehpursikri-agra',
  'haridwar-rishikesh',
  'rishikesh-haridwar',
  'dehradun-mussoorie',
  'mussoorie-dehradun',
  'dehradun-rishikesh',
  'rishikesh-dehradun',
  'haldwani-nainital',
  'nainital-haldwani',
  'kathgodam-nainital',
  'nainital-kathgodam',
  'nainital-bhimtal',
  'bhimtal-nainital',
  'nainital-almora',
  'almora-nainital',
  'shimla-kufri',
  'kufri-shimla',
  'shimla-narkanda',
  'narkanda-shimla',
  'shimla-chail',
  'chail-shimla',
  'kullu-manali',
  'manali-kullu',
  'kullu-kasol',
  'kasol-kullu',
  'manali-kasol',
  'kasol-manali',
  'dharamshala-mcleodganj',
  'mcleodganj-dharamshala',
  'dharamshala-kangra',
  'kangra-dharamshala',
  'dharamshala-palampur',
  'palampur-dharamshala',
  'kangra-palampur',
  'palampur-kangra',
  'kangra-nagrota',
  'nagrota-kangra',
  'dalhousie-khajjiar',
  'khajjiar-dalhousie',
  'kolkata-howrah',
  'howrah-kolkata',
  'mumbai-thane',
  'thane-mumbai',
  'mumbai-navimumbai',
  'navimumbai-mumbai',
  'pune-lonavala',
  'lonavala-pune',
  'lonavala-khandala',
  'khandala-lonavala',
  'mahabaleshwar-panchgani',
  'panchgani-mahabaleshwar',
  'hyderabad-secunderabad',
  'secunderabad-hyderabad',
  'ahmedabad-gandhinagar',
  'gandhinagar-ahmedabad',
  'ajmer-pushkar',
  'pushkar-ajmer',
  'puri-konark',
  'konark-puri',
  'ooty-coonoor',
  'coonoor-ooty',
  'guwahati-shillong',
  'shillong-guwahati',
  'shillong-cherrapunji',
  'cherrapunji-shillong',
  'siliguri-darjeeling',
  'darjeeling-siliguri',
  'siliguri-gangtok',
  'gangtok-siliguri'
];

// Real Geolocation Database of Active Indian NHAI / Expressway Toll Plazas for Polyline Spatial Counting
export interface NhaiTollPlazaPoint {
  id: string;
  name: string;
  highway: string;
  lat: number;
  lng: number;
  carRate: number;
}

export const VERIFIED_NHAI_TOLL_PLAZAS: NhaiTollPlazaPoint[] = [
  // NH-44 North (Delhi - Panipat - Karnal - Ambala - Ludhiana - Jalandhar - Amritsar) — 2026 Rates
  { id: 'murthal_nh44', name: 'Murthal / Bhagan Toll Plaza', highway: 'NH-44', lat: 29.064, lng: 77.068, carRate: 105 },
  { id: 'panipat_nh44', name: 'Panipat Elevated Toll Plaza', highway: 'NH-44', lat: 29.392, lng: 76.969, carRate: 45 },
  { id: 'gharaunda_nh44', name: 'Gharaunda (Karnal) Toll Plaza', highway: 'NH-44', lat: 29.538, lng: 76.971, carRate: 155 },
  { id: 'ghaggar_nh44', name: 'Ghaggar (Ambala) Toll Plaza', highway: 'NH-44', lat: 30.398, lng: 76.775, carRate: 100 },
  { id: 'ladowal_nh44', name: 'Ladowal (Ludhiana) Toll Plaza', highway: 'NH-44', lat: 30.978, lng: 75.792, carRate: 235 },
  { id: 'nijjarpura_nh44', name: 'Nijjarpura (Amritsar) Toll Plaza', highway: 'NH-44', lat: 31.592, lng: 75.012, carRate: 120 },
  // Punjab - Himachal Gateways (NH-5, NH-205, NH-503) — 2026 Rates
  { id: 'chandimandir_nh5', name: 'Chandimandir (Himalayan Expwy) Toll', highway: 'NH-5', lat: 30.752, lng: 76.895, carRate: 45 },
  { id: 'sanwara_nh5', name: 'Sanwara (Solan) Toll Plaza', highway: 'NH-5', lat: 30.875, lng: 76.985, carRate: 85 },
  { id: 'solakhian_nh205', name: 'Solakhian (Ropar) Toll Plaza', highway: 'NH-205', lat: 30.922, lng: 76.565, carRate: 70 },
  { id: 'behrampur_nh205', name: 'Behrampur (Kiratpur) Toll Plaza', highway: 'NH-205', lat: 31.158, lng: 76.578, carRate: 80 },
  { id: 'takoli_nh21', name: 'Takoli (Kullu-Manali) Toll Plaza', highway: 'NH-3', lat: 31.832, lng: 77.175, carRate: 90 },
  // Yamuna Expressway & Agra - Lucknow — 2026 Rates
  { id: 'jewar_yeida', name: 'Jewar (Yamuna Expwy) Toll Plaza', highway: 'Yamuna Expwy', lat: 28.148, lng: 77.588, carRate: 170 },
  { id: 'mathura_yeida', name: 'Mathura (Yamuna Expwy) Toll Plaza', highway: 'Yamuna Expwy', lat: 27.585, lng: 77.742, carRate: 165 },
  { id: 'agra_yeida', name: 'Agra (Yamuna Expwy) Toll Plaza', highway: 'Yamuna Expwy', lat: 27.232, lng: 78.082, carRate: 155 },
  { id: 'mahuvan_nh19', name: 'Mahuvan (Mathura NH-19) Toll Plaza', highway: 'NH-19', lat: 27.412, lng: 77.721, carRate: 135 },
  { id: 'fatehabad_ale', name: 'Agra-Lucknow Expressway Toll Plaza', highway: 'Agra-Lucknow Expwy', lat: 27.032, lng: 78.312, carRate: 675 },
  // Delhi - Meerut - Haridwar - Dehradun & Delhi - Moradabad (NH-9) — 2026 Rates
  { id: 'kashi_dme', name: 'Kashi (Delhi-Meerut Expwy) Toll', highway: 'NE-3', lat: 28.912, lng: 77.672, carRate: 165 },
  { id: 'saini_nh334', name: 'Saini (Muzaffarnagar) Toll Plaza', highway: 'NH-334', lat: 29.365, lng: 77.715, carRate: 95 },
  { id: 'bahadrabad_nh334', name: 'Bahadrabad (Haridwar) Toll Plaza', highway: 'NH-334', lat: 29.918, lng: 78.038, carRate: 80 },
  { id: 'lacchiwala_nh7', name: 'Lacchiwala (Dehradun) Toll Plaza', highway: 'NH-7', lat: 30.215, lng: 78.132, carRate: 105 },
  { id: 'chhijarsi_nh9', name: 'Chhijarsi (Pilkhuwa) Toll Plaza', highway: 'NH-9', lat: 28.705, lng: 77.612, carRate: 170 },
  { id: 'brijghat_nh9', name: 'Brijghat (Garhmukteshwar) Toll Plaza', highway: 'NH-9', lat: 28.775, lng: 78.135, carRate: 120 },
  { id: 'joya_nh9', name: 'Joya (Moradabad) Toll Plaza', highway: 'NH-9', lat: 28.838, lng: 78.512, carRate: 95 },
  // Delhi - Jaipur - Udaipur - Ahmedabad (NH-48) — 2026 Rates
  { id: 'kherki_nh48', name: 'Kherki Daula (Gurugram) Toll Plaza', highway: 'NH-48', lat: 28.395, lng: 76.982, carRate: 85 },
  { id: 'shahjahanpur_nh48', name: 'Shahjahanpur (NH-48) Toll Plaza', highway: 'NH-48', lat: 27.985, lng: 76.432, carRate: 175 },
  { id: 'manoharpur_nh48', name: 'Manoharpur (Jaipur) Toll Plaza', highway: 'NH-48', lat: 27.305, lng: 75.948, carRate: 90 },
  { id: 'thikariya_nh48', name: 'Thikariya (Jaipur-Ajmer) Toll Plaza', highway: 'NH-48', lat: 26.822, lng: 75.612, carRate: 120 },
  { id: 'kishangarh_nh48', name: 'Kishangarh (Ajmer) Toll Plaza', highway: 'NH-48', lat: 26.585, lng: 74.885, carRate: 105 },
  // Bihar NHAI Plazas — 2026 Rates
  { id: 'goraul_nh22', name: 'Goraul (Hajipur-Muzaffarpur) Toll Plaza', highway: 'NH-22', lat: 25.925, lng: 85.325, carRate: 120 },
  { id: 'maithi_nh27', name: 'Maithi (Muzaffarpur-Darbhanga) Toll', highway: 'NH-27', lat: 26.155, lng: 85.645, carRate: 95 },
  { id: 'didarganj_nh30', name: 'Didarganj (Patna-Bakhtiyarpur) Toll', highway: 'NH-30', lat: 25.568, lng: 85.248, carRate: 130 },
  { id: 'kewali_nh22', name: 'Kewali (Patna-Gaya) Toll Plaza', highway: 'NH-22', lat: 25.185, lng: 85.005, carRate: 95 },
  // UP East (Lucknow - Ayodhya - Varanasi) — 2026 Rates
  { id: 'ahmadpur_nh27', name: 'Ahmadpur (Barabanki) Toll Plaza', highway: 'NH-27', lat: 26.865, lng: 81.465, carRate: 115 },
  { id: 'ronahi_nh27', name: 'Ronahi (Ayodhya) Toll Plaza', highway: 'NH-27', lat: 26.765, lng: 81.985, carRate: 100 },
  { id: 'hauz_nh31', name: 'Hauz (Jaunpur-Varanasi) Toll Plaza', highway: 'NH-31', lat: 25.675, lng: 82.735, carRate: 130 },
  // Maharashtra (Mumbai - Pune - Nashik - Satara) — 2026 Rates
  { id: 'khalapur_mpew', name: 'Khalapur (Mumbai-Pune Expwy) Toll', highway: 'MPEW', lat: 18.815, lng: 73.295, carRate: 240 },
  { id: 'talegaon_mpew', name: 'Talegaon (Mumbai-Pune Expwy) Toll', highway: 'MPEW', lat: 18.715, lng: 73.685, carRate: 80 },
  { id: 'khedshivapur_nh48', name: 'Khed Shivapur (Pune-Satara) Toll', highway: 'NH-48', lat: 18.338, lng: 73.848, carRate: 145 },
  { id: 'padgha_nh160', name: 'Padgha (Mumbai-Nashik) Toll Plaza', highway: 'NH-160', lat: 19.355, lng: 73.175, carRate: 130 },
  { id: 'ghoti_nh160', name: 'Ghoti (Igatpuri-Nashik) Toll Plaza', highway: 'NH-160', lat: 19.725, lng: 73.625, carRate: 125 },
  // South India (Bangalore - Mysore - Chennai - Tirupati) — 2026 Rates
  { id: 'kaniminike_nh275', name: 'Kaniminike (Bangalore-Mysore Expwy) Toll', highway: 'NH-275', lat: 12.878, lng: 77.445, carRate: 175 },
  { id: 'gananguru_nh275', name: 'Gananguru (Srirangapatna) Toll Plaza', highway: 'NH-275', lat: 12.448, lng: 76.725, carRate: 165 },
  { id: 'attibele_nh48', name: 'Attibele (Bangalore-Hosur) Toll Plaza', highway: 'NH-48', lat: 12.778, lng: 77.772, carRate: 40 },
  { id: 'krishnagiri_nh48', name: 'Krishnagiri (NH-48) Toll Plaza', highway: 'NH-48', lat: 12.532, lng: 78.215, carRate: 105 },
  { id: 'pallikonda_nh48', name: 'Pallikonda (Vellore) Toll Plaza', highway: 'NH-48', lat: 12.905, lng: 78.945, carRate: 115 }
];

function haversineDistanceKmPoints(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pointToSegmentDistanceKm(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const dx = bLng - aLng;
  const dy = bLat - aLat;
  if (dx === 0 && dy === 0) {
    return haversineDistanceKmPoints(pLat, pLng, aLat, aLng);
  }
  const t = Math.max(0, Math.min(1, ((pLng - aLng) * dx + (pLat - aLat) * dy) / (dx * dx + dy * dy)));
  const projLng = aLng + t * dx;
  const projLat = aLat + t * dy;
  return haversineDistanceKmPoints(pLat, pLng, projLat, projLng);
}

/**
 * Count actual NHAI Toll Plazas along a route polyline (Array of [lng, lat] coordinates).
 */
export function countTollPlazasAlongPolyline(
  routeGeometry?: Array<[number, number]>,
  corridorThresholdKm = 11
): { tollPlazas: string[]; totalCarToll: number; plazaCount: number } {
  if (!Array.isArray(routeGeometry) || routeGeometry.length < 2) {
    return { tollPlazas: [], totalCarToll: 0, plazaCount: 0 };
  }

  const matchedPlazas: NhaiTollPlazaPoint[] = [];

  for (const plaza of VERIFIED_NHAI_TOLL_PLAZAS) {
    let minDistanceKm = Infinity;
    for (let i = 0; i < routeGeometry.length - 1; i++) {
      const [lng1, lat1] = routeGeometry[i];
      const [lng2, lat2] = routeGeometry[i + 1];
      if (!Number.isFinite(lat1) || !Number.isFinite(lng1) || !Number.isFinite(lat2) || !Number.isFinite(lng2)) {
        continue;
      }
      const dist = pointToSegmentDistanceKm(plaza.lat, plaza.lng, lat1, lng1, lat2, lng2);
      if (dist < minDistanceKm) {
        minDistanceKm = dist;
        if (minDistanceKm <= corridorThresholdKm) break;
      }
    }
    if (minDistanceKm <= corridorThresholdKm) {
      matchedPlazas.push(plaza);
    }
  }

  const totalCarToll = matchedPlazas.reduce((sum, p) => sum + p.carRate, 0);
  return {
    tollPlazas: matchedPlazas.map((p) => p.name),
    totalCarToll,
    plazaCount: matchedPlazas.length
  };
}

export function lookupRouteExpresswayToll(
  pickupCity?: string,
  dropCity?: string,
  distanceKm = 230,
  cabId: CabCategoryId = 'sedan',
  routeGeometry?: Array<[number, number]>
): {
  baseTollOneWay: number;
  expresswayName: string;
  tollPlazaCount: number;
  tollPlazas: string[];
} {
  const nFrom = normalizeRouteToken(pickupCity);
  const nTo = normalizeRouteToken(dropCity);
  const vehicleTollMultiplier = cabId === 'tempo' ? 1.65 : 1.0;

  // 1. Same-city or verified toll-free corridor
  if (nFrom && nTo) {
    if (nFrom === nTo) {
      return {
        baseTollOneWay: 0,
        expresswayName: 'Intra-City Route (0 Toll Plazas · ₹0 Toll)',
        tollPlazaCount: 0,
        tollPlazas: []
      };
    }

    for (const pairKey of VERIFIED_TOLL_FREE_CORRIDORS) {
      const [c1, c2] = pairKey.split('-');
      if (nFrom.includes(c1) && nTo.includes(c2)) {
        return {
          baseTollOneWay: 0,
          expresswayName: 'Toll-Free Corridor (0 Toll Plazas · ₹0 Toll)',
          tollPlazaCount: 0,
          tollPlazas: []
        };
      }
    }
  }

  // 2. Check Verified 2026 Expressway / National Highway Corridor Table with exact counted plazas
  if (nFrom && nTo) {
    for (const [pairKey, info] of Object.entries(VERIFIED_EXPRESSWAY_TOLLS)) {
      const [c1, c2] = pairKey.split('-');
      if (nFrom.includes(c1) && nTo.includes(c2)) {
        return {
          baseTollOneWay: Math.round(info.toll * vehicleTollMultiplier),
          expresswayName: info.name,
          tollPlazaCount: info.plazaCount,
          tollPlazas: info.plazas
        };
      }
    }
  }

  // 3. Zero Toll on Short Inter-City Routes (<= 60 KM) without a dedicated tolled expressway
  if (distanceKm <= 60) {
    return {
      baseTollOneWay: 0,
      expresswayName: 'Short Inter-City Route (0 Toll Plazas · ₹0 Toll)',
      tollPlazaCount: 0,
      tollPlazas: []
    };
  }

  // 4. Mountain Hill-to-Hill Routes: Mountain roads have 0 NHAI toll plazas
  const pickupIsHill = isLocationInHillArea(pickupCity);
  const dropIsHill = isLocationInHillArea(dropCity);
  if (pickupIsHill && dropIsHill) {
    return {
      baseTollOneWay: 0,
      expresswayName: 'Mountain Hill Road (0 Toll Plazas · ₹0 Toll)',
      tollPlazaCount: 0,
      tollPlazas: []
    };
  }

  // 5. Real Polyline Spatial Check against 2026 NHAI Toll Plaza Coordinates (tight 7 KM corridor)
  if (Array.isArray(routeGeometry) && routeGeometry.length >= 2) {
    const polyToll = countTollPlazasAlongPolyline(routeGeometry, 7);
    if (polyToll.plazaCount > 0) {
      return {
        baseTollOneWay: Math.round(polyToll.totalCarToll * vehicleTollMultiplier),
        expresswayName: `NHAI FASTag (${polyToll.plazaCount} Counted Toll Plaza${polyToll.plazaCount > 1 ? 's' : ''})`,
        tollPlazaCount: polyToll.plazaCount,
        tollPlazas: polyToll.tollPlazas
      };
    }
  }

  // 6. Realistic 2026 Discrete Toll Plaza Counting
  if (pickupIsHill || dropIsHill) {
    const plainsSegmentKm = Math.max(0, Math.round(distanceKm * 0.45));
    const hillApproachPlazas = plainsSegmentKm < 55 ? 0 : Math.min(4, Math.floor(plainsSegmentKm / 65));
    if (hillApproachPlazas === 0) {
      return {
        baseTollOneWay: 0,
        expresswayName: 'Foothill-to-Hill Route (0 Toll Plazas · ₹0 Toll)',
        tollPlazaCount: 0,
        tollPlazas: []
      };
    }
    const perPlazaRate = Math.round(85 * vehicleTollMultiplier);
    const plazaLabels = Array.from({ length: hillApproachPlazas }, (_, i) => `NHAI Foothill Plaza #${i + 1}`);
    return {
      baseTollOneWay: hillApproachPlazas * perPlazaRate,
      expresswayName: `NHAI Foothill Approach (${hillApproachPlazas} Toll Plaza${hillApproachPlazas > 1 ? 's' : ''})`,
      tollPlazaCount: hillApproachPlazas,
      tollPlazas: plazaLabels
    };
  }

  // Standard 2026 National Highway discrete plaza spacing (~1 NHAI plaza every 65 KM after initial 25 KM urban exit, avg ₹105/plaza)
  const countedPlazas = distanceKm < 65 ? 0 : Math.max(1, Math.floor((distanceKm - 20) / 65));
  if (countedPlazas === 0) {
    return {
      baseTollOneWay: 0,
      expresswayName: 'Regional Highway (0 Toll Plazas · ₹0 Toll)',
      tollPlazaCount: 0,
      tollPlazas: []
    };
  }

  const avgPlazaRate = Math.round(105 * vehicleTollMultiplier);
  const plazaNames = Array.from({ length: countedPlazas }, (_, i) => `NHAI Highway Plaza #${i + 1}`);
  return {
    baseTollOneWay: countedPlazas * avgPlazaRate,
    expresswayName: `NHAI Highway FASTag (${countedPlazas} Toll Plaza${countedPlazas > 1 ? 's' : ''})`,
    tollPlazaCount: countedPlazas,
    tollPlazas: plazaNames
  };
}

export interface RoundTripFareBreakdown {
  vehicleType: string;
  totalKm: number;
  numberOfDays: number;
  chargeableKm: number;
  perKmRate: number;
  baseDistanceFare: number;
  driverAllowance: number;
  nightAllowance: number;
  totalFare: number;
  note: string;
}

/**
 * Safar India Cabs - Round Trip Fare Calculation Logic
 */
export function calculateRoundTripFare(
  totalKm: number,
  numberOfDays: number,
  vehicleType: string,
  nightHalts = 0,
  hillMultiplier = 1.0
): RoundTripFareBreakdown {
  const adminCfg = getAdminPricingConfigSync();
  const vKey = String(vehicleType || 'sedan').toLowerCase() as CabCategoryId;
  const adminVeh = adminCfg.vehicles?.[vKey] || adminCfg.vehicles?.sedan;

  const rates: Record<
    string,
    { perKmRate: number; driverAllowancePerDay: number; nightChargePerNight: number }
  > = {
    HATCHBACK: {
      perKmRate: adminCfg.vehicles?.hatchback?.roundTripRatePerKm ?? 10.5,
      driverAllowancePerDay: adminCfg.vehicles?.hatchback?.driverAllowancePerDay ?? 240,
      nightChargePerNight: adminCfg.vehicles?.hatchback?.nightChargePerNight ?? 250
    },
    SEDAN: {
      perKmRate: adminCfg.vehicles?.sedan?.roundTripRatePerKm ?? 11.5,
      driverAllowancePerDay: adminCfg.vehicles?.sedan?.driverAllowancePerDay ?? 260,
      nightChargePerNight: adminCfg.vehicles?.sedan?.nightChargePerNight ?? 250
    },
    EXEC_SEDAN: {
      perKmRate: adminCfg.vehicles?.exec_sedan?.roundTripRatePerKm ?? 13.0,
      driverAllowancePerDay: adminCfg.vehicles?.exec_sedan?.driverAllowancePerDay ?? 300,
      nightChargePerNight: adminCfg.vehicles?.exec_sedan?.nightChargePerNight ?? 300
    },
    SUV: {
      perKmRate: adminCfg.vehicles?.suv?.roundTripRatePerKm ?? 15.0,
      driverAllowancePerDay: adminCfg.vehicles?.suv?.driverAllowancePerDay ?? 320,
      nightChargePerNight: adminCfg.vehicles?.suv?.nightChargePerNight ?? 300
    },
    INNOVA: {
      perKmRate: adminCfg.vehicles?.innova?.roundTripRatePerKm ?? 19.0,
      driverAllowancePerDay: adminCfg.vehicles?.innova?.driverAllowancePerDay ?? 380,
      nightChargePerNight: adminCfg.vehicles?.innova?.nightChargePerNight ?? 350
    },
    TEMPO: {
      perKmRate: adminCfg.vehicles?.tempo?.roundTripRatePerKm ?? 24.5,
      driverAllowancePerDay: adminCfg.vehicles?.tempo?.driverAllowancePerDay ?? 480,
      nightChargePerNight: adminCfg.vehicles?.tempo?.nightChargePerNight ?? 450
    }
  };

  const selectedConfig =
    rates[String(vehicleType || 'SEDAN').toUpperCase()] ||
    (adminVeh
      ? {
          perKmRate: adminVeh.roundTripRatePerKm,
          driverAllowancePerDay: adminVeh.driverAllowancePerDay,
          nightChargePerNight: adminVeh.nightChargePerNight
        }
      : rates['SEDAN']);

  // Minimum KM Rule (Admin-configurable, default 250 KM per day)
  const MIN_KM_PER_DAY = adminCfg.minRoundTripKmPerDay || 250;
  const minChargeableKm = numberOfDays * MIN_KM_PER_DAY;
  const finalChargeableKm = Math.max(totalKm, minChargeableKm);

  const effectivePerKmRate = Number((selectedConfig.perKmRate * hillMultiplier).toFixed(1));
  const baseDistanceFare = Math.round(finalChargeableKm * effectivePerKmRate);
  const totalDriverAllowance = numberOfDays * selectedConfig.driverAllowancePerDay;
  const totalNightAllowance = nightHalts * selectedConfig.nightChargePerNight;
  const totalFare = baseDistanceFare + totalDriverAllowance + totalNightAllowance;

  return {
    vehicleType,
    totalKm,
    numberOfDays,
    chargeableKm: finalChargeableKm,
    perKmRate: effectivePerKmRate,
    baseDistanceFare,
    driverAllowance: totalDriverAllowance,
    nightAllowance: totalNightAllowance,
    totalFare,
    note: 'Highway Toll & Parking Extra as per actuals.'
  };
}

export function computeTripFare(params: {
  tripType: TripType;
  cabId: CabCategoryId;
  distanceKm: number;
  extraKm?: number;
  pickupCity?: string;
  dropCity?: string;
  stops?: Array<string | { location: string; haltMinutes?: number }>;
  waitingMinutes?: number;
  pickupDate?: string;
  pickupTime?: string;
  returnDate?: string;
  returnTime?: string;
  days?: number;
  localPackageId?: string;
  includeTolls?: boolean;
  estimatedTollInr?: number;
  estimatedCashTollInr?: number;
  tollSource?: 'safarindiacabs_db' | 'tollguru' | 'google_routes' | 'local_default' | 'local_package' | 'unverified' | 'unavailable' | 'fallback';
  tollEstimate?: TollGuruEstimateResult | null;
  routeProvider?: string;
  addonCarrier?: boolean;
  addonPet?: boolean;
  addonAssuredModel?: boolean;
  promoCode?: string;
  promoDiscount?: number | boolean;
  customerName?: string;
  routeGeometry?: Array<[number, number]>;
  routeVerified?: boolean;
}): FareCalculationResult {
  const {
    tripType,
    cabId,
    distanceKm,
    extraKm = 0,
    pickupCity = '',
    dropCity = '',
    stops = [],
    waitingMinutes = 0,
    pickupDate = '',
    pickupTime = '',
    returnDate,
    returnTime = '',
    days: explicitDays,
    localPackageId = '8h_80k',
    includeTolls = true,
    estimatedTollInr = 0,
    estimatedCashTollInr = 0,
    tollSource,
    tollEstimate = null,
    routeProvider = '',
    addonCarrier = false,
    addonPet = false,
    addonAssuredModel = false,
    promoCode = '',
    promoDiscount = 0,
    customerName = '',
    routeGeometry,
    routeVerified = true
  } = params;

  const adminCfg = getAdminPricingConfigSync();
  const adminVehicle = adminCfg.vehicles?.[cabId];
  const cab = CABS_FLEET.find((c) => c.id === cabId) || CABS_FLEET[0];
  const vehicleCfg = adminVehicle || cab;

  const cleanExtraKm = Math.max(0, Math.round(Number(extraKm || 0)));
  const cleanWaitingMinutes = Math.max(0, Math.round(Number(waitingMinutes || 0)));
  const cleanStops = Array.isArray(stops)
    ? stops
        .map((s) => (typeof s === 'string' ? s.trim() : s?.location ? String(s.location).trim() : ''))
        .filter((s) => s.length >= 2)
    : [];

  let daysCount = Math.max(1, Math.round(Number(explicitDays || 1)));
  if ((tripType === 'roundtrip' || tripType === 'multiday') && pickupDate && returnDate) {
    const p = new Date(pickupDate).getTime();
    const r = new Date(returnDate).getTime();
    if (Number.isFinite(p) && Number.isFinite(r)) {
      const diffDays = Math.ceil((r - p) / (1000 * 60 * 60 * 24));
      daysCount = Math.max(daysCount, diffDays + 1);
    }
  }

  const originState = detectLocationState(pickupCity, 'Delhi');
  const destState =
    tripType === 'local'
      ? originState
      : detectLocationState(dropCity, pickupCity ? originState : 'Uttar Pradesh');
  const isInterState = tripType !== 'local' && Boolean(originState && destState && originState !== destState);

  const {
    isHillRoute,
    pickupIsHill,
    dropIsHill,
    hillTier,
    hillRateMultiplier,
    hillTierLabel
  } = computeHillTerrainPricing(tripType, pickupCity, dropCity);

  const cleanPromoInput = String(promoCode || '').trim().toUpperCase().replace(/\s+/g, '');
  const shouldApplyPromo =
    promoDiscount === true ||
    isValidFirst600Promo(promoCode, customerName) ||
    (!cleanPromoInput && Number(promoDiscount) >= PROMO_DISCOUNT_AMOUNT);
  const requestedPromoAmount = shouldApplyPromo
    ? PROMO_DISCOUNT_AMOUNT
    : !cleanPromoInput && Number(promoDiscount) > 0
    ? Math.min(PROMO_DISCOUNT_AMOUNT, Math.round(Number(promoDiscount)))
    : 0;

  // Delegate core dynamic pricing + profit protection floor + competitor benchmarking to /lib/pricing engine
  // Compute clean pre-promo base fare first so FIRST600 deducts the exact ₹600 transparently on every route
  const intel = calculateIntelligentFare(
    {
      tripType,
      cabId: cabId || 'sedan',
      vehicleId: cabId || 'sedan',
      distanceKm: Math.max(0, Number(distanceKm || 0)),
      extraKm: cleanExtraKm,
      pickupCity,
      dropCity,
      stops,
      waitingMinutes: cleanWaitingMinutes,
      pickupDate,
      pickupTime,
      returnDate,
      returnTime,
      days: daysCount,
      localPackageId,
      promoDiscount: 0,
      routeGeometry,
      routeVerified
    },
    adminCfg,
    { includeInternal: false }
  );

  if (intel.requiresManualQuote) {
    const manualQuotePayload: FareCalculationResult = {
      distanceKm: 0,
      extraKm: 0,
      sliderExtraFare: 0,
      billedDistanceKm: 0,
      baseFare: 0,
      driverAllowance: 0,
      nightCharges: 0,
      highwayToll: 0,
      statePermitTax: 0,
      stateRoutePath: [originState],
      statePermitBreakdown: [],
      estimatedTollsAndTaxes: 0,
      tollsAndTaxes: 0,
      hillStationCharge: 0,
      isHillRoute,
      pickupIsHill,
      dropIsHill,
      hillTier,
      hillRateMultiplier,
      hillTierLabel,
      isInterState,
      originState,
      destState,
      expresswayName: 'Manual Route Verification Required',
      tollPlazaCount: 0,
      tollPlazas: [],
      extraKmRate: Number(vehicleCfg?.extraKmRate || 10.2),
      extraHourRate: Number(vehicleCfg?.waitingChargePerHour || 120),
      addonsTotal: 0,
      gstAmount: 0,
      totalFare: 0,
      originalMarketFare: 0,
      savingsAmount: 0,
      savingsPercent: 0,
      advanceFare: 0,
      balanceDue: 0,
      daysCount,
      days: daysCount,
      ratePerKm: Number(vehicleCfg?.ratePerKm || 9.5),
      leadTimeTier: 'same_day',
      leadTimeMultiplier: 1,
      leadTimeLabel: 'Manual Quote Required',
      estimatedDropTime: '',
      isLateNightDrop: false,
      isEarlyOrNightPickup: false,
      isOuterRoute: false,
      pickupIsOuter: false,
      dropIsOuter: false,
      routeTierMultiplier: 1,
      routeTierLabel: 'Custom Manual Quote Corridor',
      isHillAreaRoute: isHillRoute,
      effectiveRatePerKm: Number(vehicleCfg?.ratePerKm || 9.5),
      isDropHillArea: dropIsHill,
      isPickupHillArea: pickupIsHill,
      extraKmRateUsed: Number(vehicleCfg?.extraKmRate || 10.2),
      extraKmCharge: 0,
      originalFare: 0,
      discountAmount: 0,
      advanceAmount: 0,
      promoDiscount: 0,
      promoCodeApplied: '',
      totalFareBeforePromo: 0,
      terrainBadge: '',
      routeDemandBadge: 'Manual Quote Required',
      bookingLeadBadge: '',
      competitorRates: {
        cabBazarFare: 0,
        gozoCabsFare: 0,
        savaariFare: 0,
        marketAverageFare: 0,
        safarSavingsVsMarket: 0,
        bestPriceBadgeText: 'Custom Quote on Request'
      },
      requiresManualQuote: true,
      routeVerified: false,
      errorCode: intel.errorCode,
      errorMessage: intel.errorMessage,
      pricingVersion: intel.pricingVersion,
      tollsExtraActuals: true,
      tollPolicyText: 'TOLL & PARKING EXTRA (As Per Actuals)'
    };
    return sanitizePublicFareBreakdown(manualQuotePayload as FareCalculationResult & { internalCostAndProfit?: unknown }) as FareCalculationResult;
  }

  // Optional SafarIndiaCabs Add-Ons
  const carrierFee = addonCarrier ? 250 : 0;
  const petFee = addonPet
    ? ['suv', 'innova', 'innova_crysta', 'premium_suv', 'tempo'].includes(String(cabId))
      ? 600
      : 500
    : 0;
  const assuredModelFee = addonAssuredModel ? 300 : 0;
  const addonsTotal = carrierFee + petFee + assuredModelFee;

  // Preserve Bihar & Jharkhand Fixed Route Special for direct 1-way / same-day 2-way (without stops/waiting)
  const isRegionalTrip = isBiharJharkhandRegionalTrip(pickupCity, dropCity, originState, destState);
  const fixedRegionalRoute =
    (tripType === 'oneway' || tripType === 'roundtrip') &&
    !isHillRoute &&
    cleanStops.length === 0 &&
    cleanWaitingMinutes === 0 &&
    !intel.activeRouteOverrideId
      ? lookupBiharJharkhandFixedRoute(pickupCity, dropCity)
      : null;

  let baseFare = intel.baseFare;
  let driverAllowance = intel.driverAllowance || 0;
  let nightCharges = intel.nightCharge || 0;
  let gstAmount = intel.gstAmount || 0;
  let appliedPromoDiscount = intel.promoDiscount || 0;
  let totalFareBeforePromo = intel.totalFare + appliedPromoDiscount;
  let totalFare = intel.totalFare;
  let billedDistanceKm = intel.billedDistanceKm;
  let ratePerKm = intel.effectiveRatePerKm || Number(vehicleCfg?.ratePerKm || 9.5);
  let regionalEngineName = '';
  let regionalCorridorName = '';
  let regionalTollPolicyNote = '';
  let regionalCompetitorLabel = '';
  let isRegionalFixedRoute = false;

  if (
    fixedRegionalRoute &&
    (tripType === 'oneway' || (tripType === 'roundtrip' && daysCount === 1 && fixedRegionalRoute.km * 2 <= 260))
  ) {
    isRegionalFixedRoute = true;
    const rateLookupKey =
      cabId === 'dzire'
        ? 'sedan'
        : cabId === 'ertiga'
        ? 'suv'
        : cabId === 'innova_crysta' || cabId === 'premium_suv'
        ? 'innova'
        : (cabId as keyof typeof fixedRegionalRoute.rates);
    const oneWayFixed = fixedRegionalRoute.rates[rateLookupKey] ?? fixedRegionalRoute.rates.sedan;
    const targetTotal = tripType === 'roundtrip' ? Math.round(oneWayFixed * 1.75) : oneWayFixed;

    regionalEngineName =
      tripType === 'roundtrip'
        ? 'Bihar & Jharkhand Same-Day Return Package'
        : 'Bihar & Jharkhand Fixed Route Special';
    regionalCorridorName =
      tripType === 'roundtrip'
        ? `${fixedRegionalRoute.corridorName} (2-Way Return)`
        : fixedRegionalRoute.corridorName;
    regionalTollPolicyNote = fixedRegionalRoute.tollPolicyNote;
    regionalCompetitorLabel = 'Local Market Aggregator Avg';

    const gstPct = tripType === 'roundtrip' ? 0 : Number(adminCfg.gstRatePct ?? 5);
    const preTaxTarget = gstPct > 0 ? Math.round(targetTotal / (1 + gstPct / 100)) : targetTotal;
    driverAllowance = tripType === 'roundtrip' ? 250 : 220;
    const extraKmRateVal = Number(vehicleCfg?.extraKmRate || 10.2);
    baseFare = Math.max(250, preTaxTarget - driverAllowance + cleanExtraKm * extraKmRateVal);
    billedDistanceKm =
      tripType === 'roundtrip' ? fixedRegionalRoute.km * 2 + cleanExtraKm : fixedRegionalRoute.km + cleanExtraKm;
    ratePerKm = Number((baseFare / Math.max(1, billedDistanceKm)).toFixed(1));

    const protectedRegional = applyCompetitorAdvantageAndProfitProtection({
      preDiscountSubTotal: baseFare + driverAllowance + nightCharges + (intel.statePermitTax || 0) + addonsTotal,
      promoDiscountRequested: 0,
      gstPct,
      billedDistanceKm,
      actualRoadDistanceKm: billedDistanceKm,
      daysCount,
      driverAllowance,
      statePermitTax: intel.statePermitTax || 0,
      hillCharge: 0,
      positioningCost: 0,
      returnDeadheadCost: 0,
      pickupCity,
      dropCity,
      tripType,
      vehicleId: cabId || 'sedan',
      routeIntel: {
        ...intel.locationCategories,
        isOuterCityRoute: intel.isOuterRoute
      },
      vehicleCfg: vehicleCfg as any,
      config: adminCfg as any
    });

    const regionalHimachalEntryFee = Math.max(0, Math.round(Number(intel.himachalEntryFee || 0)));
    gstAmount = protectedRegional.gstAmount;
    appliedPromoDiscount = 0;
    totalFareBeforePromo = protectedRegional.totalFare + regionalHimachalEntryFee;
    totalFare = protectedRegional.totalFare + regionalHimachalEntryFee;
  } else if (addonsTotal > 0) {
    const addonGst = tripType === 'roundtrip' ? 0 : Math.round(addonsTotal * (Number(adminCfg.gstRatePct ?? 5) / 100));
    gstAmount += addonGst;
    totalFareBeforePromo += addonsTotal + addonGst;
    totalFare += addonsTotal + addonGst;
  }

  const tollInfo = lookupRouteExpresswayToll(
    pickupCity,
    dropCity,
    tripType === 'roundtrip' || tripType === 'multiday' ? Math.round(billedDistanceKm / 2) : billedDistanceKm,
    cabId,
    routeGeometry
  );

  const extraKmRateUsed = Number(vehicleCfg?.extraKmRate || intel.extraKmRate || ratePerKm);
  const sliderExtraFare = Math.round(cleanExtraKm * extraKmRateUsed);
  const extraHourRate = Number(vehicleCfg?.waitingChargePerHour || 120);

  // All-Inclusive Highway Toll Calculation via SafarIndiaCabs 1,674-Plaza India Toll Database.
  // Strict Rule: Never fabricate or guess missing toll rates or synthetic routes — mark UNVERIFIED instead.
  // Existing State Tax / Border Permit rules remain completely untouched.
  let resolvedEstimatedTollInr = 0;
  let resolvedCashTollInr = 0;
  let resolvedTollSource: FareCalculationResult['tollSource'] =
    tripType === 'local' ? 'local_default' : 'unverified';
  let resolvedTollVerificationStatus: TollVerificationStatus =
    tripType === 'local' ? 'VERIFIED' : 'UNVERIFIED';
  let resolvedTollPlazaBreakdown: TollPlazaBreakdownItem[] = [];
  let resolvedUnverifiedPlazaCount = 0;
  let resolvedTollUnverifiedReason: string | null = null;
  let resolvedTollVehicleCategory: TollVehicleCategory = 'car';
  let resolvedTollDuplicatesRemoved = 0;
  let resolvedTollReturnDiscountApplied = false;

  if (tripType === 'local') {
    resolvedEstimatedTollInr = 0;
    resolvedCashTollInr = 0;
    resolvedTollSource = 'local_default';
    resolvedTollVerificationStatus = 'VERIFIED';
    resolvedTollPlazaBreakdown = [];
  } else {
    // 1. Prefer passed route toll estimate from SafarIndiaCabs 1,674-plaza engine
    // 2. Otherwise compute synchronously from the in-memory cached 1,674-plaza DB if real routeGeometry exists
    const activeEstimate =
      tollEstimate ||
      (Array.isArray(routeGeometry) && routeGeometry.length >= 6
        ? calculateRouteTollsSync({
            tripType,
            cabId,
            routeGeometry,
            routeProvider,
            pickupDate,
            pickupTime,
            returnDate,
            returnTime,
            tripDays: daysCount,
          })
        : null);

    if (activeEstimate) {
      const vehToll = getVehicleTollFromEstimate(activeEstimate, cabId);
      resolvedEstimatedTollInr = vehToll.tagCost;
      resolvedCashTollInr = vehToll.cashCost;
      resolvedTollSource = activeEstimate.source;
      resolvedTollVerificationStatus = vehToll.verificationStatus;
      resolvedTollPlazaBreakdown = vehToll.plazas;
      resolvedUnverifiedPlazaCount = vehToll.unverifiedCount;
      resolvedTollUnverifiedReason = vehToll.unverifiedReason;
      resolvedTollVehicleCategory = vehToll.vehicleCategory;
      resolvedTollDuplicatesRemoved = activeEstimate.duplicatesRemoved || 0;
      resolvedTollReturnDiscountApplied = Boolean(
        activeEstimate.totalsByCategory?.[vehToll.vehicleCategory]?.returnDiscountApplied ??
          activeEstimate.returnDiscountApplied
      );
    } else if (tollSource === 'safarindiacabs_db' && Number(estimatedTollInr || 0) >= 0) {
      resolvedEstimatedTollInr = Math.min(25000, Math.max(0, Math.round(Number(estimatedTollInr || 0))));
      resolvedCashTollInr =
        Number(estimatedCashTollInr || 0) > 0
          ? Math.round(Number(estimatedCashTollInr))
          : resolvedEstimatedTollInr * 2;
      resolvedTollSource = 'safarindiacabs_db';
      resolvedTollVerificationStatus = 'VERIFIED';
    } else {
      // Actual route geometry or toll database unavailable — explicitly UNVERIFIED (never guess!)
      resolvedEstimatedTollInr = 0;
      resolvedCashTollInr = 0;
      resolvedTollSource = 'unverified';
      resolvedTollVerificationStatus = 'UNVERIFIED';
      resolvedTollPlazaBreakdown = [];
      resolvedUnverifiedPlazaCount = 0;
      resolvedTollUnverifiedReason =
        'Actual route geometry or toll rate data unavailable — marked UNVERIFIED (not guessed).';
    }
  }

  // Always All-Inclusive for customer fares on non-local trips (no "Toll Extra vs Include" toggle)
  const isTollIncludedByCustomer = tripType !== 'local' && includeTolls !== false;
  const appliedHighwayToll = isTollIncludedByCustomer ? resolvedEstimatedTollInr : 0;

  if (appliedHighwayToll > 0) {
    totalFareBeforePromo += appliedHighwayToll;
    totalFare += appliedHighwayToll;
  }

  // Apply official FIRST600 coupon cleanly on the final fare (preserving a ₹499 minimum payable safety floor)
  if (requestedPromoAmount > 0 && totalFareBeforePromo > 499) {
    appliedPromoDiscount = Math.min(
      Math.round(requestedPromoAmount),
      Math.max(0, totalFareBeforePromo - 499)
    );
    totalFare = Math.max(499, totalFareBeforePromo - appliedPromoDiscount);
  } else {
    appliedPromoDiscount = 0;
    totalFare = totalFareBeforePromo;
  }

  const originalMarketFare = Math.max(
    totalFareBeforePromo + 150,
    (intel.competitorBenchmark?.competitorFare || intel.originalFare || totalFareBeforePromo + 185) +
      appliedHighwayToll
  );
  const savingsAmount = Math.max(0, originalMarketFare - totalFare);
  const savingsPercent = Math.max(4, Math.round((savingsAmount / Math.max(1, originalMarketFare)) * 100));

  const competitorRates: CompetitorRateBenchmark = {
    cabBazarFare: intel.competitorRates?.cabbazarFare || Math.round(originalMarketFare * 1.01),
    gozoCabsFare: Math.round(originalMarketFare * 0.99),
    savaariFare: intel.competitorRates?.savaariFare || Math.round(originalMarketFare * 1.03),
    makemytripFare: intel.competitorRates?.makemytripFare || Math.round(originalMarketFare * 0.99),
    marketAverageFare: originalMarketFare,
    safarSavingsVsMarket: savingsAmount,
    bestPriceBadgeText: isRegionalTrip
      ? `Save ₹${savingsAmount} vs Local Market Avg`
      : `Save ₹${savingsAmount} vs Market Aggregator Avg`
  };

  const advanceFare = Math.round(totalFare * 0.2);
  const balanceDue = Math.max(0, totalFare - advanceFare);
  const promoCodeApplied = appliedPromoDiscount > 0 ? PROMO_CODE : '';

  const leadBucket = intel.leadTime?.bucket || 'next_day';
  const compatLeadTier =
    leadBucket === 'immediate' || leadBucket === 'within_2h' || leadBucket === 'same_day'
      ? 'same_day'
      : leadBucket === 'next_day'
      ? 'tomorrow'
      : 'advance';

  const publicFarePayload: FareCalculationResult = {
    distanceKm,
    extraKm: cleanExtraKm,
    sliderExtraFare,
    billedDistanceKm,
    baseFare,
    driverAllowance,
    nightCharges,
    highwayToll: appliedHighwayToll,
    estimatedTollInr: resolvedEstimatedTollInr,
    estimatedCashTollInr: resolvedCashTollInr,
    tollSource: resolvedTollSource,
    tollVerificationStatus: resolvedTollVerificationStatus,
    tollPlazaBreakdown: resolvedTollPlazaBreakdown,
    unverifiedTollPlazaCount: resolvedUnverifiedPlazaCount,
    tollUnverifiedReason: resolvedTollUnverifiedReason,
    tollVehicleCategory: resolvedTollVehicleCategory,
    tollDuplicatesRemoved: resolvedTollDuplicatesRemoved,
    tollReturnDiscountApplied: resolvedTollReturnDiscountApplied,
    statePermitTax: intel.statePermitTax || 0,
    himachalEntryFee: intel.himachalEntryFee || 0,
    stateRoutePath: (intel.stateRoutePath as string[]) || [originState],
    statePermitBreakdown: (intel.statePermitBreakdown as StatePermitBreakdownItem[]) || [],
    estimatedTollsAndTaxes:
      (intel.statePermitTax || 0) + (intel.himachalEntryFee || 0) + resolvedEstimatedTollInr,
    tollsAndTaxes:
      (intel.statePermitTax || 0) + (intel.himachalEntryFee || 0) + appliedHighwayToll,
    hillStationCharge: intel.hillStationCharge || 0,
    isHillRoute: Boolean(intel.isHillAreaRoute || isHillRoute),
    pickupIsHill,
    dropIsHill,
    hillTier,
    hillRateMultiplier,
    hillTierLabel,
    isInterState,
    originState,
    destState,
    expresswayName: regionalCorridorName || tollInfo.expresswayName,
    tollPlazaCount: resolvedTollPlazaBreakdown.length,
    tollPlazas: resolvedTollPlazaBreakdown.map((p) => p.name),
    extraKmRate: extraKmRateUsed,
    extraHourRate,
    addonsTotal,
    gstAmount,
    totalFare,
    originalMarketFare,
    savingsAmount,
    savingsPercent,
    advanceFare,
    balanceDue,
    daysCount,
    days: daysCount,
    ratePerKm,
    leadTimeTier: compatLeadTier,
    leadTimeMultiplier: intel.leadTime?.multiplier || 1.0,
    leadTimeLabel: intel.leadTime?.label || 'Standard Window',
    estimatedDropTime: intel.estimatedDropTime || '',
    isLateNightDrop: Boolean(intel.isLateNightDrop),
    isEarlyOrNightPickup: Boolean(intel.isEarlyOrNightPickup),
    isOuterRoute: Boolean(intel.isOuterRoute),
    pickupIsOuter: intel.locationCategories?.pickupCategory === 'outer_city',
    dropIsOuter: intel.locationCategories?.dropCategory === 'outer_city',
    routeTierMultiplier: intel.dynamicDemand?.multiplier || 1.0,
    routeTierLabel: regionalEngineName || 'Highway Corridor',
    isHillAreaRoute: Boolean(intel.isHillAreaRoute || isHillRoute),
    effectiveRatePerKm: ratePerKm,
    isDropHillArea: dropIsHill,
    isPickupHillArea: pickupIsHill,
    extraKmRateUsed,
    extraKmCharge: sliderExtraFare,
    originalFare: originalMarketFare,
    discountAmount: savingsAmount,
    advanceAmount: advanceFare,
    promoDiscount: appliedPromoDiscount,
    promoCodeApplied,
    totalFareBeforePromo,
    terrainBadge: hillTier !== 'none' ? hillTierLabel : '',
    routeDemandBadge:
      regionalEngineName ||
      (intel.dynamicDemand?.factors?.length ? intel.dynamicDemand.factors[0] : 'Standard Fair Rate'),
    bookingLeadBadge: intel.leadTime?.label || 'Standard Window',
    competitorRates,
    isRegionalPricingActive: isRegionalTrip,
    isRegionalFixedRoute,
    regionalEngineName,
    regionalCorridorName,
    regionalTollPolicyNote,
    regionalCompetitorLabel,
    stateTaxDays: intel.stateTaxDays || 1,
    delhiMcdToll: intel.delhiMcdToll || 0,
    waitingCharge: intel.waitingCharge || 0,
    billableWaitMinutes: intel.billableWaitMinutes || 0,
    extraStopsCharge: intel.extraStopsCharge || 0,
    validStopsCount: intel.validStopsCount || 0,
    positioningDistanceKm: intel.positioningDistanceKm || 0,
    positioningCharge: intel.positioningCharge || 0,
    emptyReturnDeadheadKm: intel.emptyReturnDeadheadKm || 0,
    emptyReturnCost: intel.emptyReturnCost || 0,
    isDifficultMountainRoute: Boolean(intel.isDifficultMountainRoute),
    locationCategories: intel.locationCategories,
    dynamicDemand: intel.dynamicDemand,
    seasonalEvent: intel.seasonalEvent,
    competitorBenchmark: intel.competitorBenchmark,
    profitFloorProtected: Boolean(intel.profitFloorProtected),
    requiresManualQuote: false,
    routeVerified: true,
    pricingVersion: intel.pricingVersion || 1,
    pricingVersionLabel: intel.pricingVersionLabel || 'v1.0-intelligent-engine',
    cancellationPolicy: intel.cancellationPolicy || 'Free cancellation up to 6 hours before pickup',
    tollsExtraActuals: false,
    tollPolicyText:
      tripType === 'local'
        ? 'Local Package · Parking Extra'
        : resolvedTollVerificationStatus === 'UNVERIFIED'
        ? 'Toll UNVERIFIED (Actual route/rate unavailable) · Parking Extra'
        : resolvedTollVerificationStatus === 'PARTIALLY_VERIFIED'
        ? `Verified Tolls Included (${resolvedUnverifiedPlazaCount} Plaza Unverified) · Parking Extra`
        : appliedHighwayToll > 0
        ? `All-Inclusive (${resolvedTollPlazaBreakdown.length} Verified Toll Plaza${resolvedTollPlazaBreakdown.length === 1 ? '' : 's'} Included) · Parking Extra`
        : 'All-Inclusive (₹0 Verified Highway Toll) · Parking Extra'
  };
  return sanitizePublicFareBreakdown(publicFarePayload as FareCalculationResult & { internalCostAndProfit?: unknown }) as FareCalculationResult;
}

/**
 * Universal calculateTripFare function supporting both positional arguments
 * (used in CabSelector.tsx) and object-based arguments (used elsewhere).
 */
export function calculateTripFare(
  cabIdOrParams:
    | CabCategoryId
    | {
        tripType: TripType;
        cabId: CabCategoryId;
        distanceKm: number;
        extraKm?: number;
        pickupCity?: string;
        dropCity?: string;
        stops?: Array<string | { location: string; haltMinutes?: number }>;
        waitingMinutes?: number;
        pickupDate?: string;
        pickupTime?: string;
        returnDate?: string;
        returnTime?: string;
        localPackageId?: string;
        includeTolls?: boolean;
        estimatedTollInr?: number;
        addonCarrier?: boolean;
        addonPet?: boolean;
        addonAssuredModel?: boolean;
        days?: number;
        promoCode?: string;
        promoDiscount?: number | boolean;
        customerName?: string;
        routeGeometry?: Array<[number, number]>;
        routeVerified?: boolean;
      },
  tripType?: TripType,
  distanceKm?: number,
  days?: number,
  localPackageId?: string,
  pickupCity?: string,
  dropCity?: string,
  includeTolls?: boolean,
  pickupDate?: string,
  pickupTime?: string,
  extraKm?: number,
  promoDiscount?: number | boolean,
  routeGeometry?: Array<[number, number]>,
  returnTime?: string,
  stops?: Array<string | { location: string; haltMinutes?: number }>,
  waitingMinutes?: number
): FareCalculationResult {
  if (typeof cabIdOrParams === 'object' && cabIdOrParams !== null) {
    return computeTripFare(cabIdOrParams);
  }

  const cabId = cabIdOrParams as CabCategoryId;
  let computedReturnDate: string | undefined = undefined;
  if ((tripType === 'roundtrip' || tripType === 'multiday') && days && days > 1 && pickupDate) {
    try {
      const p = new Date(pickupDate);
      if (!isNaN(p.getTime())) {
        p.setDate(p.getDate() + (days - 1));
        computedReturnDate = p.toISOString().split('T')[0];
      }
    } catch {}
  }

  return computeTripFare({
    cabId,
    tripType: tripType || 'oneway',
    distanceKm: Number(distanceKm || 0),
    extraKm: Number(extraKm || 0),
    pickupCity: pickupCity || '',
    dropCity: dropCity || '',
    stops: stops || [],
    waitingMinutes: waitingMinutes || 0,
    pickupDate: pickupDate || new Date().toISOString().split('T')[0],
    pickupTime: pickupTime || '',
    returnDate: computedReturnDate,
    returnTime: returnTime || '',
    days,
    localPackageId: localPackageId || '8h_80k',
    includeTolls: includeTolls !== undefined ? includeTolls : true,
    promoDiscount: promoDiscount || 0,
    routeGeometry
  });
}

export function formatINR(val: number): string {
  return '₹' + Math.round(val).toLocaleString('en-IN');
}

export function buildBookingFareSnapshot(
  fare: FareCalculationResult,
  provider = 'google_maps'
) {
  return {
    capturedAt: new Date().toISOString(),
    provider,
    actualRoadDistanceKm: fare.distanceKm,
    billedDistanceKm: fare.billedDistanceKm,
    ratePerKm: fare.ratePerKm,
    extraKmRate: fare.extraKmRate,
    baseFare: fare.baseFare,
    driverAllowance: fare.driverAllowance,
    nightCharges: fare.nightCharges,
    highwayToll: fare.highwayToll,
    tollVerificationStatus: fare.tollVerificationStatus,
    tollPlazaBreakdown: fare.tollPlazaBreakdown,
    unverifiedTollPlazaCount: fare.unverifiedTollPlazaCount,
    statePermitTax: fare.statePermitTax,
    himachalEntryFee: fare.himachalEntryFee || 0,
    hillStationCharge: fare.hillStationCharge,
    waitingCharge: fare.waitingCharge || 0,
    extraStopsCharge: fare.extraStopsCharge || 0,
    gstAmount: fare.gstAmount,
    discountAmount: fare.promoDiscount,
    totalFare: fare.totalFare,
    pricingVersion: fare.pricingVersion || 1
  };
}

