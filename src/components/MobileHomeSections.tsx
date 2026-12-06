import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Car,
  Check,
  CheckCircle2,
  ChevronRight,
  FileText,
  Info,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  Plane,
  Repeat,
  ShieldCheck,
  Star,
  User
} from 'lucide-react';
import { BookingRecord, CabVehicle, CustomerUser, TripType } from '../types';
import { buildDynamicFleetList } from '../data/cabsFleet';
import { POPULAR_ROUTES, PopularRouteDeal } from '../data/indianCities';
import {
  computeTripFare,
  FareCalculationResult,
  formatINR
} from '../utils/fareCalculator';
import { getAdminPricingConfigSync } from '../utils/googleMapsService';
import {
  getVehicleTollFromEstimate,
  TollGuruEstimateResult
} from '../utils/tollGuruService';
import { buildWhatsAppSchemeUrl, triggerWhatsAppDeepLink } from '../utils/whatsapp';
import { SAFAR_CONTACT_INFO } from './AboutAndHelpViews';
import { loadStoredReviews, Review } from './CustomerReviews';
import { motion } from 'motion/react';
import { EDITORIAL_EASE } from './MotionPrimitives';
import destAgraImg from '../assets/images/dest_agra_taj_drive_1796063406848.jpg';
import destJaipurImg from '../assets/images/dest_jaipur_amber_palace_1796063407837.jpg';
import destRishikeshImg from '../assets/images/dest_rishikesh_ganga_hills_1796063407795.jpg';
import destManaliImg from '../assets/images/dest_manali_himalayan_road_1796063408984.jpg';

interface HomeTopContextBarProps {
  currentUser: CustomerUser | null;
  activeTripsCount: number;
  onOpenLogin: () => void;
  onOpenProfile: () => void;
  onOpenRides: () => void;
  onOpenDriverPartner?: () => void;
}

