/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import { 
  Car, 
  MapPin, 
  Calendar, 
  Clock, 
  ShieldCheck, 
  Phone, 
  MessageSquare, 
  CheckCircle2, 
  ArrowRight,
  Shield,
  User,
  LogOut,
  Info,
  HelpCircle
} from 'lucide-react';
import { TripType, CabVehicle, BookingRecord, CustomerUser } from './types';
import { POPULAR_ROUTES, PopularRouteDeal, estimateDistanceKm } from './data/indianCities';
import { CABS_FLEET } from './data/cabsFleet';
import { computeTripFare, FareCalculationResult, isDrVijayKumarMatch } from './utils/fareCalculator';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  calculateExactRoadDistance,
  Coordinates,
  RouteAlternative,
  syncAdminPricingFromServer,
  getGoogleMapsApiKey,
  isGoogleMapsJsSdkAllowedOnCurrentHost
} from './utils/googleMapsService';
import {
  encodeLngLatPairsToPolyline,
  fetchTollGuruEstimate,
  TollGuruEstimateResult
} from './utils/tollGuruService';
import { sanitize10DigitPhone, sendDualBookingNotifications } from './utils/smsService';
import {
  clearPendingCashfreeCheckout,
  readPendingCashfreeCheckout,
  verifyCashfreeOrder
} from './utils/cashfreeService';
import { buildWhatsAppSchemeUrl, triggerWhatsAppDeepLink } from './utils/whatsapp';
import {
  fetchBookingsFromCloudDatabase,
  saveBookingToCloudDatabase,
  searchBookingInFirestore,
  subscribeToBookingsFromCloudDatabase
} from './lib/bookingDatabase';
import { Header, NavTabId } from './components/Header';
import { BookingEngine } from './components/BookingEngine';
import { CabSelector } from './components/CabSelector';
import { Footer } from './components/Footer';
import {
  CuratedDestinationsShowcase,
  HomeFleetPreviewStrip,
  HomeRoutesAndPartnerHub,
  HomeTopContextBar,
  HomeTravelerTrustStrip,
  HowSafarWorksAndGuarantee,
  QuickWhatsAppConciergeCard
} from './components/MobileHomeSections';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  EDITORIAL_EASE,
  HighwaySpotlightHero,
  RevealSection,
  ScrollProgressBar
} from './components/MotionPrimitives';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { NotFoundView } from './components/NotFoundView';
import { getAdminAuthHeaders } from './utils/adminAuth';
import {
  flushPendingFareSearchAfterLogin,
  markCustomerSearchBooked,
  notifyBookingConfirmedViaEdge,
  savePendingFareSearch,
  trackCustomerFareSearch
} from './utils/whatsappAutomationService';

const PopularRoutesSection = lazy(() =>
  import('./components/PopularRoutesSection').then((m) => ({ default: m.PopularRoutesSection }))
);
const CabBazarAdvantages = lazy(() =>
  import('./components/CabBazarAdvantages').then((m) => ({ default: m.CabBazarAdvantages }))
);
const CustomerReviews = lazy(() =>
  import('./components/CustomerReviews').then((m) => ({ default: m.CustomerReviews }))
);
const FaqSection = lazy(() =>
  import('./components/FaqSection').then((m) => ({ default: m.FaqSection }))
);
const BookingModal = lazy(() =>
  import('./components/BookingModal').then((m) => ({ default: m.BookingModal }))
);
const BookingConfirmationModal = lazy(() =>
  import('./components/BookingConfirmationModal').then((m) => ({
    default: m.BookingConfirmationModal
  }))
);
const MyBookingsView = lazy(() =>
  import('./components/MyBookingsView').then((m) => ({ default: m.MyBookingsView }))
);
const CustomerReviewsModal = lazy(() =>
  import('./components/CustomerReviews').then((m) => ({ default: m.CustomerReviewsModal }))
);
const CustomerAuthModal = lazy(() =>
  import('./components/CustomerAuthModal').then((m) => ({ default: m.CustomerAuthModal }))
);
const DriverPartnerModal = lazy(() =>
  import('./components/DriverPartnerModal').then((m) => ({ default: m.DriverPartnerModal }))
);
const AboutSectionView = lazy(() =>
  import('./components/AboutAndHelpViews').then((m) => ({ default: m.AboutSectionView }))
);
const HelpSupportView = lazy(() =>
  import('./components/AboutAndHelpViews').then((m) => ({ default: m.HelpSupportView }))
);
const LegalPoliciesModal = lazy(() =>
  import('./components/LegalPoliciesModal').then((m) => ({ default: m.LegalPoliciesModal }))
);
const RouteSelectionModal = lazy(() =>
  import('./components/RouteSelectionModal').then((m) => ({ default: m.RouteSelectionModal }))
);
const InteractiveRouteMapModal = lazy(() =>
  import('./components/InteractiveRouteMapModal').then((m) => ({
    default: m.InteractiveRouteMapModal
  }))
);
const AdminMappingConsoleModal = lazy(() =>
  import('./components/AdminMappingConsoleModal').then((m) => ({
    default: m.AdminMappingConsoleModal
  }))
);
import type { LegalPolicyTab } from './components/LegalPoliciesModal';
import type { MapModalMode } from './components/InteractiveRouteMapModal';

const KNOWN_SPA_PATHS = new Set([
  '',
  '/',
  '/index.html',
  '/admin',
  '/admin-login',
  '/owner',
  '/review',
  '/reviews',
  '/routes',
  '/rides',
  '/my-rides',
  '/about',
  '/help',
  '/contact',
  '/privacy',
  '/terms',
  '/refund'
]);

function isUnknownAppRoute(pathname: string): boolean {
  const clean = (pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  if (KNOWN_SPA_PATHS.has(clean)) return false;
  if (clean.endsWith('.html')) return false;
  return true;
}

export default function App() {
  const [missingRoutePath, setMissingRoutePath] = useState<string>(() => {
    try {
      const p = window.location.pathname || '/';
      return isUnknownAppRoute(p) ? p : '';
    } catch {
      return '';
    }
  });

  // Initial App Launch Splash Screen state (snappy 1.35s spring intro, tap to skip)
  const [isSplashVisible, setIsSplashVisible] = useState<boolean>(() => !missingRoutePath);
  const [isSplashFadingOut, setIsSplashFadingOut] = useState<boolean>(false);

  useEffect(() => {
    if (!isSplashVisible) return;
    const fadeTimer = window.setTimeout(() => {
      setIsSplashFadingOut(true);
    }, 1350);
    const hideTimer = window.setTimeout(() => {
      setIsSplashVisible(false);
    }, 1750);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [isSplashVisible]);

  const handleDismissSplashEarly = () => {
    setIsSplashFadingOut(true);
    window.setTimeout(() => {
      setIsSplashVisible(false);
    }, 350);
  };

  // Navigation tabs: 'booking' | 'routes' | 'rides' | 'about' | 'help'
  const [activeTab, setActiveTab] = useState<NavTabId>('booking');
  const [activeSectionId, setActiveSectionId] = useState<string>('booking-section-top');
  const mainScrollRef = useRef<HTMLElement | null>(null);

  const scrollAllContainersTo = (topPos: number, behavior: ScrollBehavior = 'smooth') => {
    if (mainScrollRef.current) {
      try {
        mainScrollRef.current.scrollTo({ top: topPos, behavior });
      } catch {
        mainScrollRef.current.scrollTop = topPos;
      }
    }
    try {
      window.scrollTo({ top: topPos, behavior });
    } catch {
      window.scrollTo(0, topPos);
    }
  };

  const scrollToSectionTop = (sectionId?: string, fallbackTop = 0) => {
    const topLevelSections = new Set([
      'booking-section-top',
      'routes-section-top',
      'rides-section-top',
      'about-company-top',
      'customer-support-top'
    ]);

    const performScroll = () => {
      if (!sectionId || topLevelSections.has(sectionId)) {
        scrollAllContainersTo(0, 'smooth');
        if (sectionId) {
          const topEl = document.getElementById(sectionId);
          if (topEl) {
            if (!topEl.hasAttribute('tabindex')) {
              topEl.setAttribute('tabindex', '-1');
            }
            topEl.focus({ preventScroll: true });
          }
        }
        return;
      }

      const el = document.getElementById(sectionId);
      if (el && mainScrollRef.current) {
        const containerRect = mainScrollRef.current.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetScrollTop = Math.max(
          0,
          mainScrollRef.current.scrollTop + (elRect.top - containerRect.top) - 16
        );
        scrollAllContainersTo(targetScrollTop, 'smooth');

        if (!el.hasAttribute('tabindex')) {
          el.setAttribute('tabindex', '-1');
        }
        el.focus({ preventScroll: true });
        return;
      }

      scrollAllContainersTo(fallbackTop, 'smooth');
    };

    window.requestAnimationFrame(() => {
      window.setTimeout(performScroll, 40);
      window.setTimeout(performScroll, 140);
    });
  };

  const handleSwitchTab = (tab: NavTabId, targetSectionId?: string) => {
    const defaultSectionMap: Record<NavTabId, string> = {
      booking: 'booking-section-top',
      routes: 'routes-section-top',
      rides: 'rides-section-top',
      about: 'about-company-top',
      help: 'customer-support-top'
    };
    const resolvedSectionId = targetSectionId || defaultSectionMap[tab];
    setActiveTab(tab);
    setActiveSectionId(resolvedSectionId);
    scrollToSectionTop(resolvedSectionId, 0);
  };

  // Customer Authentication state (persisted across reloads and tab switches)
  const [currentUser, setCurrentUser] = useState<CustomerUser | null>(() => {
    try {
      const saved =
        localStorage.getItem('safar_user') ||
        localStorage.getItem('safar_active_session_v1');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authPrompt, setAuthPrompt] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [isCustomerProfileOpen, setIsCustomerProfileOpen] = useState(false);
  const [pendingCabSelection, setPendingCabSelection] = useState<{ cab: CabVehicle; fare: FareCalculationResult } | null>(null);
  const shouldOpenReviewsFromUrl = () => {
    try {
      const searchParams = new URLSearchParams(window.location.search);
      const actionParam = (searchParams.get('action') || '').trim().toLowerCase();
      const hashVal = (window.location.hash || '').trim().toLowerCase();
      const pathname = (window.location.pathname || '').trim().toLowerCase().replace(/\/+$/, '');
      return (
        actionParam === 'review' ||
        actionParam === 'reviews' ||
        searchParams.has('review') ||
        searchParams.has('reviews') ||
        hashVal === '#reviews' ||
        hashVal === '#review' ||
        pathname === '/reviews' ||
        pathname === '/review'
      );
    } catch {
      return false;
    }
  };

  const [isDriverPartnerOpen, setIsDriverPartnerOpen] = useState(false);
  const [isReviewsModalOpen, setIsReviewsModalOpen] = useState<boolean>(() => shouldOpenReviewsFromUrl());
  const [isCabsModalOpen, setIsCabsModalOpen] = useState(false);
  const [isRouteSelectorOpen, setIsRouteSelectorOpen] = useState(false);
  const [isLoadingRoutes, setIsLoadingRoutes] = useState(false);
  const [legalPolicyModalTab, setLegalPolicyModalTab] = useState<LegalPolicyTab | null>(null);
  const [customerMobile, setCustomerMobile] = useState(() => currentUser?.phone || '');

  // Booking Engine form states (blank by default with placeholder prompt)
  const [tripType, setTripType] = useState<TripType>('oneway');
  const [pickupCity, setPickupCity] = useState('');
  const [dropCity, setDropCity] = useState('');
  const [roundTripStops, setRoundTripStops] = useState<string[]>([]);

  useEffect(() => {
    const applyRouteFromUrl = () => {
      if (shouldOpenReviewsFromUrl()) {
        setIsReviewsModalOpen(true);
      }
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const policyParam = (searchParams.get('policy') || '').trim().toLowerCase();
        if (policyParam === 'privacy' || policyParam === 'privacy-policy') {
          setLegalPolicyModalTab('privacy');
        } else if (policyParam === 'terms' || policyParam === 'terms-and-conditions') {
          setLegalPolicyModalTab('terms');
        } else if (policyParam === 'refund' || policyParam === 'cancellation') {
          setLegalPolicyModalTab('refund');
        } else if (policyParam === 'contact') {
          setLegalPolicyModalTab('contact');
        } else if (policyParam === 'delete-account' || policyParam === 'delete') {
          setLegalPolicyModalTab('delete-account');
        }

        const adminParam = (searchParams.get('admin') || '').trim().toLowerCase();
        const hashLower = (window.location.hash || '').trim().toLowerCase();
        const hostLower = (window.location.hostname || '').trim().toLowerCase();
        const pathname = (window.location.pathname || '').trim().toLowerCase().replace(/\/+$/, '');
        if (
          hostLower.startsWith('admin.') ||
          adminParam === '1' ||
          adminParam === 'true' ||
          hashLower === '#admin' ||
          hashLower === '#owner' ||
          pathname === '/admin' ||
          pathname === '/owner' ||
          pathname === '/admin-login'
        ) {
          setIsAdminMappingConsoleOpen(true);
        }

        if (!pathname || pathname === '/' || pathname === '/admin' || pathname === '/owner' || pathname === '/admin-login') return;

        if (pathname === '/privacy-policy' || pathname === '/privacy') {
          setLegalPolicyModalTab('privacy');
          return;
        } else if (pathname === '/terms-and-conditions' || pathname === '/terms') {
          setLegalPolicyModalTab('terms');
          return;
        } else if (pathname === '/refund-policy' || pathname === '/cancellation-policy') {
          setLegalPolicyModalTab('refund');
          return;
        } else if (pathname === '/contact-us' || pathname === '/contact') {
          setLegalPolicyModalTab('contact');
          return;
        } else if (pathname === '/delete-account' || pathname === '/data-deletion') {
          setLegalPolicyModalTab('delete-account');
          return;
        }

        if (pathname === '/one-way-cab') {
          setActiveTab('booking');
          setTripType('oneway');
        } else if (pathname === '/round-trip-cab') {
          setActiveTab('booking');
          setTripType('roundtrip');
        } else if (pathname === '/local-cab-rental') {
          setActiveTab('booking');
          setTripType('local');
        } else if (pathname === '/airport-taxi') {
          setActiveTab('booking');
          setTripType('airport');
        } else if (pathname === '/popular-routes') {
          setActiveTab('routes');
          setActiveSectionId('routes-section-top');
        } else if (pathname === '/about') {
          setActiveTab('about');
          setActiveSectionId('about-company-top');
        } else if (pathname === '/help') {
          setActiveTab('help');
          setActiveSectionId('customer-support-top');
        } else if (pathname === '/driver-partner') {
          setIsDriverPartnerOpen(true);
        } else {
          const intercityRoutes: Record<string, { from: string; to: string }> = {
            '/delhi-to-agra-cab': { from: 'Delhi NCR', to: 'Agra' },
            '/delhi-to-jaipur-cab': { from: 'Delhi NCR', to: 'Jaipur' },
            '/delhi-to-chandigarh-cab': { from: 'Delhi NCR', to: 'Chandigarh' },
            '/delhi-to-haridwar-cab': { from: 'Delhi NCR', to: 'Haridwar' },
            '/delhi-to-dehradun-cab': { from: 'Delhi NCR', to: 'Dehradun' },
            '/delhi-to-manali-cab': { from: 'Delhi NCR', to: 'Manali' },
            '/delhi-to-shimla-cab': { from: 'Delhi NCR', to: 'Shimla' },
            '/delhi-to-nainital-cab': { from: 'Delhi NCR', to: 'Nainital' },
            '/mumbai-to-pune-cab': { from: 'Mumbai', to: 'Pune' },
            '/lucknow-to-ayodhya-cab': { from: 'Lucknow', to: 'Ayodhya' },
          };
          const matchedRoute = intercityRoutes[pathname];
          if (matchedRoute) {
            setActiveTab('booking');
            setTripType('oneway');
            setPickupCity(matchedRoute.from);
            setDropCity(matchedRoute.to);
          }
        }
      } catch {
        // Ignore URL parsing errors
      }
    };
    applyRouteFromUrl();
    window.addEventListener('hashchange', applyRouteFromUrl);
    window.addEventListener('popstate', applyRouteFromUrl);
    return () => {
      window.removeEventListener('hashchange', applyRouteFromUrl);
      window.removeEventListener('popstate', applyRouteFromUrl);
    };
  }, []);
  
  // Date & Time defaults: blank by default so customer selects their own date & time
  const [pickupDate, setPickupDate] = useState('');
  const [pickupTime, setPickupTime] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [returnTime, setReturnTime] = useState('');
  const [localPackageId, setLocalPackageId] = useState('8h_80k');
  const [airportMode, setAirportMode] = useState<'pickup' | 'drop'>('drop');
  const [airportTerminal, setAirportTerminal] = useState('');
  const [includeTolls, setIncludeTolls] = useState<boolean>(() => {
    try {
      return localStorage.getItem('safar_admin_toll_included_default') === 'true';
    } catch {
      return false;
    }
  });
  const [parkingExtra, setParkingExtra] = useState(true);
  const [extraKm, setExtraKm] = useState(0);
  const [waitingMinutes, setWaitingMinutes] = useState(0);
  const [promoCode, setPromoCode] = useState<string>(() =>
    isDrVijayKumarMatch(currentUser?.name) ? 'FIRST300' : ''
  );
  const [isPromoApplied, setIsPromoApplied] = useState<boolean>(() =>
    isDrVijayKumarMatch(currentUser?.name)
  );

  useEffect(() => {
    if (isDrVijayKumarMatch(currentUser?.name) || isDrVijayKumarMatch(authNotice)) {
      setIsPromoApplied(true);
      if (!promoCode) setPromoCode('FIRST300');
    }
  }, [currentUser?.name, authNotice]);

  const roundTripDays = useMemo(() => {
    if ((tripType === 'roundtrip' || tripType === 'multiday') && pickupDate && returnDate) {
      const p = new Date(pickupDate).getTime();
      const r = new Date(returnDate).getTime();
      if (!isNaN(p) && !isNaN(r) && r >= p) {
        return Math.max(1, Math.ceil((r - p) / (1000 * 60 * 60 * 24)) + 1);
      }
    }
    return 1;
  }, [tripType, pickupDate, returnDate]);

  const effectiveDropCity = dropCity;

  // Distance, Estimated Highway Toll (FASTag INR), Encoded Polylines & Live Traffic Duration
  const [distanceKm, setDistanceKm] = useState(230);
  const [estimatedTollInr, setEstimatedTollInr] = useState<number>(0);
  const [googleRouteTollInr, setGoogleRouteTollInr] = useState<number>(0);
  const [tollGuruEstimate, setTollGuruEstimate] = useState<TollGuruEstimateResult | null>(null);
  const [isCalculatingToll, setIsCalculatingToll] = useState<boolean>(false);
  const [travelDuration, setTravelDuration] = useState('');
  const [isExactGoogleDistance, setIsExactGoogleDistance] = useState(false);
  const [routeRequiresManualQuote, setRouteRequiresManualQuote] = useState(false);
  const [routeErrorMessage, setRouteErrorMessage] = useState('');
  const [pickupCoords, setPickupCoords] = useState<Coordinates | null>(null);
  const [dropCoords, setDropCoords] = useState<Coordinates | null>(null);
  const [roundTripLegs, setRoundTripLegs] = useState<Array<{ from: string; to: string; distanceKm: number }>>([]);
  const [routeEncodedPolyline, setRouteEncodedPolyline] = useState<string>('');
  const [returnRouteEncodedPolyline, setReturnRouteEncodedPolyline] = useState<string>('');
  const [routeGeometry, setRouteGeometry] = useState<Array<[number, number]>>([]);
  const [routeAlternatives, setRouteAlternatives] = useState<RouteAlternative[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string>('');
  const [routeSummary, setRouteSummary] = useState<string>('');
  const [routeProvider, setRouteProvider] = useState<string>('google_maps');
  const [mapModalState, setMapModalState] = useState<{
    isOpen: boolean;
    mode: MapModalMode;
    trackingBooking?: BookingRecord | null;
  }>({ isOpen: false, mode: 'route_preview', trackingBooking: null });
  const [isAdminMappingConsoleOpen, setIsAdminMappingConsoleOpen] = useState<boolean>(() => {
    try {
      const host = (window.location.hostname || '').trim().toLowerCase();
      const path = (window.location.pathname || '').trim().toLowerCase().replace(/\/+$/, '');
      const params = new URLSearchParams(window.location.search);
      const adminQ = (params.get('admin') || '').trim().toLowerCase();
      const hash = (window.location.hash || '').trim().toLowerCase();
      return (
        host.startsWith('admin.') ||
        path === '/admin' ||
        path === '/owner' ||
        path === '/admin-login' ||
        adminQ === '1' ||
        adminQ === 'true' ||
        hash === '#admin' ||
        hash === '#owner'
      );
    } catch {
      return false;
    }
  });
  const [, setPricingRevision] = useState(0);

  useEffect(() => {
    syncAdminPricingFromServer()
      .then(() => setPricingRevision((r) => r + 1))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const handleAdminTollPolicyChange = (evt: Event) => {
      const customEvt = evt as CustomEvent<{ includeTollsByDefault?: boolean }>;
      if (typeof customEvt.detail?.includeTollsByDefault === 'boolean') {
        setIncludeTolls(customEvt.detail.includeTollsByDefault);
      }
    };
    window.addEventListener('safar_toll_policy_updated', handleAdminTollPolicyChange);
    return () => window.removeEventListener('safar_toll_policy_updated', handleAdminTollPolicyChange);
  }, []);

  useEffect(() => {
    let isCancelled = false;

    const timer = setTimeout(async () => {
      if (tripType === 'local') {
        const d = localPackageId === '4h_40k' ? 40 : localPackageId === '12h_120k' ? 120 : 80;
        if (!isCancelled) {
          setDistanceKm(d);
          setEstimatedTollInr(0);
          setRoundTripLegs([]);
          setTravelDuration(localPackageId === '4h_40k' ? '4 hrs' : localPackageId === '12h_120k' ? '12 hrs' : '8 hrs');
          setIsExactGoogleDistance(false);
          setRouteEncodedPolyline('');
          setReturnRouteEncodedPolyline('');
          setRouteRequiresManualQuote(false);
          setRouteErrorMessage('');
        }
        return;
      }

      const cleanPickup = (pickupCity || '').trim();
      const cleanDrop = (dropCity || '').trim();
      const validStops = roundTripStops
        .map((s) => (s || '').trim())
        .filter((s) => s.length >= 2);

      if (tripType === 'roundtrip') {
        const rawPoints = [cleanPickup, cleanDrop, ...validStops].filter((p) => p.length >= 3);

        // Deduplicate consecutive identical points
        const uniqueWaypoints: string[] = [];
        for (const pt of rawPoints) {
          const prev = uniqueWaypoints[uniqueWaypoints.length - 1];
          if (!prev || prev.toLowerCase().split(',')[0].trim() !== pt.toLowerCase().split(',')[0].trim()) {
            uniqueWaypoints.push(pt);
          }
        }

        if (uniqueWaypoints.length >= 2) {
          if (!isCancelled) setIsLoadingRoutes(true);
          const circuitPoints = [...uniqueWaypoints, uniqueWaypoints[0]];
          let totalCircuitKm = 0;
          let totalCircuitTollInr = 0;
          let outboundGoogleToll = 0;
          let totalMinutes = 0;
          let manualQuoteNeeded = false;
          let failMsg = '';
          let outboundPoly = '';
          let returnPoly = '';
          let outboundGeom: Array<[number, number]> = [];
          let outboundAlternatives: RouteAlternative[] = [];
          let outboundSummary = '';
          const computedLegs: Array<{ from: string; to: string; distanceKm: number }> = [];

          for (let i = 0; i < circuitPoints.length - 1; i++) {
            const fromLoc = circuitPoints[i];
            const toLoc = circuitPoints[i + 1];
            const pC = i === 0 ? pickupCoords : null;
            const dC = i === 0 && validStops.length === 0 ? dropCoords : null;
            const legRes = await calculateExactRoadDistance(fromLoc, toLoc, pC, dC);
            if (legRes.requiresManualQuote || legRes.distanceKm <= 0) {
              manualQuoteNeeded = true;
              failMsg = legRes.errorMessage || `Could not determine road distance for ${fromLoc} → ${toLoc}.`;
              break;
            }
            if (i === 0) {
              outboundPoly = legRes.encodedPolyline || encodeLngLatPairsToPolyline(legRes.geometry);
              outboundGoogleToll = Math.max(0, Math.round(Number(legRes.estimatedTollInr || 0)));
              outboundSummary = legRes.routeSummary || '';
              if (Array.isArray(legRes.geometry) && legRes.geometry.length >= 2) {
                outboundGeom = legRes.geometry;
              }
              if (validStops.length === 0 && Array.isArray(legRes.alternatives) && legRes.alternatives.length > 0) {
                outboundAlternatives = legRes.alternatives;
              }
            }
            if (i === circuitPoints.length - 2) {
              returnPoly = legRes.encodedPolyline || encodeLngLatPairsToPolyline(legRes.geometry);
            }
            totalCircuitKm += legRes.distanceKm;
            totalCircuitTollInr += Math.max(0, Math.round(Number(legRes.estimatedTollInr || 0)));
            totalMinutes += legRes.durationMinutes;
            computedLegs.push({
              from: fromLoc.split(',')[0].trim(),
              to: toLoc.split(',')[0].trim(),
              distanceKm: legRes.distanceKm
            });
          }

          if (!isCancelled) {
            setIsLoadingRoutes(false);
            if (manualQuoteNeeded) {
              setRouteRequiresManualQuote(true);
              setRouteErrorMessage(failMsg);
              setDistanceKm(0);
              setEstimatedTollInr(0);
              setGoogleRouteTollInr(0);
              setRouteEncodedPolyline('');
              setReturnRouteEncodedPolyline('');
              setRoundTripLegs([]);
              setRouteAlternatives([]);
              setIsExactGoogleDistance(false);
            } else {
              // computeTripFare multiplies distanceKm * 2 for roundtrip, so store exact half (totalCircuitKm / 2)
              setRouteRequiresManualQuote(false);
              setRouteErrorMessage('');
              setDistanceKm(Math.max(1, Number((totalCircuitKm / 2).toFixed(1))));
              setEstimatedTollInr(totalCircuitTollInr);
              setGoogleRouteTollInr(outboundGoogleToll);
              setRouteEncodedPolyline(outboundPoly);
              setReturnRouteEncodedPolyline(returnPoly);
              if (outboundGeom.length >= 2) {
                setRouteGeometry(outboundGeom);
              }
              setRouteAlternatives(outboundAlternatives);
              setSelectedRouteId(outboundAlternatives[0]?.routeId || 'route_primary');
              if (outboundSummary) {
                setRouteSummary(outboundSummary);
              }
              setRoundTripLegs(computedLegs);
              const hrs = Math.max(2, Math.round(totalMinutes / 60));
              setTravelDuration(
                validStops.length > 0
                  ? `${hrs} hrs (${computedLegs.length} Legs Round Trip)`
                  : `${hrs} hrs (Round Trip)`
              );
              setIsExactGoogleDistance(true);
            }
          }
        }
        return;
      }

      // One-Way, Multi-Day, Custom, or Airport trip (supports multi-stop waypoints)
      if (cleanPickup.length < 3 || cleanDrop.length < 3) {
        if (!isCancelled) {
          setEstimatedTollInr(0);
          setRouteRequiresManualQuote(false);
          setRouteErrorMessage('');
        }
        return;
      }

      // Instant 0ms local highway estimate only when there are no stops
      if (validStops.length === 0) {
        const quickEstimate = estimateDistanceKm(cleanPickup, cleanDrop);
        if (!isCancelled && quickEstimate > 0) {
          setDistanceKm(quickEstimate);
          setRouteRequiresManualQuote(false);
          setRouteErrorMessage('');
        }
      }

      if (!isCancelled) setIsLoadingRoutes(true);
      const res = await calculateExactRoadDistance(cleanPickup, cleanDrop, pickupCoords, dropCoords, validStops);
      if (!isCancelled) {
        setIsLoadingRoutes(false);
        if (res.requiresManualQuote || res.distanceKm <= 0) {
          setRouteRequiresManualQuote(true);
          setRouteErrorMessage(
            res.errorMessage || 'Unable to verify driving route automatically. Please request a manual quotation.'
          );
          setDistanceKm(0);
          setEstimatedTollInr(0);
          setGoogleRouteTollInr(0);
          setRoundTripLegs([]);
          setTravelDuration('Manual Quote Required');
          setIsExactGoogleDistance(false);
          setRouteEncodedPolyline('');
          setReturnRouteEncodedPolyline('');
          setRouteGeometry([]);
          setRouteAlternatives([]);
        } else {
          const liveGoogleToll = Math.max(0, Math.round(Number(res.estimatedTollInr || 0)));
          setRouteRequiresManualQuote(false);
          setRouteErrorMessage('');
          setDistanceKm(res.distanceKm);
          setEstimatedTollInr(liveGoogleToll);
          setGoogleRouteTollInr(liveGoogleToll);
          setRoundTripLegs([]);
          setTravelDuration(res.durationText);
          setIsExactGoogleDistance(res.source === 'google_routes_exact');
          setRouteEncodedPolyline(res.encodedPolyline || encodeLngLatPairsToPolyline(res.geometry));
          setReturnRouteEncodedPolyline('');
          setRouteGeometry(res.geometry || []);
          setRouteAlternatives(res.alternatives || []);
          setSelectedRouteId(res.alternatives?.[0]?.routeId || 'route_primary');
          setRouteSummary(
            res.routeSummary ||
              [cleanPickup, ...validStops, cleanDrop].map((c) => c.split(',')[0].trim()).join(' → ')
          );
          setRouteProvider(res.provider || 'google_maps');
          if (res.originCoords && !pickupCoords) {
            setPickupCoords(res.originCoords);
          }
          if (res.destCoords && !dropCoords) {
            setDropCoords(res.destCoords);
          }
        }
      }
    }, 40);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [pickupCity, dropCity, roundTripStops, pickupCoords, dropCoords, tripType, localPackageId]);

  // Live TollGuru FASTag & Cash Toll Calculation whenever route polyline, trip type, or travel dates update
  useEffect(() => {
    if (tripType === 'local') {
      setIsCalculatingToll(false);
      setEstimatedTollInr(0);
      setTollGuruEstimate({
        success: true,
        source: 'local_default',
        tripType: 'local',
        vehicleType: '2AxlesAuto',
        tagCost: 0,
        cashCost: 0,
        lcvTagCost: 0,
        lcvCashCost: 0,
        currency: 'INR',
        plazaCount: 0,
        tolls: [],
        label: 'Payable as per actuals',
        note: ''
      });
      return;
    }

    const cleanPickup = (pickupCity || '').trim();
    const cleanDrop = (effectiveDropCity || '').trim();
    const effectivePolyline =
      routeEncodedPolyline || encodeLngLatPairsToPolyline(routeGeometry);

    const effectivePickupCoords: Coordinates | null =
      pickupCoords ||
      (Array.isArray(routeGeometry) && routeGeometry.length >= 2
        ? { lat: routeGeometry[0][1], lng: routeGeometry[0][0] }
        : null);
    const effectiveDropCoords: Coordinates | null =
      dropCoords ||
      (Array.isArray(routeGeometry) && routeGeometry.length >= 2
        ? {
            lat: routeGeometry[routeGeometry.length - 1][1],
            lng: routeGeometry[routeGeometry.length - 1][0]
          }
        : null);

    if (
      routeRequiresManualQuote ||
      (!effectivePolyline &&
        !(effectivePickupCoords && effectiveDropCoords) &&
        (cleanPickup.length < 3 || cleanDrop.length < 3))
    ) {
      setIsCalculatingToll(false);
      return;
    }

    const controller = new AbortController();
    let isCancelled = false;

    const timer = setTimeout(async () => {
      setIsCalculatingToll(true);
      try {
        const result = await fetchTollGuruEstimate({
          tripType,
          vehicleType: '2AxlesAuto',
          includeCommercialLcv: true,
          googleEstimatedTollInr: googleRouteTollInr,
          polyline: effectivePolyline,
          returnPolyline: tripType === 'roundtrip' ? returnRouteEncodedPolyline : '',
          pickupLat: effectivePickupCoords?.lat,
          pickupLng: effectivePickupCoords?.lng,
          dropLat: effectiveDropCoords?.lat,
          dropLng: effectiveDropCoords?.lng,
          pickupAddress: cleanPickup,
          dropAddress: cleanDrop,
          pickupCoords: effectivePickupCoords,
          dropCoords: effectiveDropCoords,
          pickupDate,
          pickupTime,
          returnDate: tripType === 'roundtrip' || tripType === 'multiday' ? returnDate : undefined,
          returnTime: tripType === 'roundtrip' || tripType === 'multiday' ? returnTime : undefined,
          signal: controller.signal
        });

        if (!isCancelled) {
          setTollGuruEstimate(result);
          if (result.source === 'tollguru' || result.source === 'google_routes') {
            setEstimatedTollInr(result.tagCost);
          } else if (result.source === 'local_default') {
            setEstimatedTollInr(0);
          }
          setIsCalculatingToll(false);
        }
      } catch (err: any) {
        if (!isCancelled && err?.name !== 'AbortError') {
          setIsCalculatingToll(false);
        }
      }
    }, 240);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    tripType,
    pickupCity,
    effectiveDropCity,
    googleRouteTollInr,
    routeEncodedPolyline,
    returnRouteEncodedPolyline,
    routeGeometry,
    pickupCoords,
    dropCoords,
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    routeRequiresManualQuote
  ]);

  const handleSelectAlternativeRoute = (
    alt: RouteAlternative,
    precomputedToll?: TollGuruEstimateResult | null
  ) => {
    const altGoogleToll = Math.max(0, Math.round(Number(alt.estimatedTollInr || 0)));
    const resolvedToll =
      precomputedToll && precomputedToll.source !== 'unavailable'
        ? Math.max(0, Math.round(Number(precomputedToll.tagCost || 0)))
        : altGoogleToll;

    setSelectedRouteId(alt.routeId);
    setDistanceKm(alt.distanceKm);
    setEstimatedTollInr(resolvedToll);
    setGoogleRouteTollInr(altGoogleToll);
    setRouteSummary(alt.summary);
    setRouteEncodedPolyline(alt.encodedPolyline || encodeLngLatPairsToPolyline(alt.geometry));
    setReturnRouteEncodedPolyline('');
    if (Array.isArray(alt.geometry) && alt.geometry.length >= 2) {
      setRouteGeometry(alt.geometry);
    }

    if (tripType === 'roundtrip' || tripType === 'multiday') {
      const fromShort = (pickupCity || '').split(',')[0].trim();
      const toShort = (effectiveDropCity || '').split(',')[0].trim();
      if (roundTripStops.every((s) => !(s || '').trim()) && fromShort && toShort) {
        setRoundTripLegs([
          { from: fromShort, to: toShort, distanceKm: alt.distanceKm },
          { from: toShort, to: fromShort, distanceKm: alt.distanceKm }
        ]);
      }
      const totalHrs = Math.max(2, Math.round((alt.durationMinutes * 2) / 60));
      setTravelDuration(`${totalHrs} hrs (Round Trip)`);
    } else {
      setTravelDuration(alt.durationText);
    }

    if (precomputedToll) {
      setTollGuruEstimate(precomputedToll);
      setIsCalculatingToll(false);
    }
  };

  // Selected cab for checkout
  const [selectedCabForCheckout, setSelectedCabForCheckout] = useState<{
    cab: CabVehicle;
    fare: FareCalculationResult;
  } | null>(null);

  const normalizeSequentialBookingId = (rawId: string): string => {
    const clean = String(rawId || '').trim();
    if (clean === 'SIC-789940') return 'SIC2603';
    if (/^SIC-89\d+$/i.test(clean)) return 'SIC2602';
    if (/^SIC-74\d+$/i.test(clean)) return 'SIC2601';
    return clean;
  };

  // Master Bookings Repository (stored securely for fleet management)
  // Cloud Database + /api/bookings + localStorage stay in sync
  const SEEDED_VERIFIED_BOOKINGS: BookingRecord[] = [
    {
      id: 'SIC2604',
      tripType: 'oneway',
      tripDays: 1,
      pickupCity: 'Zirakpur, Punjab',
      dropCity: 'Nagrota Bagwan, India',
      pickupAddress: 'Zirakpur, Punjab',
      dropAddress: 'Nagrota Bagwan, Himachal Pradesh, India',
      pickupDate: '2026-11-07',
      pickupTime: '03:30 PM',
      cabId: 'sedan',
      cabName: 'Comfort Sedan AC (Maruti Suzuki Dzire, Toyota Etios, Hyundai Aura)',
      distanceKm: 235,
      baseFare: 1550,
      driverAllowance: 260,
      tollsAndTaxes: 0,
      highwayToll: 0,
      statePermitTax: 0,
      hillStationCharge: 160,
      gstAmount: 99,
      totalFare: 2069,
      advancePaid: 414,
      balanceDue: 1655,
      paymentMode: 'advance_20',
      paymentMethod: 'Cashfree UPI / QR (20% Advance)',
      transactionId: 'cf_live_captured_2604',
      customerName: 'Ashish Dhawan',
      customerPhone: '8080401779',
      customerEmail: '',
      status: 'confirmed',
      createdAt: '2026-11-07T05:08:00.000Z',
      notes: '20% advance Rs. 414 received via Cashfree UPI. Balance Rs. 1,655 payable to driver during trip (Toll Extra as per actuals).'
    },
    {
      id: 'SIC2603',
      tripType: 'oneway',
      tripDays: 1,
      pickupCity: 'Delhi NCR',
      dropCity: 'Agra',
      pickupAddress: 'T3 IGI Airport, New Delhi',
      dropAddress: 'Tajganj, Agra, Uttar Pradesh',
      landmark: 'Taj View Point',
      pickupDate: '2026-10-18',
      pickupTime: '08:00 AM',
      cabId: 'sedan',
      cabName: 'Sedan AC (Maruti Dzire)',
      distanceKm: 230,
      baseFare: 1470,
      driverAllowance: 260,
      tollsAndTaxes: 0,
      highwayToll: 0,
      statePermitTax: 0,
      hillStationCharge: 0,
      gstAmount: 87,
      totalFare: 1817,
      advancePaid: 363,
      balanceDue: 1454,
      paymentMode: 'advance_20',
      paymentMethod: 'Cashfree UPI / QR (20% Advance)',
      transactionId: 'cf_live_captured_2603',
      customerName: 'Verified Passenger',
      customerPhone: '9570571516',
      customerEmail: 'passenger@safarindiacabs.in',
      status: 'confirmed',
      createdAt: '2026-10-17T08:30:00.000Z',
      notes: '20% advance received via Cashfree UPI. Balance Rs. 1,454 payable to driver at destination (Toll Extra as per actuals).'
    }
  ];

  const [allBookings, setAllBookings] = useState<BookingRecord[]>(() => {
    try {
      const saved = localStorage.getItem('safar_bookings');
      if (saved) {
        const parsed: BookingRecord[] = JSON.parse(saved);
        const cleaned = parsed
          .filter(b => b && !b.id.includes('DEMO') && !b.id.includes('TEST'))
          .map(b => ({ ...b, id: normalizeSequentialBookingId(b.id) }));
        const mapById = new Map<string, BookingRecord>();
        for (const seed of SEEDED_VERIFIED_BOOKINGS) {
          mapById.set(seed.id, seed);
        }
        for (const item of cleaned) {
          const existing = mapById.get(item.id);
          mapById.set(item.id, existing ? { ...existing, ...item } : item);
        }
        return Array.from(mapById.values());
      }
    } catch (e) {
      console.warn('Error reading saved bookings', e);
    }
    return SEEDED_VERIFIED_BOOKINGS;
  });

  // Helper to merge local and backend bookings without losing new bookings, driver assignments, or Admin billing updates
  const mergeBookingsList = (
    localList: BookingRecord[],
    remoteList: BookingRecord[]
  ): BookingRecord[] => {
    const mapById = new Map<string, BookingRecord>();

    const upsert = (item: BookingRecord) => {
      if (!item || !item.id || item.id.includes('DEMO') || item.id.includes('TEST')) return;
      const existing = mapById.get(item.id);
      if (!existing) {
        mapById.set(item.id, item);
        return;
      }

      const existingUpdatedMs = Date.parse(existing.updatedAt || existing.completedAt || existing.createdAt || '') || 0;
      const itemUpdatedMs = Date.parse(item.updatedAt || item.completedAt || item.createdAt || '') || 0;
      const itemIsNewer = itemUpdatedMs >= existingUpdatedMs;
      const primary = itemIsNewer ? item : existing;
      const secondary = itemIsNewer ? existing : item;

      const merged: BookingRecord = {
        ...secondary,
        ...primary,
        driverName: primary.driverName || secondary.driverName,
        driverPhone: primary.driverPhone || secondary.driverPhone,
        driverVehicleModel: primary.driverVehicleModel || secondary.driverVehicleModel,
        driverVehicleNo: primary.driverVehicleNo || secondary.driverVehicleNo,
        driverAssignedAt: primary.driverAssignedAt || secondary.driverAssignedAt,
        highwayToll: primary.highwayToll ?? secondary.highwayToll,
        statePermitTax: primary.statePermitTax ?? secondary.statePermitTax,
        himachalEntryFee: primary.himachalEntryFee ?? secondary.himachalEntryFee,
        parkingCharge: primary.parkingCharge ?? secondary.parkingCharge,
        tollsAndTaxes: primary.tollsAndTaxes ?? secondary.tollsAndTaxes,
        actualOdometerKm: primary.actualOdometerKm ?? secondary.actualOdometerKm,
        extraKmDriven: primary.extraKmDriven ?? secondary.extraKmDriven,
        extraKmCharge: primary.extraKmCharge ?? secondary.extraKmCharge,
        extraTollCharges: primary.extraTollCharges ?? secondary.extraTollCharges,
        otherSurcharges: primary.otherSurcharges ?? secondary.otherSurcharges,
        completedAt: primary.completedAt || secondary.completedAt,
        notes: primary.notes || secondary.notes
      };
      if (existing.status === 'completed' || item.status === 'completed') {
        merged.status = 'completed';
      } else if (existing.status === 'cancelled' || item.status === 'cancelled') {
        merged.status = 'cancelled';
      }
      mapById.set(item.id, merged);
    };

    for (const b of localList) upsert(b);
    for (const b of remoteList) upsert(b);

    return Array.from(mapById.values()).sort((a, b) => {
      const tA = Date.parse(a.createdAt || '') || 0;
      const tB = Date.parse(b.createdAt || '') || 0;
      return tB - tA;
    });
  };

  const refreshAllBookings = async (force = false) => {
    try {
      let currentLocal: BookingRecord[] = [];
      try {
        const saved = localStorage.getItem('safar_bookings');
        if (saved) currentLocal = JSON.parse(saved);
      } catch {}

      const activePhone = currentUser?.phone ? sanitize10DigitPhone(currentUser.phone) : '';

      const [cloudBookings, apiRes] = await Promise.all([
        fetchBookingsFromCloudDatabase().catch(() => [] as BookingRecord[]),
        fetch('/api/bookings', {
          method: 'POST',
          headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'sync_client_bookings',
            phone: activePhone || undefined,
            bookings: currentLocal.length > 0 ? currentLocal : allBookings,
            force
          })
        }).catch(() => null)
      ]);

      if (cloudBookings.length > 0) {
        setAllBookings(prev => mergeBookingsList(prev, cloudBookings));
      }

      if (apiRes && apiRes.ok) {
        const data = await apiRes.json().catch(() => null);
        if (data && data.success && Array.isArray(data.bookings)) {
          setAllBookings(prev => mergeBookingsList(prev, [...cloudBookings, ...data.bookings]));
          return;
        }
      }

      if (activePhone.length === 10) {
        const fallbackUrl = `/api/bookings?phone=${encodeURIComponent(activePhone)}`;
        const fallbackRes = await fetch(fallbackUrl, { headers: getAdminAuthHeaders() });
        if (fallbackRes.ok) {
          const data = await fallbackRes.json().catch(() => null);
          if (data && data.success && Array.isArray(data.bookings)) {
            setAllBookings(prev => mergeBookingsList(prev, [...cloudBookings, ...data.bookings]));
          }
        }
      }
    } catch (e) {
      console.info('Backend /api/bookings sync notice, using local cache:', e);
    }
  };

  // Real-time Firestore subscription + initial backfill so Admin Panel & Customer App stay synced live
  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshAllBookings(false);
      // Ensure seeded and local bookings (including SIC2604) are persisted in Firestore
      for (const b of SEEDED_VERIFIED_BOOKINGS) {
        saveBookingToCloudDatabase(b).catch(() => {});
      }
      try {
        const raw = localStorage.getItem('safar_bookings');
        if (raw) {
          const parsed: BookingRecord[] = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.slice(0, 15).forEach((b) => {
              if (b && b.id && !b.id.includes('DEMO')) {
                saveBookingToCloudDatabase(b).catch(() => {});
              }
            });
          }
        }
      } catch {}
    }, 200);

    const unsubscribeFirestore = subscribeToBookingsFromCloudDatabase((liveCloudBookings) => {
      if (liveCloudBookings.length > 0) {
        setAllBookings((prev) => mergeBookingsList(prev, liveCloudBookings));
      }
    });

    return () => {
      window.clearTimeout(timer);
      unsubscribeFirestore();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save master bookings to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('safar_bookings', JSON.stringify(allBookings));
    } catch (e) {
      console.warn('Failed to save bookings to localStorage', e);
    }
  }, [allBookings]);

  // STRICT PRIVACY & OWNERSHIP FILTERING:
  // When a user is logged in, show ONLY bookings with their exact 10-digit mobile number.
  // When logged out, strictly return empty array []. No previous or cross-user bookings are ever exposed!
  const currentUserBookings = useMemo(() => {
    if (!currentUser || !currentUser.phone) {
      return [];
    }
    const cleanUserPhone = sanitize10DigitPhone(currentUser.phone);
    return allBookings.filter(b => sanitize10DigitPhone(b.customerPhone) === cleanUserPhone);
  }, [allBookings, currentUser]);

  const activeUserBookings = useMemo(
    () =>
      currentUserBookings.filter(
        (b) => b.status !== 'cancelled' && b.status !== 'completed'
      ),
    [currentUserBookings]
  );

  // Active voucher modal
  const [activeVoucherBooking, setActiveVoucherBooking] = useState<BookingRecord | null>(null);

  const recordOrQueueFareSearch = (params: {
    tripType: string;
    pickupCity: string;
    dropCity: string;
    vehicleType?: string;
    pickupDate?: string;
    distanceKm?: number;
    estimatedFare: number;
    bypassDedupe?: boolean;
  }) => {
    const pickup = String(params.pickupCity || '').trim();
    const drop = String(params.dropCity || '').trim();
    if (!pickup || !drop) return;

    const activePhone = sanitize10DigitPhone(currentUser?.phone || customerMobile || '');
    if (activePhone.length === 10) {
      trackCustomerFareSearch({
        customerPhone: activePhone,
        customerName: currentUser?.name?.trim() || 'Website Visitor',
        tripType: params.tripType,
        pickupCity: pickup,
        dropCity: drop,
        vehicleType: params.vehicleType || 'Sedan AC',
        pickupDate: params.pickupDate || pickupDate,
        distanceKm: params.distanceKm,
        estimatedFare: params.estimatedFare,
        bypassDedupe: params.bypassDedupe
      }).catch((err) => {
        console.error('[ride_searches] Failed to track fare search:', err);
      });
    } else {
      savePendingFareSearch({
        tripType: params.tripType,
        pickupCity: pickup,
        dropCity: drop,
        vehicleType: params.vehicleType || 'Sedan AC',
        pickupDate: params.pickupDate || pickupDate,
        distanceKm: params.distanceKm,
        estimatedFare: params.estimatedFare
      });
    }
  };

  const handleSelectCab = (cab: CabVehicle, fare: FareCalculationResult) => {
    if (!pickupCity.trim()) {
      setIsCabsModalOpen(false);
      handleSwitchTab('booking', 'booking-section-top');
      setTimeout(() => {
        document.getElementById('booking-pickup-city-input')?.focus();
      }, 150);
      return;
    }
    if (tripType !== 'local' && !dropCity.trim()) {
      setIsCabsModalOpen(false);
      handleSwitchTab('booking', 'booking-section-top');
      setTimeout(() => {
        document.getElementById('booking-drop-city-input')?.focus();
      }, 150);
      return;
    }
    if (!pickupDate.trim()) {
      setIsCabsModalOpen(false);
      handleSwitchTab('booking', 'booking-section-top');
      setTimeout(() => {
        document.getElementById('booking-pickup-date-input')?.focus();
      }, 150);
      return;
    }
    if (!pickupTime.trim()) {
      setIsCabsModalOpen(false);
      handleSwitchTab('booking', 'booking-section-top');
      setTimeout(() => {
        document.getElementById('booking-pickup-time-select')?.focus();
      }, 150);
      return;
    }

    const targetDrop =
      tripType === 'local' ? `${pickupCity.trim()} Local` : effectiveDropCity.trim();
    if (targetDrop) {
      recordOrQueueFareSearch({
        tripType,
        pickupCity: pickupCity.trim(),
        dropCity: targetDrop,
        vehicleType: cab.name || 'Sedan AC',
        pickupDate,
        distanceKm: fare.distanceKm || distanceKm,
        estimatedFare: Math.round(Number(fare.totalFare || 0))
      });
    }

    // If customer is not logged in, prompt login first
    if (!currentUser) {
      setPendingCabSelection({ cab, fare });
      setAuthPrompt(`Please login with your mobile number to book ${cab.name}.`);
      setIsAuthModalOpen(true);
      return;
    }
    setSelectedCabForCheckout({ cab, fare });
  };

  const [cashfreeReturnBanner, setCashfreeReturnBanner] = useState<{
    type: 'verifying' | 'error';
    message: string;
  } | null>(null);

  const handleBookingSuccess = (newBooking: BookingRecord) => {
    setAllBookings(prev => {
      const next = mergeBookingsList([newBooking, ...prev], [newBooking]);
      try {
        localStorage.setItem('safar_bookings', JSON.stringify(next));
      } catch {}
      return next;
    });
    setSelectedCabForCheckout(null);
    setActiveVoucherBooking(newBooking);
    // Sync with cloud database & serverless backend
    saveBookingToCloudDatabase(newBooking).catch(() => {});
    markCustomerSearchBooked(newBooking.customerPhone, newBooking.id).catch(() => {});
    fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ booking: newBooking })
    }).catch(() => {});
  };

  // Automatic Cashfree return-URL verification (`/?cf_order_id=<order_id>`)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const returnedOrderId = (params.get('cf_order_id') || '').trim();
    if (!returnedOrderId) return;

    // Clean cf_order_id from URL immediately to prevent duplicate verification on refresh
    params.delete('cf_order_id');
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
    try {
      window.history.replaceState({}, document.title, cleanUrl);
    } catch {}

    let cancelled = false;
    setCashfreeReturnBanner({
      type: 'verifying',
      message: 'Verifying your Cashfree payment automatically...'
    });

    (async () => {
      try {
        const verifyRes = await verifyCashfreeOrder(returnedOrderId);
        if (cancelled) return;

        if (verifyRes.paid && verifyRes.order_status === 'PAID') {
          const pendingRecord = readPendingCashfreeCheckout();
          clearPendingCashfreeCheckout();

          if (pendingRecord?.bookingDraft) {
            const draft = pendingRecord.bookingDraft;
            const channel =
              verifyRes.payment_method_detail || verifyRes.payment_method || 'UPI / QR';
            const confirmedBooking: BookingRecord = {
              ...draft,
              status: 'confirmed',
              paymentStatus: 'PAID',
              cashfreeOrderId: returnedOrderId,
              bankReference: verifyRes.bank_reference || undefined,
              paymentMethodDetail: channel,
              paymentVerifiedAt: verifyRes.payment_time || new Date().toISOString(),
              transactionId: verifyRes.cf_payment_id || returnedOrderId,
              paymentMethod:
                draft.paymentMode === 'advance_20'
                  ? `Cashfree ${channel} (20% Advance)`
                  : `Cashfree ${channel} (100% Full Fare)`
            };

            const cleanBookingCode = String(confirmedBooking.id || '')
              .replace(/^#/, '')
              .trim()
              .toUpperCase();
            notifyBookingConfirmedViaEdge({
              booking_code: cleanBookingCode,
              customer_name: confirmedBooking.customerName || 'Traveler',
              customer_phone: confirmedBooking.customerPhone,
              pickup: confirmedBooking.pickupAddress || confirmedBooking.pickupCity || 'Pickup',
              drop: confirmedBooking.dropAddress || confirmedBooking.dropCity || 'Drop',
              pickup_datetime: `${confirmedBooking.pickupDate} @ ${confirmedBooking.pickupTime}`,
              trip_type: confirmedBooking.tripType || 'oneway',
              vehicle_type: confirmedBooking.cabName || 'Sedan AC',
              total_fare: Math.round(Number(confirmedBooking.totalFare || 0)),
              advance_paid: Math.round(Number(confirmedBooking.advancePaid || 0)),
              balance_due: Math.round(Number(confirmedBooking.balanceDue || 0))
            }).catch(() => {});
            sendDualBookingNotifications(confirmedBooking).catch(() => {});

            setCashfreeReturnBanner(null);
            handleBookingSuccess(confirmedBooking);
            return;
          }

          setCashfreeReturnBanner(null);
          return;
        }

        setCashfreeReturnBanner({
          type: 'error',
          message: 'Payment incomplete, please try again.'
        });
      } catch {
        if (!cancelled) {
          setCashfreeReturnBanner({
            type: 'error',
            message: 'Payment incomplete, please try again.'
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCancelBooking = (bookingId: string) => {
    if (!currentUser?.phone) return;
    const cleanUserPhone = sanitize10DigitPhone(currentUser.phone);
    let cancelledRecord: BookingRecord | null = null;
    // Strict ownership verification: only allow cancelling own booking
    setAllBookings(prev => prev.map(b => {
      if (b.id === bookingId && sanitize10DigitPhone(b.customerPhone) === cleanUserPhone) {
        const updated: BookingRecord = { ...b, status: 'cancelled' };
        cancelledRecord = updated;
        return updated;
      }
      return b;
    }));
    if (cancelledRecord) {
      saveBookingToCloudDatabase(cancelledRecord).catch(() => {});
    }
  };

  const handlePopularRouteClick = (route: PopularRouteDeal) => {
    setTripType('oneway');
    setPickupCity(route.from);
    setDropCity(route.to);
    setActiveTab('booking');
    setIsCabsModalOpen(true);
    recordOrQueueFareSearch({
      tripType: 'oneway',
      pickupCity: route.from,
      dropCity: route.to,
      vehicleType: 'Sedan AC (Dzire / Etios)',
      pickupDate,
      distanceKm: route.distanceKm,
      estimatedFare: route.startingPrice
    });
  };

  // Sync logged-in customer's real bookings from Firebase Firestore by mobile number
  const ensureCustomerPastRides = (user: CustomerUser) => {
    const cleanPhone = sanitize10DigitPhone(user.phone);
    if (!cleanPhone || cleanPhone.length !== 10) return;

    searchBookingInFirestore(cleanPhone)
      .then((cloudMatches) => {
        if (!Array.isArray(cloudMatches) || cloudMatches.length === 0) return;
        setAllBookings((prev) => {
          const merged = mergeBookingsList(prev, cloudMatches);
          try {
            localStorage.setItem('safar_bookings', JSON.stringify(merged));
          } catch {}
          return merged;
        });
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (currentUser?.phone) {
      try {
        localStorage.setItem('safar_user', JSON.stringify(currentUser));
        localStorage.setItem('safar_active_session_v1', JSON.stringify(currentUser));
      } catch {}
      ensureCustomerPastRides(currentUser);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.phone]);

  const handleLoginSuccess = (user: CustomerUser) => {
    setCurrentUser(user);
    setCustomerMobile(user.phone);
    try {
      localStorage.setItem('safar_user', JSON.stringify(user));
      localStorage.setItem('safar_active_session_v1', JSON.stringify(user));
    } catch {}
    ensureCustomerPastRides(user);

    // Immediately insert any saved pre-login fare search from localStorage into Supabase `ride_searches`
    flushPendingFareSearchAfterLogin({
      phone: user.phone,
      name: user.name
    }).catch((err) => {
      console.error('[ride_searches] Failed to flush pre-login search after OTP login:', err);
    });

    setAuthNotice(`Welcome back, ${user.name}! Your session is saved.`);
    setTimeout(() => setAuthNotice(''), 4000);

    // If customer was waiting to book a cab, open checkout immediately
    if (pendingCabSelection) {
      setSelectedCabForCheckout(pendingCabSelection);
      setPendingCabSelection(null);
      setAuthPrompt('');
    }
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setCustomerMobile('');
    setAllBookings([]);
    setPendingCabSelection(null);
    setActiveVoucherBooking(null);
    setIsCustomerProfileOpen(false);
    clearPendingCashfreeCheckout();
    try {
      localStorage.removeItem('safar_user');
      localStorage.removeItem('safar_active_session_v1');
      localStorage.removeItem('safar_bookings');
      localStorage.removeItem('safar_pending_fare_search_v1');
      sessionStorage.clear();
    } catch {}
    setAuthNotice('You have been logged out securely.');
    setTimeout(() => setAuthNotice(''), 4000);
    // Switch to booking tab so previous user's booking view is immediately closed
    setActiveTab('booking');
  };

  const handleDeleteCustomerAccount = (phoneToDelete: string) => {
    const cleanTarget = sanitize10DigitPhone(phoneToDelete);
    // Purge matching bookings from local device cache
    setAllBookings((prev) => {
      const remaining = prev.filter((b) => sanitize10DigitPhone(b.customerPhone) !== cleanTarget);
      try {
        localStorage.setItem('safar_bookings', JSON.stringify(remaining));
      } catch {}
      return remaining;
    });
    // If currently logged-in user matches, log out and purge user session
    if (currentUser && sanitize10DigitPhone(currentUser.phone) === cleanTarget) {
      setCurrentUser(null);
      setCustomerMobile('');
      setIsCustomerProfileOpen(false);
      try {
        localStorage.removeItem('safar_user');
        sessionStorage.clear();
      } catch {}
    }
    setAuthNotice('Your account and personal data have been deleted.');
    setTimeout(() => setAuthNotice(''), 5000);
  };

  const handleOpenAvailableCabs = (overrideDistanceKm?: number, overrideTollInr?: number) => {
    const effectiveDist =
      typeof overrideDistanceKm === 'number' && overrideDistanceKm > 0 ? overrideDistanceKm : distanceKm;
    const effectiveToll =
      typeof overrideTollInr === 'number' && overrideTollInr >= 0 ? overrideTollInr : estimatedTollInr;

    setIsCabsModalOpen(true);
    if (pickupCity.trim()) {
      const targetDrop = tripType === 'local' ? `${pickupCity.trim()} Local` : effectiveDropCity.trim();
      if (targetDrop) {
        const sampleCab = CABS_FLEET.find((c) => c.id === 'sedan') || CABS_FLEET[0];
        let estFare = Math.max(999, Math.round(effectiveDist * 12));
        try {
          const fareRes = computeTripFare({
            cabId: sampleCab.id,
            tripType,
            distanceKm: effectiveDist,
            pickupCity: pickupCity.trim(),
            dropCity: targetDrop,
            pickupDate,
            pickupTime,
            returnDate,
            returnTime,
            localPackageId,
            includeTolls: false,
            estimatedTollInr: effectiveToll
          });
          if (fareRes && Number.isFinite(fareRes.totalFare) && fareRes.totalFare > 0) {
            estFare = Math.round(fareRes.totalFare);
          }
        } catch {}

        recordOrQueueFareSearch({
          tripType,
          pickupCity: pickupCity.trim(),
          dropCity: targetDrop,
          vehicleType: sampleCab.name || 'Sedan AC',
          pickupDate,
          distanceKm: effectiveDist,
          estimatedFare: estFare
        });
      }
    }
  };

  // Show "Choose Your Route" popup first whenever searching cabs for intercity/airport routes
  const handleSearchAvailableCabs = () => {
    if (tripType === 'local' || routeRequiresManualQuote) {
      handleOpenAvailableCabs();
      return;
    }
    setIsRouteSelectorOpen(true);
  };

  const handleConfirmSelectedRoute = (
    chosenRoute: RouteAlternative,
    chosenTollEstimate: TollGuruEstimateResult | null
  ) => {
    handleSelectAlternativeRoute(chosenRoute, chosenTollEstimate);
    setIsRouteSelectorOpen(false);
    const syncedToll =
      chosenTollEstimate && chosenTollEstimate.source !== 'unavailable'
        ? Math.max(0, Math.round(Number(chosenTollEstimate.tagCost || 0)))
        : Math.max(0, Math.round(Number(chosenRoute.estimatedTollInr || 0)));
    handleOpenAvailableCabs(chosenRoute.distanceKm, syncedToll);
  };

  const googleMapsApiKey = getGoogleMapsApiKey();

  const appTree = (
    <MotionConfig reducedMotion="user">
    <div className="min-h-[100dvh] bg-[#FAF8F4] text-slate-900 flex flex-col selection:bg-amber-400 selection:text-slate-950">
      {/* Full-Screen Customer App Launch Poster / Splash Screen (Warm Cream & Soft Sky Theme) */}
      {isSplashVisible && (
        <div
          onClick={handleDismissSplashEarly}
          role="dialog"
          aria-label="SafarIndiaCabs Welcome Splash Screen"
          className={`fixed inset-0 z-[9999] flex flex-col items-center justify-between bg-gradient-to-b from-sky-50 via-[#FDFBF7] to-amber-50/80 text-slate-900 select-none overflow-hidden px-5 py-8 sm:py-10 transition-all duration-500 ease-out cursor-pointer ${
            isSplashFadingOut ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
          }`}
        >
          {/* Soft ambient sky & warm cream glow */}
          <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[420px] h-[420px] rounded-full bg-sky-200/45 blur-3xl" />
          <div className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 w-[380px] h-[260px] rounded-full bg-amber-200/40 blur-3xl" />

          {/* Top Official Crest & Ribbon */}
          <motion.div
            initial={{ opacity: 0, y: -14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: EDITORIAL_EASE }}
            className="relative z-10 flex flex-col items-center text-center mt-2 sm:mt-4"
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-sky-100/90 border border-sky-200 text-sky-900 text-[11px] font-extrabold uppercase tracking-widest mb-3 shadow-2xs">
              A1 Cab Services • All India Permit
            </div>
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/logo-96.webp"
                alt="SafarIndiaCabs Official Crest"
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-contain bg-white p-1.5 shadow-md border-2 border-amber-400"
              />
              <div className="text-left">
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-950 leading-none">
                  SAFAR <span className="text-amber-600">INDIA</span> <span className="text-sky-700">CABS</span>
                </h1>
                <p className="text-xs sm:text-sm font-bold text-sky-800 mt-1">
                  Your Journey, Our Priority
                </p>
              </div>
            </div>
          </motion.div>

          {/* Center Poster Artwork Card */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1, ease: EDITORIAL_EASE }}
            className="relative z-10 w-full max-w-md my-auto py-3"
          >
            <div className="relative rounded-3xl overflow-hidden border-2 border-sky-200/90 shadow-xl bg-white">
              <img
                src="/assets/aistudio/hero-banner-800.webp"
                srcSet="/assets/aistudio/hero-banner-480.webp 480w, /assets/aistudio/hero-banner-800.webp 800w"
                sizes="(max-width: 768px) 92vw, 440px"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.dataset.fallbackApplied) {
                    img.dataset.fallbackApplied = '1';
                    img.srcset = '';
                    img.src = 'https://safarindiacabs.com/assets/aistudio/hero-banner-800.webp';
                  }
                }}
                alt="SafarIndiaCabs Outstation & Intercity Taxi Poster"
                fetchPriority="high"
                decoding="sync"
                className="w-full h-56 sm:h-64 object-cover object-center"
              />
              <div className="bg-gradient-to-r from-sky-50 via-[#FDFBF7] to-amber-50/70 px-4 py-3.5 border-t border-sky-100">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-white rounded-xl py-2 px-1.5 border border-sky-100 shadow-2xs">
                    <p className="text-amber-700 font-black text-xs sm:text-sm">0% Return</p>
                    <p className="text-[10px] text-slate-600 font-semibold">One-Way Fare</p>
                  </div>
                  <div className="bg-white rounded-xl py-2 px-1.5 border border-sky-100 shadow-2xs">
                    <p className="text-emerald-700 font-black text-xs sm:text-sm">20% Advance</p>
                    <p className="text-[10px] text-slate-600 font-semibold">Instant Lock</p>
                  </div>
                  <div className="bg-white rounded-xl py-2 px-1.5 border border-sky-100 shadow-2xs">
                    <p className="text-sky-700 font-black text-xs sm:text-sm">24×7 Support</p>
                    <p className="text-[10px] text-slate-600 font-semibold">Verified Drivers</p>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>

          {/* Bottom Callout & Smooth Sweep Progress Bar */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.18, ease: EDITORIAL_EASE }}
            className="relative z-10 w-full max-w-md flex flex-col items-center gap-2.5 mb-1"
          >
            <div className="inline-flex items-center gap-2 text-xs font-bold text-sky-900 bg-white/90 px-4 py-2 rounded-full border border-sky-200 shadow-2xs">
              <span>One-Way • Round Trip • Airport • Local Rental</span>
              <ArrowRight className="w-3.5 h-3.5 text-amber-600" />
            </div>
            <p className="text-[11px] text-slate-600 font-medium">
              24/7 Booking Helpline: <span className="text-slate-900 font-bold">+91 9570571516</span>
            </p>
          </motion.div>

          {/* Smooth sky-to-amber loading progress sweep */}
          <div className="absolute bottom-0 inset-x-0 h-1.5 bg-sky-100 overflow-hidden">
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 1.3, ease: 'easeInOut' }}
              className="h-full bg-gradient-to-r from-sky-500 via-amber-400 to-amber-500 w-full origin-left"
            />
          </div>
        </div>
      )}

      {/* Permanently Fixed Top Header */}
      <Header
        currentUser={currentUser}
        onOpenLogin={() => setIsAuthModalOpen(true)}
        onLogout={handleLogout}
        onNavigateTab={(tab) => {
          if (missingRoutePath) {
            setMissingRoutePath('');
            try {
              window.history.replaceState({}, '', '/');
            } catch {}
          }
          handleSwitchTab(tab);
        }}
        activeNavTab={activeTab}
        onOpenAdminMappingConsole={() => setIsAdminMappingConsoleOpen(true)}
        onOpenDriverPartner={() => setIsDriverPartnerOpen(true)}
        onOpenLegalPolicy={(tab) => setLegalPolicyModalTab(tab)}
      />

      {/* Precision Golden Scroll Progress Indicator */}
      <ScrollProgressBar />

      {/* Smooth Main Content Area (Automatically offset below Fixed Header & above Fixed Bottom Nav) */}
      <main
        ref={mainScrollRef}
        id="app-content"
        className="safar-main-scroll flex-1"
      >
        {missingRoutePath ? (
          <NotFoundView
            missingPath={missingRoutePath}
            onGoHome={() => {
              setMissingRoutePath('');
              try {
                window.history.replaceState({}, '', '/');
              } catch {}
              handleSwitchTab('booking');
            }}
          />
        ) : (
        <AnimatePresence mode="wait">
        {activeTab === 'rides' ? (
          /* DEDICATED VIEW 1: MY RIDES & GST INVOICES */
          <div
            id="rides-section-top"
            className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 animate-in fade-in outline-hidden"
          >
            <Suspense fallback={<div className="py-12 text-center text-sm text-slate-600 font-semibold">Loading your rides &amp; GST invoices...</div>}>
              <MyBookingsView
                currentUser={currentUser}
                bookings={currentUserBookings}
                onOpenLogin={() => {
                  setAuthPrompt('Please login with your mobile number to view your rides & download GST tax invoices.');
                  setIsAuthModalOpen(true);
                }}
                onLoginSuccess={handleLoginSuccess}
                onSelectBookingForInvoice={(b) => setActiveVoucherBooking(b)}
                onCancelBooking={handleCancelBooking}
                onNavigateToBooking={() => handleSwitchTab('booking')}
                onTrackBookingOnMap={(booking) =>
                  setMapModalState({
                    isOpen: true,
                    mode: 'live_tracking',
                    trackingBooking: booking
                  })
                }
              />
            </Suspense>
          </div>
        ) : activeTab === 'routes' ? (
          /* DEDICATED VIEW 2: POPULAR INTERCITY ROUTES */
          <div
            id="routes-section-top"
            className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-8 animate-in fade-in outline-hidden"
          >
            <div className="bg-gradient-to-br from-sky-50 via-[#FDFBF7] to-amber-50/70 text-slate-900 rounded-3xl p-5 sm:p-7 border border-sky-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
              <div className="space-y-1">
                <div className="text-xs font-extrabold uppercase tracking-wider text-sky-700">
                  150+ Fixed-Fare Intercity Corridors
                </div>
                <h2 className="text-xl sm:text-2xl font-black tracking-tight text-slate-950">
                  Tap Any Route to Book with Zero Return Fare
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                  Select a route below to automatically load pickup &amp; drop cities and compare AC Hatchback, Sedan, Ertiga SUV, and Innova Crysta fares.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleSwitchTab('booking')}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm shrink-0 transition active:scale-95 cursor-pointer shadow-xs"
              >
                Custom Route Search →
              </button>
            </div>

            <Suspense fallback={<div className="py-12 text-center text-sm text-slate-600 font-semibold">Loading intercity routes...</div>}>
              <PopularRoutesSection onSelectRoute={handlePopularRouteClick} />
            </Suspense>
          </div>
        ) : activeTab === 'about' ? (
          /* DEDICATED VIEW 3: ABOUT COMPANY, ADVANTAGES, REVIEWS & FLEET */
          <div
            id="about-company-top"
            className="space-y-10 pb-8 animate-in fade-in outline-hidden"
          >
            <Suspense fallback={<div className="py-12 text-center text-sm text-slate-600 font-semibold">Loading company details...</div>}>
              <AboutSectionView
                focusedSectionId={activeSectionId}
                onNavigateToBooking={() => handleSwitchTab('booking', 'booking-section-top')}
                onNavigateToRoutes={() => handleSwitchTab('routes', 'routes-section-top')}
              />

              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
                <CabBazarAdvantages />
                <CustomerReviews
                  currentUser={currentUser}
                  onOpenReviewsModal={() => setIsReviewsModalOpen(true)}
                />
              </div>
            </Suspense>
          </div>
        ) : activeTab === 'help' ? (
          /* DEDICATED VIEW 4: 24/7 HELP, FAQS & LEGAL POLICIES */
          <div
            id="customer-support-top"
            className="space-y-10 pb-6 animate-in fade-in outline-hidden"
          >
            <Suspense fallback={<div className="py-12 text-center text-sm text-slate-600 font-semibold">Loading help center...</div>}>
              <HelpSupportView
                focusedSectionId={activeSectionId}
                onNavigateToBooking={() => handleSwitchTab('booking', 'booking-section-top')}
                onNavigateToRides={() => handleSwitchTab('rides', 'rides-section-top')}
                onOpenLegalPolicy={(tab) => setLegalPolicyModalTab(tab)}
              />

              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <FaqSection />
              </div>
            </Suspense>

            <Footer
              activeNavTab={activeTab}
              activeSectionId={activeSectionId}
              onNavigateTab={handleSwitchTab}
              onOpenDriverPartner={() => setIsDriverPartnerOpen(true)}
              onOpenReviews={() => setIsReviewsModalOpen(true)}
              onOpenLegalPolicy={(tab) => setLegalPolicyModalTab(tab)}
              onOpenAdminPanel={() => setIsAdminMappingConsoleOpen(true)}
              onSelectRoute={(from, to) => {
                setTripType('oneway');
                setPickupCity(from);
                setDropCity(to);
                handleSwitchTab('booking', 'booking-section-top');
              }}
            />
          </div>
        ) : (
          /* DEDICATED VIEW 5: FLAGSHIP HOME & CAB BOOKING EXPERIENCE */
          <motion.div
            key="tab-booking"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: EDITORIAL_EASE }}
            id="booking-section-top"
            className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-7 space-y-7 sm:space-y-10 outline-hidden"
          >
            {/* 1. Editorial Photographic Indian Highway Hero */}
            <HighwaySpotlightHero
              onFocusBooking={() => {
                document.getElementById('safar-booking-card-anchor')?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center'
                });
              }}
              onSelectRoute={handlePopularRouteClick}
            />

            {/* 2. Quick Account Bar */}
            <div>
              <HomeTopContextBar
                currentUser={currentUser}
                activeTripsCount={activeUserBookings.length}
                onOpenLogin={() => {
                  setAuthPrompt('Login with your 10-digit mobile number for instant booking, saved rides & GST invoices.');
                  setIsAuthModalOpen(true);
                }}
                onOpenProfile={() => setIsCustomerProfileOpen(true)}
                onOpenRides={() => handleSwitchTab('rides', 'rides-section-top')}
                onOpenDriverPartner={() => setIsDriverPartnerOpen(true)}
              />
            </div>

            {/* 3. Main Interactive Cab Booking Engine */}
            <div id="safar-booking-card-anchor">
              <BookingEngine
                tripType={tripType}
                setTripType={setTripType}
                pickupCity={pickupCity}
                setPickupCity={setPickupCity}
                dropCity={dropCity}
                setDropCity={setDropCity}
                roundTripStops={roundTripStops}
                setRoundTripStops={setRoundTripStops}
                pickupCoords={pickupCoords}
                setPickupCoords={setPickupCoords}
                dropCoords={dropCoords}
                setDropCoords={setDropCoords}
                pickupDate={pickupDate}
                setPickupDate={setPickupDate}
                pickupTime={pickupTime}
                setPickupTime={setPickupTime}
                returnDate={returnDate}
                setReturnDate={setReturnDate}
                returnTime={returnTime}
                setReturnTime={setReturnTime}
                localPackageId={localPackageId}
                setLocalPackageId={setLocalPackageId}
                airportMode={airportMode}
                setAirportMode={setAirportMode}
                airportTerminal={airportTerminal}
                setAirportTerminal={setAirportTerminal}
                calculatedDistance={distanceKm}
                roundTripLegs={roundTripLegs}
                tripDays={roundTripDays}
                waitingMinutes={waitingMinutes}
                setWaitingMinutes={setWaitingMinutes}
                routeRequiresManualQuote={routeRequiresManualQuote}
                routeErrorMessage={routeErrorMessage}
                travelDuration={travelDuration}
                isExactGoogleDistance={isExactGoogleDistance}
                customerMobile={customerMobile}
                setCustomerMobile={setCustomerMobile}
                currentUser={currentUser}
                onLoginSuccess={handleLoginSuccess}
                onExploreCabs={handleSearchAvailableCabs}
                onOpenRouteMap={(mode) =>
                  setMapModalState({
                    isOpen: true,
                    mode,
                    trackingBooking: null
                  })
                }
                routeAlternatives={routeAlternatives}
                selectedRouteId={selectedRouteId}
                onSelectAlternativeRoute={handleSelectAlternativeRoute}
                routeSummary={routeSummary}
                routeProvider={routeProvider}
              />
            </div>

            {/* 4. Verified Commercial Fleet & Instant Live Fares */}
            <HomeFleetPreviewStrip
              tripType={tripType}
              pickupCity={pickupCity}
              dropCity={effectiveDropCity}
              distanceKm={distanceKm}
              tripDays={roundTripDays}
              pickupDate={pickupDate}
              pickupTime={pickupTime}
              returnDate={returnDate}
              localPackageId={localPackageId}
              includeTolls={includeTolls}
              estimatedTollInr={estimatedTollInr}
              tollGuruEstimate={tollGuruEstimate}
              routeRequiresManualQuote={routeRequiresManualQuote}
              onSelectCab={handleSelectCab}
              onExploreAllCabs={handleOpenAvailableCabs}
            />

            {/* 5. Photorealistic Popular Highway Getaways (1-Tap Fill) */}
            <RevealSection>
              <CuratedDestinationsShowcase
                onSelectDestination={handlePopularRouteClick}
                onViewAllRoutes={() => handleSwitchTab('routes', 'routes-section-top')}
              />
            </RevealSection>

            {/* 6. Transparent Booking Process (01/02/03) & Fare Inclusions Promise */}
            <RevealSection delay={0.04}>
              <HowSafarWorksAndGuarantee />
            </RevealSection>

            {/* 7. Popular Fixed-Fare Corridors & Driver / Customer Portals */}
            <RevealSection delay={0.06}>
              <HomeRoutesAndPartnerHub
                onSelectRoute={handlePopularRouteClick}
                onViewAllRoutes={() => handleSwitchTab('routes', 'routes-section-top')}
                onOpenDriverPartner={() => setIsDriverPartnerOpen(true)}
                onOpenRides={() => handleSwitchTab('rides', 'rides-section-top')}
                onOpenHelp={() => handleSwitchTab('help', 'customer-support-top')}
              />
            </RevealSection>

            {/* 8. Live Verified Passenger Feedback Preview */}
            <RevealSection delay={0.06}>
              <HomeTravelerTrustStrip
                onOpenReviews={() => setIsReviewsModalOpen(true)}
              />
            </RevealSection>

            {/* 9. 24x7 Human Dispatch Desk & WhatsApp Concierge */}
            <RevealSection delay={0.06}>
              <QuickWhatsAppConciergeCard
                tripType={tripType}
                pickupCity={pickupCity}
                dropCity={effectiveDropCity}
                pickupDate={pickupDate}
                pickupTime={pickupTime}
              />
            </RevealSection>
          </motion.div>
        )}
        </AnimatePresence>
        )}
      </main>

      {/* Floating 24/7 WhatsApp Quick Help Button */}
      <div className="whatsapp-float">
        <motion.a
          whileHover={{ scale: 1.06, y: -2 }}
          whileTap={{ scale: 0.94 }}
          href={buildWhatsAppSchemeUrl()}
          onClick={(e) => triggerWhatsAppDeepLink(e)}
          className="bg-[#10B981] hover:bg-emerald-500 text-white font-bold min-w-[48px] min-h-[48px] w-12 h-12 sm:w-auto sm:h-auto sm:px-4 sm:py-3 rounded-full shadow-xl flex items-center justify-center gap-2 transition-colors group cursor-pointer"
          title="Chat on WhatsApp (+91 9570571516)"
          aria-label="Chat on WhatsApp"
        >
          <MessageSquare className="w-5 h-5 text-white stroke-[2.2]" />
          <span className="hidden sm:inline text-xs tracking-tight">Quick WhatsApp Booking</span>
        </motion.a>
      </div>

      {/* Permanently Fixed Native-Style Bottom Tab Bar (Light Frosted Cream & Sky Theme) */}
      <nav
        aria-label="Bottom tab navigation"
        className="safar-bottom-nav fixed bottom-0 inset-x-0 w-full bg-white/95 backdrop-blur-md border-t border-sky-200/80 z-[1000] px-2 pt-1 pb-[max(6px,env(safe-area-inset-bottom,6px))] shadow-[0_-4px_20px_rgba(14,116,144,0.08)]"
      >
        <div className="max-w-lg mx-auto grid grid-cols-5 text-center items-center gap-1">
          {[
            { id: 'booking' as NavTabId, label: 'Book', icon: Car },
            { id: 'routes' as NavTabId, label: 'Routes', icon: MapPin },
            { id: 'rides' as NavTabId, label: 'My Rides', icon: Clock, badge: activeUserBookings.length },
            { id: 'about' as NavTabId, label: 'About', icon: Info },
            { id: 'help' as NavTabId, label: 'Help', icon: HelpCircle }
          ].map((tabItem) => {
            const isActive = !missingRoutePath && activeTab === tabItem.id;
            const IconComp = tabItem.icon;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => {
                  if (missingRoutePath) {
                    setMissingRoutePath('');
                    try {
                      window.history.replaceState({}, '', '/');
                    } catch {}
                  }
                  handleSwitchTab(tabItem.id);
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`relative min-h-[52px] flex flex-col items-center justify-center py-1 px-1 rounded-2xl text-[11px] leading-tight transition-colors duration-150 active:scale-95 whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'text-sky-900 font-extrabold'
                    : 'text-slate-500 hover:text-sky-800 font-semibold'
                }`}
              >
                {isActive && (
                  <>
                    <motion.span
                      layoutId="bottomNavPillBg"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-2xl bg-sky-50/95 border border-sky-200/70"
                    />
                    <motion.span
                      layoutId="bottomNavTopIndicator"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-amber-500"
                    />
                  </>
                )}
                <div className="relative z-10">
                  <IconComp
                    className={`w-5 h-5 mb-0.5 shrink-0 transition-transform duration-150 ${
                      isActive ? 'text-sky-700 stroke-[2.4] -translate-y-0.5' : 'text-slate-500 stroke-[2]'
                    }`}
                  />
                  {tabItem.badge ? (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-slate-950 font-extrabold text-[10px] flex items-center justify-center leading-none">
                      {tabItem.badge > 9 ? '9+' : tabItem.badge}
                    </span>
                  ) : null}
                </div>
                <span className="relative z-10">{tabItem.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Legal Policies, Play Store Compliance & Account Deletion Modal */}
      {legalPolicyModalTab && (
        <Suspense fallback={null}>
          <LegalPoliciesModal
            isOpen={Boolean(legalPolicyModalTab)}
            initialTab={legalPolicyModalTab}
            onClose={() => setLegalPolicyModalTab(null)}
            currentUser={currentUser}
            onDeleteAccountData={handleDeleteCustomerAccount}
          />
        </Suspense>
      )}

      {/* Customer Reviews & Write Review Modal */}
      {isReviewsModalOpen && (
        <Suspense fallback={null}>
          <CustomerReviewsModal
            isOpen={isReviewsModalOpen}
            onClose={() => {
              setIsReviewsModalOpen(false);
              try {
                if (shouldOpenReviewsFromUrl()) {
                  const url = new URL(window.location.href);
                  url.searchParams.delete('action');
                  url.searchParams.delete('review');
                  url.searchParams.delete('reviews');
                  if (url.hash.toLowerCase() === '#reviews' || url.hash.toLowerCase() === '#review') {
                    url.hash = '';
                  }
                  window.history.replaceState({}, '', url.pathname + url.search + url.hash);
                }
              } catch {
                // ignore history errors
              }
            }}
            currentUser={currentUser}
          />
        </Suspense>
      )}

      {/* Driver / Vendor Partner Registration Modal */}
      {isDriverPartnerOpen && (
        <Suspense fallback={null}>
          <DriverPartnerModal
            isOpen={isDriverPartnerOpen}
            onClose={() => setIsDriverPartnerOpen(false)}
          />
        </Suspense>
      )}

      {/* Available Cabs Selection Modal */}
      {isCabsModalOpen && (
        <div
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[1000000] flex items-start sm:items-center justify-center p-2.5 sm:p-6 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsCabsModalOpen(false);
            }
          }}
        >
          <div className="booking-modal-container bg-[#FAF8F4] border border-sky-200/80 rounded-3xl max-w-4xl w-full p-4 sm:p-6 pb-[130px] space-y-4 shadow-2xl relative my-2 sm:my-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3 border-b border-sky-200/70 pb-3 sticky top-0 bg-[#FAF8F4]/95 backdrop-blur-md z-20 pt-1">
              <div className="min-w-0">
                <h3 className="text-lg font-black text-slate-950">Available Cabs &amp; Fares</h3>
                <p className="text-xs text-slate-500 truncate">
                  {pickupCity.split(',')[0]} to {effectiveDropCity.split(',')[0]}
                  {tripType !== 'local' && routeSummary ? ` · via ${routeSummary.replace(/^via\s+/i, '')}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {tripType !== 'local' && !routeRequiresManualQuote && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCabsModalOpen(false);
                      setIsRouteSelectorOpen(true);
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-amber-50 border border-slate-200 hover:border-amber-300 text-slate-800 font-bold text-xs transition cursor-pointer whitespace-nowrap"
                  >
                    Change Route
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsCabsModalOpen(false)}
                  aria-label="Close cab selection modal"
                  title="Close & Return to Search"
                  className="w-10 h-10 rounded-full bg-white hover:bg-rose-50 border border-sky-200 text-slate-800 hover:text-rose-600 font-bold flex items-center justify-center shadow-xs transition active:scale-95 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <CabSelector
              tripType={tripType}
              setTripType={setTripType}
              pickupCity={pickupCity}
              dropCity={effectiveDropCity}
              stops={roundTripStops}
              waitingMinutes={waitingMinutes}
              requiresManualQuote={routeRequiresManualQuote}
              routeErrorMessage={routeErrorMessage}
              distanceKm={distanceKm}
              estimatedTollInr={estimatedTollInr}
              tollGuruEstimate={tollGuruEstimate}
              isCalculatingToll={isCalculatingToll}
              extraKm={extraKm}
              setExtraKm={setExtraKm}
              days={roundTripDays}
              pickupDate={pickupDate}
              pickupTime={pickupTime}
              returnDate={returnDate}
              setReturnDate={setReturnDate}
              returnTime={returnTime}
              setReturnTime={setReturnTime}
              localPackageId={localPackageId}
              includeTolls={includeTolls}
              setIncludeTolls={setIncludeTolls}
              parkingExtra={parkingExtra}
              setParkingExtra={setParkingExtra}
              promoCode={promoCode}
              setPromoCode={setPromoCode}
              isPromoApplied={isPromoApplied}
              setIsPromoApplied={setIsPromoApplied}
              currentUser={currentUser}
              welcomeMessage={authNotice}
              routeGeometry={routeGeometry}
              onSelectCab={(cab, fare) => {
                setIsCabsModalOpen(false);
                handleSelectCab(cab, fare);
              }}
            />
          </div>
        </div>
      )}

      {/* Booking Drawer / Traveler Details Modal */}
      {selectedCabForCheckout && (
        <Suspense fallback={null}>
          <BookingModal
            isOpen={true}
            onClose={() => setSelectedCabForCheckout(null)}
            cab={selectedCabForCheckout.cab}
            fareDetails={selectedCabForCheckout.fare}
            tripType={tripType}
            pickupCity={pickupCity}
            dropCity={effectiveDropCity}
            stops={roundTripStops}
            waitingMinutes={waitingMinutes}
            tripDays={roundTripDays}
            routeVerified={!routeRequiresManualQuote}
            pickupDate={pickupDate}
            pickupTime={pickupTime}
            returnDate={returnDate}
            returnTime={returnTime}
            localPackageId={localPackageId}
            airportMode={airportMode}
            airportTerminal={airportTerminal}
            currentUser={currentUser}
            includeTolls={includeTolls}
            setIncludeTolls={setIncludeTolls}
            estimatedTollInr={estimatedTollInr}
            tollGuruEstimate={tollGuruEstimate}
            isCalculatingToll={isCalculatingToll}
            parkingExtra={parkingExtra}
            setParkingExtra={setParkingExtra}
            promoCode={promoCode}
            setPromoCode={setPromoCode}
            isPromoApplied={isPromoApplied}
            setIsPromoApplied={setIsPromoApplied}
            welcomeMessage={authNotice}
            pickupCoords={pickupCoords}
            dropCoords={dropCoords}
            routeProvider={routeProvider}
            routeSummary={routeSummary}
            routeDurationText={travelDuration}
            routeGeometry={routeGeometry}
            onBookingSuccess={handleBookingSuccess}
          />
        </Suspense>
      )}

      {/* Cashfree Full-Page Return Payment Verification Banner */}
      {cashfreeReturnBanner && (
        <div className="fixed top-[calc(64px+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[10060] w-[92%] max-w-md">
          <div
            className={`rounded-2xl px-4 py-3 shadow-xl border flex items-center justify-between gap-3 text-xs font-bold ${
              cashfreeReturnBanner.type === 'verifying'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-rose-50 border-rose-300 text-rose-900'
            }`}
          >
            <span>{cashfreeReturnBanner.message}</span>
            {cashfreeReturnBanner.type === 'error' && (
              <button
                type="button"
                onClick={() => setCashfreeReturnBanner(null)}
                className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-800 text-[11px] font-extrabold cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* Booking Confirmation / Tax Invoice Voucher Modal */}
      {activeVoucherBooking && (
        <Suspense fallback={null}>
          <BookingConfirmationModal
            booking={
              allBookings.find((b) => b.id === activeVoucherBooking.id) ||
              activeVoucherBooking
            }
            onClose={() => setActiveVoucherBooking(null)}
            onViewMyRides={() => setActiveTab('rides')}
            onTrackBookingOnMap={(booking) =>
              setMapModalState({
                isOpen: true,
                mode: 'live_tracking',
                trackingBooking: booking
              })
            }
          />
        </Suspense>
      )}

      {/* Customer Account & Profile Modal */}
      {isCustomerProfileOpen && currentUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-sm w-full p-6 shadow-2xl relative space-y-5 animate-in zoom-in-95">
            <button
              onClick={() => setIsCustomerProfileOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 p-1.5 rounded-xl bg-slate-100 transition"
            >
              ✕
            </button>

            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 font-black text-xl flex items-center justify-center shadow-md">
                {currentUser.name.charAt(0).toUpperCase()}
              </div>
              <div>
                <div className="text-[10px] text-amber-700 font-bold uppercase tracking-wider">Customer Profile</div>
                <h3 className="text-base font-extrabold text-slate-900 leading-tight">{currentUser.name}</h3>
                <div className="text-xs font-mono text-slate-600 font-semibold">+91 {currentUser.phone}</div>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Phone Status:</span>
                <span className="text-emerald-700 font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Verified via OTP</span>
                </span>
              </div>
              {currentUser.email && (
                <div className="flex justify-between py-1 border-b border-slate-200/60">
                  <span className="text-slate-500">Email:</span>
                  <span className="text-slate-800 font-medium">{currentUser.email}</span>
                </div>
              )}
              <div className="flex justify-between py-1">
                <span className="text-slate-500">My Total Bookings:</span>
                <span className="text-slate-900 font-bold">{currentUserBookings.length} trips</span>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => {
                  setIsCustomerProfileOpen(false);
                  setActiveTab('rides');
                }}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl transition flex items-center justify-center gap-2"
              >
                <Clock className="w-4 h-4 text-slate-600" />
                <span>View My Rides & Tax Invoices</span>
              </button>

              <button
                onClick={handleLogout}
                className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs rounded-xl transition flex items-center justify-center gap-2 shadow-sm"
              >
                <LogOut className="w-4 h-4 text-rose-600" />
                <span>Logout from Account</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsCustomerProfileOpen(false);
                  setLegalPolicyModalTab('delete-account');
                }}
                className="w-full py-2 text-rose-700 hover:underline font-bold text-[11px] text-center cursor-pointer"
              >
                Request Account &amp; Personal Data Deletion
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Mobile OTP Login Modal */}
      {isAuthModalOpen && (
        <Suspense fallback={null}>
          <CustomerAuthModal
            isOpen={isAuthModalOpen}
            onClose={() => {
              setIsAuthModalOpen(false);
              setAuthPrompt('');
            }}
            authPrompt={authPrompt}
            onLoginSuccess={handleLoginSuccess}
          />
        </Suspense>
      )}

      {/* Choose Your Route Popup (Triggered on Search Available Cabs) */}
      {isRouteSelectorOpen && (
        <Suspense fallback={null}>
          <RouteSelectionModal
            isOpen={isRouteSelectorOpen}
            onClose={() => setIsRouteSelectorOpen(false)}
            pickupCity={pickupCity}
            dropCity={effectiveDropCity}
            tripType={tripType}
            pickupDate={pickupDate}
            pickupTime={pickupTime}
            returnDate={returnDate}
            returnTime={returnTime}
            pickupCoords={pickupCoords}
            dropCoords={dropCoords}
            alternatives={routeAlternatives}
            selectedRouteId={selectedRouteId}
            isLoadingRoutes={isLoadingRoutes}
            fallbackDistanceKm={distanceKm}
            fallbackDurationText={travelDuration}
            fallbackRouteSummary={routeSummary}
            fallbackEncodedPolyline={routeEncodedPolyline}
            fallbackGeometry={routeGeometry}
            fallbackEstimatedTollInr={googleRouteTollInr || estimatedTollInr}
            initialSelectedTollEstimate={tollGuruEstimate}
            onConfirmRoute={handleConfirmSelectedRoute}
            onOpenFullMap={() => {
              setIsRouteSelectorOpen(false);
              setMapModalState({
                isOpen: true,
                mode: 'route_preview',
                trackingBooking: null
              });
            }}
          />
        </Suspense>
      )}

      {/* Interactive Google Maps Route Polyline, Manual Pin Selection & Live Driver Tracking Modal */}
      {mapModalState.isOpen && (
        <Suspense fallback={null}>
          <InteractiveRouteMapModal
            isOpen={mapModalState.isOpen}
            onClose={() =>
              setMapModalState((prev) => ({ ...prev, isOpen: false, trackingBooking: null }))
            }
            initialMode={mapModalState.mode}
            pickupCity={pickupCity}
            dropCity={effectiveDropCity}
            pickupCoords={pickupCoords}
            dropCoords={dropCoords}
            distanceKm={distanceKm}
            durationText={travelDuration}
            routeSummary={routeSummary}
            routeProvider={routeProvider}
            encodedPolyline={routeEncodedPolyline}
            routeGeometry={routeGeometry}
            alternatives={routeAlternatives}
            selectedRouteId={selectedRouteId}
            onSelectAlternativeRoute={handleSelectAlternativeRoute}
            onApplyPickupPin={(address: string, coords: Coordinates) => {
              setPickupCity(address);
              setPickupCoords(coords);
            }}
            onApplyDropPin={(address: string, coords: Coordinates) => {
              setDropCity(address);
              setDropCoords(coords);
            }}
            trackingBooking={mapModalState.trackingBooking}
          />
        </Suspense>
      )}

      {/* Admin Mapping API, Pricing Configuration, Live Bookings & GST Bill Generator Console */}
      {isAdminMappingConsoleOpen && (
        <Suspense fallback={null}>
          <AdminMappingConsoleModal
            isOpen={isAdminMappingConsoleOpen}
            onClose={() => setIsAdminMappingConsoleOpen(false)}
            onPricingUpdated={() => setPricingRevision((r) => r + 1)}
            bookings={allBookings}
            onOpenBookingInvoice={(b) => {
              setActiveVoucherBooking(b);
            }}
            onUpsertBooking={(updated) => {
              setAllBookings((prev) => mergeBookingsList([updated], prev));
              saveBookingToCloudDatabase(updated).catch(() => {});
              fetch('/api/bookings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ booking: updated })
              }).catch(() => {});
            }}
          />
        </Suspense>
      )}

      {/* Cookie Consent & Consent-Gated Analytics Banner */}
      <CookieConsentBanner onOpenPrivacyPolicy={() => setLegalPolicyModalTab('privacy')} />

      {/* Auth Floating Notification */}
      {authNotice && (
        <div className="fixed top-16 right-4 z-50 bg-white text-slate-900 px-4 py-2.5 rounded-2xl shadow-lg text-xs font-bold flex items-center gap-2 animate-in fade-in slide-in-from-top-2 border border-sky-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{authNotice}</span>
        </div>
      )}
    </div>
    </MotionConfig>
  );

  if (googleMapsApiKey && isGoogleMapsJsSdkAllowedOnCurrentHost()) {
    return (
      <APIProvider
        apiKey={googleMapsApiKey}
        libraries={['places', 'routes', 'geometry', 'marker']}
        language="en"
        region="IN"
      >
        {appTree}
      </APIProvider>
    );
  }

  return appTree;
}