export const HomeTopContextBar: React.FC<HomeTopContextBarProps> = ({
  currentUser,
  activeTripsCount,
  onOpenLogin,
  onOpenProfile,
  onOpenRides
}) => {
  return (
    <div className="bg-gradient-to-r from-white via-[#FDFBF7] to-sky-50/75 border border-sky-200/80 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-2xs">
      <button
        type="button"
        onClick={currentUser ? onOpenProfile : onOpenLogin}
        className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
      >
        <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-800 border border-sky-200 font-bold text-sm flex items-center justify-center shrink-0">
          {currentUser ? currentUser.name.charAt(0).toUpperCase() : <User className="w-4 h-4" />}
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold text-slate-900 truncate group-hover:text-sky-800 transition-colors">
            {currentUser ? `Welcome back, ${currentUser.name.split(' ')[0]}` : 'Sign in with mobile OTP'}
          </div>
          <div className="text-xs text-slate-500 truncate flex items-center gap-1.5">
            {currentUser ? (
              <>
                <span className="font-mono tabular-nums">+91 {currentUser.phone}</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-semibold">Verified Account</span>
              </>
            ) : (
              <span>Saved trip history · Instant GST invoices · Live driver contact</span>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center gap-2 shrink-0">
        {activeTripsCount > 0 ? (
          <button
            type="button"
            onClick={onOpenRides}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 font-bold text-xs transition cursor-pointer whitespace-nowrap"
          >
            {activeTripsCount} Active {activeTripsCount === 1 ? 'Ride' : 'Rides'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenRides}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200/90 text-sky-900 font-bold text-xs transition cursor-pointer whitespace-nowrap flex items-center gap-1.5"
          >
            <Calendar className="w-3.5 h-3.5 text-sky-700 shrink-0" />
            <span>My Rides</span>
          </button>
        )}
      </div>
    </div>
  );
};

interface ActiveRideDutyBannerProps {
  booking: BookingRecord;
  onTrackLive: (booking: BookingRecord) => void;
  onViewReceipt: (booking: BookingRecord) => void;
  onViewAllRides: () => void;
}

export const ActiveRideDutyBanner: React.FC<ActiveRideDutyBannerProps> = ({
  booking,
  onTrackLive,
  onViewReceipt,
  onViewAllRides
}) => {
  const statusLabel = booking.driverName
    ? 'Driver Allotted'
    : booking.status === 'confirmed'
    ? 'Booking Confirmed'
    : 'Dispatch Pending';

  const driverPhoneClean = (booking.driverPhone || '').replace(/\D/g, '');
  const callHref = driverPhoneClean.length >= 10 ? `tel:+91${driverPhoneClean.slice(-10)}` : SAFAR_CONTACT_INFO.telHref;

  return (
    <section
      aria-label="Active ride and duty details"
      className="bg-gradient-to-br from-sky-50 via-[#FDFBF7] to-amber-50/55 text-slate-900 rounded-3xl p-4 sm:p-5 shadow-sm border border-sky-200/90 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-sky-800 font-bold">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>{statusLabel}</span>
            <span aria-hidden="true" className="text-sky-300">·</span>
            <span className="font-mono text-slate-600">{booking.id}</span>
          </div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-950 tracking-tight mt-1 truncate">
            {booking.pickupCity.split(',')[0]} → {booking.dropCity.split(',')[0]}
          </h2>
          <p className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>{booking.pickupDate}</span>
            <span aria-hidden="true">·</span>
            <span>{booking.pickupTime}</span>
            <span aria-hidden="true">·</span>
            <span>{booking.cabName}</span>
          </p>
        </div>

        <div className="text-right shrink-0">
          <div className="text-[11px] text-slate-500 font-semibold">Total Fare</div>
          <div className="text-base sm:text-lg font-extrabold text-sky-900 font-mono tabular-nums">
            {formatINR(booking.totalFare)}
          </div>
          <div className="text-[11px] text-slate-600 font-mono tabular-nums">
            Due {formatINR(booking.balanceDue)}
          </div>
        </div>
      </div>

      {/* Assigned Driver / Duty Strip */}
      <div className="bg-white border border-sky-200/80 rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-500 font-semibold">Assigned Chauffeur &amp; Vehicle</div>
          {booking.driverName ? (
            <div className="text-xs sm:text-sm font-bold text-slate-900 truncate mt-0.5">
              {booking.driverName}
              {booking.driverVehicleNo ? ` · ${booking.driverVehicleNo}` : ''}
            </div>
          ) : (
            <div className="text-xs font-semibold text-amber-800 mt-0.5">
              Chauffeur details will be shared on WhatsApp 2–4 hrs before pickup
            </div>
          )}
        </div>
        <a
          href={callHref}
          className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 transition"
        >
          <Phone className="w-3.5 h-3.5 shrink-0" />
          <span>{booking.driverPhone ? 'Call Driver' : 'Call Desk'}</span>
        </a>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => onTrackLive(booking)}
          className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Navigation className="w-3.5 h-3.5 shrink-0" />
          <span>Track Trip</span>
        </button>
        <button
          type="button"
          onClick={() => onViewReceipt(booking)}
          className="min-h-[42px] px-3 py-2 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 font-semibold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <FileText className="w-3.5 h-3.5 text-sky-700 shrink-0" />
          <span>Receipt</span>
        </button>
        <button
          type="button"
          onClick={onViewAllRides}
          className="min-h-[42px] px-3 py-2 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 font-semibold text-xs flex items-center justify-center gap-1 transition cursor-pointer"
        >
          <span>All Rides</span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>
    </section>
  );
};

interface QuickServiceGridProps {
  tripType: TripType;
  onSelectMode: (mode: TripType) => void;
}

export const QuickServiceGrid: React.FC<QuickServiceGridProps> = ({ tripType, onSelectMode }) => {
  const services: Array<{
    id: TripType;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'oneway', title: 'One-Way', subtitle: 'Zero return fare', icon: Navigation },
    { id: 'roundtrip', title: 'Round Trip', subtitle: 'Multi-city & return', icon: Repeat },
    { id: 'local', title: 'Local Rental', subtitle: '4h / 8h / 12h city', icon: Car },
    { id: 'airport', title: 'Airport Cab', subtitle: 'Pickup & drop 24×7', icon: Plane }
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      {services.map((svc, idx) => {
        const IconComp = svc.icon;
        const isActive =
          tripType === svc.id ||
          (svc.id === 'roundtrip' && (tripType === 'multiday' || tripType === 'custom'));
        return (
          <motion.button
            key={svc.id}
            type="button"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: idx * 0.05, ease: EDITORIAL_EASE }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => onSelectMode(svc.id)}
            className={`relative min-h-[68px] p-3.5 rounded-2xl text-left transition-colors cursor-pointer border flex items-center gap-3 overflow-hidden ${
              isActive
                ? 'text-white border-sky-700 shadow-sm'
                : 'bg-white text-slate-900 border-sky-100 hover:border-sky-300'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId="quickServiceActiveBg"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="absolute inset-0 bg-sky-700 rounded-2xl"
              />
            )}
            <div
              className={`relative z-10 w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 ${
                isActive ? 'bg-amber-400 text-slate-950 scale-105' : 'bg-sky-50 text-sky-700'
              }`}
            >
              <IconComp className="w-5 h-5" />
            </div>
            <div className="relative z-10 min-w-0">
              <div className="text-xs sm:text-sm font-extrabold leading-tight truncate">{svc.title}</div>
              <div
                className={`text-[11px] mt-0.5 truncate ${
                  isActive ? 'text-sky-100' : 'text-slate-500'
                }`}
              >
                {svc.subtitle}
              </div>
            </div>
          </motion.button>
        );
      })}
    </div>
  );
};

interface HomeFleetPreviewStripProps {
  tripType: TripType;
  pickupCity: string;
  dropCity: string;
  distanceKm: number;
  tripDays: number;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  localPackageId: string;
  includeTolls?: boolean;
  estimatedTollInr?: number;
  tollGuruEstimate?: TollGuruEstimateResult | null;
  routeRequiresManualQuote: boolean;
  onSelectCab: (cab: CabVehicle, fare: FareCalculationResult) => void;
  onExploreAllCabs: () => void;
}

export const HomeFleetPreviewStrip: React.FC<HomeFleetPreviewStripProps> = ({
  tripType,
  pickupCity,
  dropCity,
  distanceKm,
  tripDays,
  pickupDate,
  pickupTime,
  returnDate,
  localPackageId,
  includeTolls = false,
  estimatedTollInr = 0,
  tollGuruEstimate = null,
  routeRequiresManualQuote,
  onSelectCab,
  onExploreAllCabs
}) => {
  const [pricingRevision, setPricingRevision] = useState(0);

  useEffect(() => {
    const handlePricingUpdated = () => setPricingRevision((r) => r + 1);
    window.addEventListener('safar_pricing_config_updated', handlePricingUpdated);
    return () => window.removeEventListener('safar_pricing_config_updated', handlePricingUpdated);
  }, []);

  const featuredCabs = useMemo(() => {
    const adminCfg = getAdminPricingConfigSync();
    const allCabs = buildDynamicFleetList(adminCfg);
    const preferredIds = ['hatchback', 'dzire', 'ertiga', 'innova_crysta'];
    const picked = preferredIds
      .map((id) => allCabs.find((c) => c.id === id))
      .filter((c): c is CabVehicle => Boolean(c));
    return picked.length >= 3 ? picked : allCabs.slice(0, 4);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingRevision]);

  const fareMap = useMemo(() => {
    const activeTollSource =
      tripType === 'local' ? 'local_default' : tollGuruEstimate?.source || undefined;
    const isLiveServerToll =
      activeTollSource === 'tollguru' || activeTollSource === 'google_routes';
    return featuredCabs.map((cab) => {
      const vehicleToll = getVehicleTollFromEstimate(tollGuruEstimate, cab.id);
      const fare = computeTripFare({
        tripType,
        cabId: cab.id,
        distanceKm: Math.max(distanceKm || 150, 40),
        pickupCity,
        dropCity,
        days: tripDays,
        pickupDate,
        pickupTime,
        returnDate: tripType === 'roundtrip' || tripType === 'multiday' ? returnDate : undefined,
        localPackageId,
        includeTolls,
        estimatedTollInr: isLiveServerToll
          ? vehicleToll.tagCost
          : activeTollSource === 'local_default'
          ? 0
          : cab.id === 'tempo'
          ? Math.round(estimatedTollInr * 1.65)
          : estimatedTollInr,
        estimatedCashTollInr: isLiveServerToll ? vehicleToll.cashCost : 0,
        tollSource: activeTollSource,
        routeVerified: !routeRequiresManualQuote
      });
      return { cab, fare };
    });
  }, [
    featuredCabs,
    tripType,
    distanceKm,
    pickupCity,
    dropCity,
    tripDays,
    pickupDate,
    pickupTime,
    returnDate,
    localPackageId,
    includeTolls,
    estimatedTollInr,
    tollGuruEstimate,
    routeRequiresManualQuote
  ]);

  const routeCaption =
    tripType === 'local'
      ? `${pickupCity.split(',')[0] || 'City'} Local Rental`
      : `${pickupCity.split(',')[0] || 'Pickup'} → ${dropCity.split(',')[0] || 'Drop'}`;

  return (
    <section className="space-y-4" aria-label="Available commercial AC cab categories">
      <div className="flex items-end justify-between gap-3 px-0.5">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 tracking-tight">
            Our Verified Commercial Fleet
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 truncate mt-1">
            {routeCaption} · Yellow-plate AITP cabs · {includeTolls ? 'Toll tax included in total' : 'Toll & parking extra at actuals'}
          </p>
        </div>
        <button
          type="button"
          onClick={onExploreAllCabs}
          className="text-xs sm:text-sm font-bold text-amber-800 hover:text-amber-950 whitespace-nowrap shrink-0 flex items-center gap-1 py-1 cursor-pointer"
        >
          <span>Compare All Cabs</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <div className="flex lg:grid lg:grid-cols-4 gap-3.5 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 lg:mx-0 lg:px-0 snap-x snap-mandatory">
        {fareMap.map(({ cab, fare }, idx) => (
          <motion.div
            key={cab.id}
            initial={{ opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.42, delay: idx * 0.05, ease: EDITORIAL_EASE }}
            className="safar-card-lift group snap-start shrink-0 w-[252px] lg:w-auto bg-white border border-stone-200/90 rounded-2xl overflow-hidden flex flex-col justify-between hover:border-amber-400"
          >
            <div>
              <div className="relative h-32 w-full bg-stone-100 overflow-hidden">
                <img
                  src={cab.image}
                  alt={cab.name}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-transparent to-transparent" />
                <div className="absolute bottom-2.5 left-3 right-3 text-[11px] font-semibold text-white/95 truncate">
                  {cab.capacityPassengers} Seats · {cab.capacityLuggage} Suitcases · AC
                </div>
              </div>

              <div className="p-4 space-y-1">
                <div className="text-sm font-extrabold text-slate-950 leading-snug truncate">
                  {cab.name}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {cab.models}
                </div>
              </div>
            </div>

            <div className="px-4 pb-4 pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-slate-500 font-medium">
                  {routeRequiresManualQuote ? 'Starts from' : 'Est. Fare'}
                </div>
                <motion.div
                  key={`${cab.id}-${fare.totalFare}`}
                  initial={{ opacity: 0.4, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24 }}
                  className="text-base font-extrabold text-slate-950 font-mono tabular-nums"
                >
                  {routeRequiresManualQuote ? formatINR(cab.minFare ?? 1299) : formatINR(fare.totalFare)}
                </motion.div>
              </div>
              <button
                type="button"
                onClick={() =>
                  routeRequiresManualQuote ? onExploreAllCabs() : onSelectCab(cab, fare)
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-sky-700 hover:bg-amber-400 text-white hover:text-slate-950 font-bold text-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                Select Cab →
              </button>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  );
};

interface CuratedDestinationItem {
  id: string;
  title: string;
  from: string;
  to: string;
  highwayNote: string;
  distanceKm: number;
  duration: string;
  startingPrice: number;
  image: string;
  imageAlt: string;
}

const CURATED_DESTINATIONS: CuratedDestinationItem[] = [
  {
    id: 'delhi-agra',
    title: 'Agra & Taj Mahal',
    from: 'Delhi NCR',
    to: 'Agra',
    highwayNote: 'Yamuna Expressway · Same-day or one-way',
    distanceKm: 230,
    duration: '3.5 hrs',
    startingPrice: 2377,
    image: destAgraImg,
    imageAlt: 'Taj Mahal at sunrise framed through red sandstone arches in Agra'
  },
  {
    id: 'delhi-jaipur',
    title: 'Jaipur Royal Heritage',
    from: 'Delhi NCR',
    to: 'Jaipur',
    highwayNote: 'Delhi–Mumbai Expressway · Pink City',
    distanceKm: 275,
    duration: '4.5 hrs',
    startingPrice: 2793,
    image: destJaipurImg,
    imageAlt: 'Amber Fort overlooking Maota Lake in Jaipur Rajasthan'
  },
  {
    id: 'delhi-rishikesh',
    title: 'Haridwar & Rishikesh',
    from: 'Delhi NCR',
    to: 'Rishikesh',
    highwayNote: 'Ganga Aarti & foothills · Family SUVs',
    distanceKm: 240,
    duration: '4.5 hrs',
    startingPrice: 2599,
    image: destRishikeshImg,
    imageAlt: 'Turquoise Ganga river and suspension bridge in Rishikesh Uttarakhand'
  },
  {
    id: 'delhi-shimla',
    title: 'Shimla & Manali Hills',
    from: 'Delhi NCR',
    to: 'Shimla',
    highwayNote: 'Experienced hill drivers · Innova & Ertiga',
    distanceKm: 345,
    duration: '7.5 hrs',
    startingPrice: 4199,
    image: destManaliImg,
    imageAlt: 'Scenic pine-lined Himalayan mountain highway in Himachal Pradesh'
  }
];

interface CuratedDestinationsShowcaseProps {
  onSelectDestination: (route: PopularRouteDeal) => void;
  onViewAllRoutes: () => void;
}

export const CuratedDestinationsShowcase: React.FC<CuratedDestinationsShowcaseProps> = ({
  onSelectDestination,
  onViewAllRoutes
}) => {
  return (
    <section className="space-y-4" aria-label="Popular Indian road trip destinations">
      <div className="flex items-end justify-between gap-3 px-0.5">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 tracking-tight">
            Popular Highway Getaways
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Tap any destination to load instant one-way &amp; round-trip cab fares.
          </p>
        </div>
        <button
          type="button"
          onClick={onViewAllRoutes}
          className="text-xs sm:text-sm font-bold text-amber-800 hover:text-amber-950 whitespace-nowrap shrink-0 flex items-center gap-1 py-1 cursor-pointer"
        >
          <span>All 150+ Routes</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <div className="flex lg:grid lg:grid-cols-4 gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 lg:mx-0 lg:px-0 snap-x snap-mandatory">
        {CURATED_DESTINATIONS.map((dest, idx) => (
          <motion.button
            key={dest.id}
            type="button"
            initial={{ opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.42, delay: idx * 0.05, ease: EDITORIAL_EASE }}
            onClick={() =>
              onSelectDestination({
                from: dest.from,
                to: dest.to,
                distanceKm: dest.distanceKm,
                duration: dest.duration,
                startingPrice: dest.startingPrice,
                popularCar: 'AC Sedan (Dzire / Etios)',
                badge: dest.highwayNote
              })
            }
            className="safar-card-lift group snap-start shrink-0 w-[264px] lg:w-auto bg-white border border-stone-200/90 hover:border-amber-400 rounded-2xl overflow-hidden text-left flex flex-col justify-between cursor-pointer"
          >
            <div>
              <div className="aspect-[4/3] w-full bg-stone-100 overflow-hidden">
                <img
                  src={dest.image}
                  alt={dest.imageAlt}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-105"
                />
              </div>
              <div className="p-4 space-y-1.5">
                <div className="text-[11px] font-semibold text-amber-800">
                  {dest.from} → {dest.to}
                </div>
                <div className="text-base font-extrabold text-slate-950 leading-snug group-hover:text-amber-800 transition-colors">
                  {dest.title}
                </div>
                <div className="text-xs text-slate-500 leading-relaxed">
                  {dest.highwayNote}
                </div>
              </div>
            </div>

            <div className="px-4 pb-4 pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
              <div className="text-xs text-slate-500 font-mono tabular-nums">
                {dest.distanceKm} km · {dest.duration}
              </div>
              <div className="text-sm font-extrabold text-slate-950 font-mono tabular-nums flex items-center gap-1">
                <span>{formatINR(dest.startingPrice)}</span>
                <ArrowRight className="w-3.5 h-3.5 text-amber-700 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </div>
          </motion.button>
        ))}
      </div>
    </section>
  );
};

export const HowSafarWorksAndGuarantee: React.FC = () => {
  const steps = [
    {
      num: '01',
      title: 'Lock your cab with 20% advance',
      body: 'Choose Sedan, Ertiga, or Innova Crysta and pay 20% securely via UPI, GPay, PhonePe, or Card. Pay the remaining 80% directly after the trip.'
    },
    {
      num: '02',
      title: 'Chauffeur & cab details on WhatsApp',
      body: 'Commercial yellow-plate vehicle number and verified chauffeur contact are sent to your WhatsApp 2–4 hours prior to pickup.'
    },
    {
      num: '03',
      title: 'Transparent billing & instant GST invoice',
      body: 'No last-minute haggling or unannounced surcharges. Download your official GST tax invoice anytime from My Rides.'
    }
  ];

  const includedItems = [
    'Clean AC commercial cab (AITP verified)',
    'Fuel charges & highway driver allowance',
    'Doorstep pickup & drop within city limits',
    '24×7 human dispatch helpline during trip'
  ];

  const transparentExtras = [
    'FASTag / Highway toll charges (as per actuals)',
    'State border entry tax (for inter-state trips)',
    'Airport, railway or monument parking tickets'
  ];

  return (
    <section
      aria-label="How Safar India Cabs booking and fare transparency works"
      className="bg-white border border-stone-200/90 rounded-3xl p-5 sm:p-8 lg:p-9"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
        {/* Left: 3-Step Editorial Process */}
        <div className="lg:col-span-7 space-y-5">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-amber-800">
              Simple &amp; Reliable Dispatch
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 tracking-tight mt-1">
              How booking works with Safar India Cabs
            </h2>
          </div>

          <div className="divide-y divide-stone-200/80">
            {steps.map((step) => (
              <div key={step.num} className="py-4 first:pt-1 last:pb-0 flex items-start gap-4">
                <div className="font-mono text-sm font-bold text-amber-700 pt-0.5 shrink-0 tabular-nums">
                  {step.num}
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-950">
                    {step.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {step.body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Clear Included vs Excluded Ledger */}
        <div className="lg:col-span-5 bg-[#FAF9F6] border border-stone-200/80 rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">
              Included in Base Fare
            </div>
            <ul className="space-y-2.5">
              {includedItems.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-800">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pt-4 border-t border-stone-200/90 space-y-3">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>Paid Directly at Actuals</span>
            </div>
            <ul className="space-y-2">
              {transparentExtras.map((item) => (
                <li key={item} className="flex items-start gap-2 text-xs text-slate-600">
                  <span aria-hidden="true" className="text-amber-700 font-bold">·</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
};

interface HomeTravelerTrustStripProps {
  onOpenReviews: () => void;
}

export const HomeTravelerTrustStrip: React.FC<HomeTravelerTrustStripProps> = ({
  onOpenReviews
}) => {
  const [reviews, setReviews] = useState<Review[]>(() => loadStoredReviews());

  useEffect(() => {
    const sync = () => setReviews(loadStoredReviews());
    window.addEventListener('safar-reviews-updated', sync);
    return () => window.removeEventListener('safar-reviews-updated', sync);
  }, []);

  const topThree = reviews.slice(0, 3);
  const avgRating = (
    reviews.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) / Math.max(1, reviews.length)
  ).toFixed(1);

  return (
    <section className="space-y-4" aria-label="Verified passenger experiences">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 px-0.5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
            <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0" />
            <span className="font-mono tabular-nums">{avgRating} / 5.0</span>
            <span aria-hidden="true" className="text-stone-400">·</span>
            <span className="text-slate-600 font-medium">Verified intercity &amp; airport passengers</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 tracking-tight mt-1">
            Recent Passenger Feedback
          </h2>
        </div>

        <button
          type="button"
          onClick={onOpenReviews}
          className="text-xs sm:text-sm font-bold text-amber-800 hover:text-amber-950 whitespace-nowrap self-start sm:self-auto flex items-center gap-1 py-1 cursor-pointer"
        >
          <span>Read All &amp; Write a Review</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {topThree.map((rev) => (
          <article
            key={rev.id}
            className="bg-white border border-stone-200/90 rounded-2xl p-5 flex flex-col justify-between space-y-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-0.5" aria-label={`${rev.rating} out of 5 stars`}>
                  {Array.from({ length: rev.rating }).map((_, idx) => (
                    <Star key={idx} className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  ))}
                </div>
                <span className="text-[11px] text-slate-400 font-medium">{rev.date}</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                “{rev.review}”
              </p>
            </div>

            <div className="pt-3 border-t border-stone-100">
              <div className="text-xs font-extrabold text-slate-950 flex items-center gap-1.5">
                <span>{rev.name}</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                {rev.route} · {rev.car}
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
};

interface QuickWhatsAppConciergeCardProps {
  tripType: TripType;
  pickupCity: string;
  dropCity: string;
  pickupDate: string;
  pickupTime: string;
}

export const QuickWhatsAppConciergeCard: React.FC<QuickWhatsAppConciergeCardProps> = ({
  tripType,
  pickupCity,
  dropCity,
  pickupDate,
  pickupTime
}) => {
  const prefilledMessage =
    tripType === 'local'
      ? `Hi SafarIndiaCabs, I want to book a Local Rental cab in ${pickupCity || 'my city'} on ${pickupDate || 'today'} (${pickupTime || 'flexible time'}). Please share the best fare.`
      : `Hi SafarIndiaCabs, I want to book a ${tripType.toUpperCase()} cab from ${pickupCity || 'Pickup'} to ${dropCity || 'Destination'} on ${pickupDate || 'upcoming date'} at ${pickupTime || 'preferred time'}. Please share cab availability & fare.`;

  const whatsappUrl = buildWhatsAppSchemeUrl(prefilledMessage);

  return (
    <section
      aria-label="24/7 Dispatch Desk and WhatsApp Booking"
      className="bg-gradient-to-br from-sky-50 via-[#FDFBF7] to-amber-50/70 text-slate-900 border border-sky-200/90 rounded-3xl p-5 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-5 shadow-2xs"
    >
      <div className="space-y-1.5 min-w-0">
        <div className="text-xs font-bold text-sky-800 flex items-center gap-1.5">
          <Phone className="w-3.5 h-3.5 text-sky-700 shrink-0" />
          <span>24×7 Human Dispatch Desk · Burari, North Delhi</span>
        </div>
        <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 tracking-tight">
          Planning a custom family tour, wedding fleet, or urgent airport pickup?
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-2xl">
          Message our operations desk directly on WhatsApp or call us anytime for multi-day Char Dham / hill itineraries, Tempo Travellers, or instant dispatch.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:flex items-center gap-2.5 shrink-0">
        <a
          href={whatsappUrl}
          onClick={(e) => triggerWhatsAppDeepLink(e, prefilledMessage)}
          className="min-h-[46px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer whitespace-nowrap shadow-xs"
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span>WhatsApp Desk</span>
        </a>
        <a
          href={SAFAR_CONTACT_INFO.telHref}
          className="min-h-[46px] px-5 py-2.5 rounded-xl bg-white hover:bg-sky-50 border border-sky-200 text-slate-900 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition whitespace-nowrap shadow-2xs"
        >
          <Phone className="w-4 h-4 text-sky-700 shrink-0" />
          <span className="font-mono tabular-nums">{SAFAR_CONTACT_INFO.phoneDisplay}</span>
        </a>
      </div>
    </section>
  );
};

interface HomeRoutesAndPartnerHubProps {
  onSelectRoute: (route: PopularRouteDeal) => void;
  onViewAllRoutes: () => void;
  onOpenDriverPartner?: () => void;
  onOpenRides: () => void;
  onOpenHelp: () => void;
}

export const HomeRoutesAndPartnerHub: React.FC<HomeRoutesAndPartnerHubProps> = ({
  onSelectRoute,
  onViewAllRoutes,
  onOpenRides,
  onOpenHelp
}) => {
  const topRoutes = POPULAR_ROUTES.slice(0, 8);

  return (
    <div className="space-y-6">
      {/* Top Popular Fixed-Fare Corridors */}
      <section className="space-y-4" aria-label="Popular one-way fixed-fare routes">
        <div className="flex items-end justify-between gap-2 px-0.5">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 tracking-tight">
              Fixed-Fare One-Way Corridors
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              Zero return charges across Bihar, Jharkhand, Delhi NCR, UP &amp; Rajasthan
            </p>
          </div>
          <button
            type="button"
            onClick={onViewAllRoutes}
            className="text-xs sm:text-sm font-bold text-amber-800 hover:text-amber-950 whitespace-nowrap shrink-0 flex items-center gap-1 py-1 cursor-pointer"
          >
            <span>All Routes</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-white border border-stone-200/90 rounded-3xl overflow-hidden grid grid-cols-1 md:grid-cols-2 md:divide-x divide-stone-100">
          {topRoutes.map((route, idx) => (
            <button
              key={`${route.from}-${route.to}-${idx}`}
              type="button"
              onClick={() => onSelectRoute(route)}
              className="group w-full min-h-[68px] px-4 sm:px-5 py-3.5 border-b border-stone-100 hover:bg-amber-50/40 active:bg-amber-50/70 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-stone-100 group-hover:bg-amber-100 text-slate-700 flex items-center justify-center shrink-0 transition-colors">
                  <MapPin className="w-4 h-4 text-amber-700" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-950 truncate flex items-center gap-1.5">
                    <span>{route.from}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-amber-700 group-hover:translate-x-0.5 transition-transform shrink-0" />
                    <span>{route.to}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                    <span className="font-mono tabular-nums">{route.distanceKm} km</span>
                    <span aria-hidden="true">·</span>
                    <span>{route.duration}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{route.popularCar}</span>
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0 flex items-center gap-2">
                <div>
                  <div className="text-[10px] text-slate-500 font-medium">From</div>
                  <div className="text-sm font-extrabold text-slate-950 font-mono tabular-nums">
                    {formatINR(route.startingPrice)}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-amber-700 group-hover:translate-x-0.5 transition-transform shrink-0" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Customer Quick Portals (All Routes & My Rides / GST Invoices) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <button
          type="button"
          onClick={onViewAllRoutes}
          className="bg-white border border-sky-200/80 hover:border-sky-400 rounded-2xl p-4 sm:p-5 text-left flex items-center justify-between gap-3 transition cursor-pointer shadow-2xs"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-slate-950 truncate">
                Explore 150+ Fixed-Fare Routes
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                Compare one-way &amp; round-trip highway fares across India
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-sky-600 shrink-0" />
        </button>

        <button
          type="button"
          onClick={onOpenRides}
          className="bg-white border border-sky-200/80 hover:border-amber-400 rounded-2xl p-4 sm:p-5 text-left flex items-center justify-between gap-3 transition cursor-pointer shadow-2xs"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-slate-950 truncate">
                My Rides &amp; GST Tax Invoices
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                Track active chauffeur duty &amp; download official receipts
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Compact Help & Trust Footer Note */}
      <button
        type="button"
        onClick={onOpenHelp}
        className="w-full bg-sky-50/75 hover:bg-sky-100/70 border border-sky-200/80 rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left transition cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <span className="text-xs font-semibold text-slate-700 truncate">
            All India Tourist Permit Cabs · GST Registered · 24×7 Support, Cancellation &amp; Refund Policies
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-sky-700 shrink-0" />
      </button>
    </div>
  );
};
