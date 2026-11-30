import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowRightLeft,
  Calendar,
  Clock,
  MapPin,
  Navigation,
  Plane,
  Car,
  ChevronDown,
  Loader2,
  X,
  Building2,
  Train,
  Smartphone,
  CheckCircle2,
  ShieldCheck,
  MessageSquare,
  Mountain,
  Plus,
  Trash2,
  ArrowRight,
  AlertCircle,
  LocateFixed,
  Map as MapIcon,
  Route as RouteIcon
} from 'lucide-react';
import { TripType, CustomerUser } from '../types';
import {
  searchGooglePlaces,
  getGooglePlaceDetails,
  GooglePlacePrediction,
  Coordinates,
  detectCurrentGpsLocation,
  RouteAlternative,
  submitManualQuoteRequest
} from '../utils/googleMapsService';
import {
  requestServerOtp,
  verifyServerOtp,
  retriggerWhatsAppOtpFromToken,
  sanitize10DigitPhone
} from '../utils/smsService';
import { triggerWhatsAppDeepLink, buildWhatsAppSchemeUrl } from '../utils/whatsapp';
import { computeTripFare } from '../utils/fareCalculator';

const TIME_SLOTS = [
  '05:00 AM', '05:30 AM', '06:00 AM', '06:30 AM', '07:00 AM', '07:30 AM',
  '08:00 AM', '08:30 AM', '09:00 AM', '09:30 AM', '10:00 AM', '10:30 AM',
  '11:00 AM', '11:30 AM', '12:00 PM', '12:30 PM', '01:00 PM', '01:30 PM',
  '02:00 PM', '02:30 PM', '03:00 PM', '03:30 PM', '04:00 PM', '04:30 PM',
  '05:00 PM', '05:30 PM', '06:00 PM', '06:30 PM', '07:00 PM', '07:30 PM',
  '08:00 PM', '08:30 PM', '09:00 PM', '09:30 PM', '10:00 PM', '10:30 PM',
  '11:00 PM', '11:30 PM'
];

function parseTimeSlotToMinutes(slot: string): number {
  const match = String(slot || '')
    .trim()
    .match(/^(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return -1;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const period = match[3].toUpperCase();
  if (period === 'PM' && hours < 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function getLocalTodayDateString(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const LOCAL_RENTAL_PACKAGES = [
  { id: '4h_40k', label: '4 Hours / 40 KM', sub: 'Half-Day City Package' },
  { id: '8h_80k', label: '8 Hours / 80 KM', sub: 'Full-Day City Sightseeing' },
  { id: '12h_120k', label: '12 Hours / 120 KM', sub: 'Extended City & NCR Package' }
];

const MAJOR_AIRPORTS = [
  { code: 'DEL', name: 'IGI Airport New Delhi (T1 / T2 / T3)', city: 'Delhi NCR' },
  { code: 'BOM', name: 'Chhatrapati Shivaji Int. Airport (T1 / T2), Mumbai', city: 'Mumbai' },
  { code: 'BLR', name: 'Kempegowda Int. Airport, Bengaluru', city: 'Bangalore (Bengaluru)' },
  { code: 'DED', name: 'Jolly Grant Airport, Dehradun', city: 'Dehradun' },
  { code: 'IXC', name: 'Shaheed Bhagat Singh Airport, Chandigarh', city: 'Chandigarh' },
  { code: 'JAI', name: 'Jaipur International Airport', city: 'Jaipur' },
  { code: 'LKO', name: 'Chaudhary Charan Singh Airport, Lucknow', city: 'Lucknow' },
  { code: 'VNS', name: 'Lal Bahadur Shastri Airport, Varanasi', city: 'Varanasi' },
  { code: 'AYJ', name: 'Maharishi Valmiki Int. Airport, Ayodhya', city: 'Ayodhya' },
  { code: 'HYD', name: 'Rajiv Gandhi Int. Airport, Hyderabad', city: 'Hyderabad' },
  { code: 'MAA', name: 'Chennai International Airport', city: 'Chennai' },
  { code: 'CCU', name: 'Netaji Subhash Chandra Bose Airport, Kolkata', city: 'Kolkata' },
  { code: 'AMD', name: 'Sardar Vallabhbhai Patel Airport, Ahmedabad', city: 'Ahmedabad' },
  { code: 'PNQ', name: 'Pune International Airport', city: 'Pune' },
  { code: 'GOI', name: 'Goa Airport (Dabolim / Mopa)', city: 'Goa (North & South)' }
];

const QUICK_ROUNDTRIP_STOPS = [
  'Mathura, Uttar Pradesh',
  'Vrindavan, Uttar Pradesh',
  'Agra, Uttar Pradesh',
  'Jaipur, Rajasthan',
  'Haridwar, Uttarakhand',
  'Rishikesh, Uttarakhand',
  'Mussoorie, Uttarakhand',
  'Shimla, Himachal Pradesh',
  'Manali, Himachal Pradesh',
  'Nainital, Uttarakhand',
  'Ayodhya, Uttar Pradesh',
  'Varanasi, Uttar Pradesh'
];

interface BookingEngineProps {
  tripType: TripType;
  setTripType: (t: TripType) => void;
  pickupCity: string;
  setPickupCity: (c: string) => void;
  dropCity: string;
  setDropCity: (c: string) => void;
  roundTripStops?: string[];
  setRoundTripStops?: React.Dispatch<React.SetStateAction<string[]>>;
  pickupCoords?: Coordinates | null;
  setPickupCoords?: (c: Coordinates | null) => void;
  dropCoords?: Coordinates | null;
  setDropCoords?: (c: Coordinates | null) => void;
  pickupDate: string;
  setPickupDate: (d: string) => void;
  pickupTime: string;
  setPickupTime: (t: string) => void;
  returnDate: string;
  setReturnDate: (d: string) => void;
  returnTime: string;
  setReturnTime: (t: string) => void;
  localPackageId: string;
  setLocalPackageId: (p: string) => void;
  airportMode: 'pickup' | 'drop';
  setAirportMode: (m: 'pickup' | 'drop') => void;
  airportTerminal: string;
  setAirportTerminal: (t: string) => void;
  calculatedDistance: number;
  roundTripLegs?: Array<{ from: string; to: string; distanceKm: number }>;
  tripDays: number;
  waitingMinutes?: number;
  setWaitingMinutes?: (m: number) => void;
  routeRequiresManualQuote?: boolean;
  routeErrorMessage?: string;
  isExactGoogleDistance?: boolean;
  travelDuration?: string;
  customerMobile?: string;
  setCustomerMobile?: (m: string) => void;
  currentUser?: CustomerUser | null;
  onLoginSuccess?: (user: CustomerUser) => void;
  onExploreCabs: () => void;
  onOpenRouteMap?: (mode: 'route_preview' | 'pin_pickup' | 'pin_drop') => void;
  routeAlternatives?: RouteAlternative[];
  selectedRouteId?: string;
  onSelectAlternativeRoute?: (route: RouteAlternative) => void;
  routeSummary?: string;
  routeProvider?: string;
}

function getPlaceIcon(types?: string[], category?: string) {
  const combined = [...(types || []), category || ''].join(' ').toLowerCase();
  if (combined.includes('airport')) return <Plane className="w-4 h-4 text-sky-600 shrink-0" />;
  if (combined.includes('train') || combined.includes('transit') || combined.includes('railway')) {
    return <Train className="w-4 h-4 text-emerald-600 shrink-0" />;
  }
  if (combined.includes('hotel') || combined.includes('lodging') || combined.includes('premise')) {
    return <Building2 className="w-4 h-4 text-purple-600 shrink-0" />;
  }
  return <MapPin className="w-4 h-4 text-amber-600 shrink-0" />;
}

export const BookingEngine: React.FC<BookingEngineProps> = ({
  tripType,
  setTripType,
  pickupCity,
  setPickupCity,
  dropCity,
  setDropCity,
  roundTripStops = [],
  setRoundTripStops,
  pickupCoords,
  setPickupCoords,
  dropCoords,
  setDropCoords,
  pickupDate,
  setPickupDate,
  pickupTime,
  setPickupTime,
  returnDate,
  setReturnDate,
  localPackageId,
  setLocalPackageId,
  airportMode,
  setAirportMode,
  airportTerminal,
  setAirportTerminal,
  calculatedDistance,
  roundTripLegs = [],
  tripDays,
  waitingMinutes = 0,
  setWaitingMinutes,
  routeRequiresManualQuote = false,
  routeErrorMessage = '',
  travelDuration,
  customerMobile = '',
  setCustomerMobile,
  currentUser,
  onLoginSuccess,
  onExploreCabs,
  onOpenRouteMap,
  routeAlternatives = [],
  selectedRouteId,
  onSelectAlternativeRoute,
  routeSummary,
  routeProvider
}) => {
  const [activeMainCategory, setActiveMainCategory] = useState<'outstation' | 'local' | 'airport'>(
    tripType === 'local' ? 'local' : tripType === 'airport' ? 'airport' : 'outstation'
  );

  const [pickupPredictions, setPickupPredictions] = useState<GooglePlacePrediction[]>([]);
  const [dropPredictions, setDropPredictions] = useState<GooglePlacePrediction[]>([]);
  const [showPickupDropdown, setShowPickupDropdown] = useState(false);
  const [showDropDropdown, setShowDropDropdown] = useState(false);
  const [isLoadingPickup, setIsLoadingPickup] = useState(false);
  const [isLoadingDrop, setIsLoadingDrop] = useState(false);
  const [isDetectingGps, setIsDetectingGps] = useState(false);

  // Autocomplete states for multi-city stops
  const [activeStopDropdownIndex, setActiveStopDropdownIndex] = useState<number | null>(null);
  const [stopPredictions, setStopPredictions] = useState<GooglePlacePrediction[]>([]);
  const [isLoadingStop, setIsLoadingStop] = useState(false);
  const [manualQuoteState, setManualQuoteState] = useState<{
    submitting: boolean;
    ticketId?: string;
    message?: string;
  }>({ submitting: false });

  // Secure WhatsApp OTP verification & form validation states
  const [inlineCustomerName, setInlineCustomerName] = useState<string>(() => currentUser?.name || '');
  const [isPhoneVerified, setIsPhoneVerified] = useState<boolean>(() => Boolean(currentUser));
  const [showInlineOtpBox, setShowInlineOtpBox] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isSearchingCabs, setIsSearchingCabs] = useState(false);
  const [otpNotice, setOtpNotice] = useState('');
  const [otpError, setOtpError] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [otpFieldError, setOtpFieldError] = useState('');
  const [routeError, setRouteError] = useState('');
  const [countdown, setCountdown] = useState(0);
  const sendingOtpLockRef = useRef<boolean>(false);
  const inlineOtpInputRef = useRef<HTMLInputElement>(null);

  const pickupRef = useRef<HTMLDivElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const stopsContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (currentUser?.phone) {
      setIsPhoneVerified(true);
      setShowInlineOtpBox(false);
      if (currentUser.name) {
        setInlineCustomerName(currentUser.name);
      }
      if (setCustomerMobile && !customerMobile) {
        setCustomerMobile(currentUser.phone);
      }
    } else {
      setIsPhoneVerified(false);
    }
  }, [currentUser]);

  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown((prev) => Math.max(0, prev - 1)), 1000);
      return () => clearTimeout(timer);
    }
  }, [countdown]);

  const handleSelectCategory = (cat: 'outstation' | 'local' | 'airport') => {
    setActiveMainCategory(cat);
    if (cat === 'outstation') {
      if (tripType !== 'oneway' && tripType !== 'roundtrip' && tripType !== 'multiday' && tripType !== 'custom') {
        setTripType('oneway');
      }
    } else if (cat === 'local') {
      setTripType('local');
    } else if (cat === 'airport') {
      setTripType('airport');
    }
  };

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (pickupRef.current && !pickupRef.current.contains(e.target as Node)) {
        setShowPickupDropdown(false);
      }
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) {
        setShowDropDropdown(false);
      }
      if (stopsContainerRef.current && !stopsContainerRef.current.contains(e.target as Node)) {
        setActiveStopDropdownIndex(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = (pickupCity || '').trim();
    if (!showPickupDropdown || trimmed.length < 1) {
      setPickupPredictions([]);
      setIsLoadingPickup(false);
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      setIsLoadingPickup(true);
      try {
        const results = await searchGooglePlaces(trimmed);
        if (active) {
          setPickupPredictions(Array.isArray(results) ? results : []);
        }
      } catch {
        if (active) setPickupPredictions([]);
      } finally {
        if (active) setIsLoadingPickup(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pickupCity, showPickupDropdown]);

  useEffect(() => {
    const trimmed = (dropCity || '').trim();
    if (!showDropDropdown || trimmed.length < 1) {
      setDropPredictions([]);
      setIsLoadingDrop(false);
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      setIsLoadingDrop(true);
      try {
        const results = await searchGooglePlaces(trimmed);
        if (active) {
          setDropPredictions(Array.isArray(results) ? results : []);
        }
      } catch {
        if (active) setDropPredictions([]);
      } finally {
        if (active) setIsLoadingDrop(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [dropCity, showDropDropdown]);

  // Search Google Places (New) for active round-trip stop input (300ms debounce)
  const currentActiveStopQuery =
    activeStopDropdownIndex !== null && roundTripStops[activeStopDropdownIndex] !== undefined
      ? roundTripStops[activeStopDropdownIndex]
      : '';

  useEffect(() => {
    const trimmed = (currentActiveStopQuery || '').trim();
    if (activeStopDropdownIndex === null || trimmed.length < 1) {
      setStopPredictions([]);
      setIsLoadingStop(false);
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      setIsLoadingStop(true);
      try {
        const results = await searchGooglePlaces(trimmed);
        if (active) {
          setStopPredictions(Array.isArray(results) ? results : []);
        }
      } catch {
        if (active) setStopPredictions([]);
      } finally {
        if (active) setIsLoadingStop(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [currentActiveStopQuery, activeStopDropdownIndex]);

  const handleSelectPickup = async (item: GooglePlacePrediction) => {
    setPickupCity(item.description);
    setShowPickupDropdown(false);

    if (item.lat !== undefined && item.lng !== undefined) {
      setPickupCoords?.({ lat: item.lat, lng: item.lng });
      return;
    }

    if (item.placeId) {
      const details = await getGooglePlaceDetails(item.placeId);
      if (details) {
        if (details.formattedAddress) {
          setPickupCity(details.formattedAddress);
        }
        setPickupCoords?.(details.coordinates);
        return;
      }
    }
    setPickupCoords?.(null);
  };

  const handleSelectDrop = async (item: GooglePlacePrediction) => {
    setDropCity(item.description);
    setShowDropDropdown(false);

    if (item.lat !== undefined && item.lng !== undefined) {
      setDropCoords?.({ lat: item.lat, lng: item.lng });
      return;
    }

    if (item.placeId) {
      const details = await getGooglePlaceDetails(item.placeId);
      if (details) {
        if (details.formattedAddress) {
          setDropCity(details.formattedAddress);
        }
        setDropCoords?.(details.coordinates);
        return;
      }
    }
    setDropCoords?.(null);
  };

  const handleAddRoundTripStop = () => {
    if (!setRoundTripStops) return;
    if (roundTripStops.length >= 6) return;
    const nextIdx = roundTripStops.length;
    setRoundTripStops((prev) => [...prev, '']);
    setTimeout(() => {
      setActiveStopDropdownIndex(nextIdx);
    }, 50);
  };

  const handleQuickAddStopCity = (cityStr: string) => {
    if (!setRoundTripStops) return;
    // If there is an empty stop slot, fill it; otherwise append a new stop
    const emptyIdx = roundTripStops.findIndex((s) => !s.trim());
    if (emptyIdx !== -1) {
      setRoundTripStops((prev) => prev.map((s, i) => (i === emptyIdx ? cityStr : s)));
      setActiveStopDropdownIndex(null);
    } else if (roundTripStops.length < 6) {
      setRoundTripStops((prev) => [...prev, cityStr]);
      setActiveStopDropdownIndex(null);
    }
  };

  const handleUpdateRoundTripStop = (index: number, value: string) => {
    if (!setRoundTripStops) return;
    setRoundTripStops((prev) => prev.map((s, i) => (i === index ? value : s)));
  };

  const handleRemoveRoundTripStop = (index: number) => {
    if (!setRoundTripStops) return;
    setRoundTripStops((prev) => prev.filter((_, i) => i !== index));
    if (activeStopDropdownIndex === index) {
      setActiveStopDropdownIndex(null);
    }
  };

  const handleSwapCities = () => {
    if (tripType === 'local') return;
    const tempName = pickupCity;
    const tempCoords = pickupCoords;
    setPickupCity(dropCity);
    setDropCity(tempName);
    if (setPickupCoords && setDropCoords) {
      setPickupCoords(dropCoords || null);
      setDropCoords(tempCoords || null);
    }
  };

  const handleUseCurrentGpsForPickup = async () => {
    if (isDetectingGps) return;
    setIsDetectingGps(true);
    setRouteError('');
    try {
      const gps = await detectCurrentGpsLocation();
      if (!gps.success) {
        setRouteError(gps.errorMessage || 'Unable to detect GPS location. Please allow location access or use Map Pin.');
        return;
      }
      setPickupCity(gps.address || gps.city || '');
      if (setPickupCoords && gps.coords) {
        setPickupCoords(gps.coords);
      }
      setShowPickupDropdown(false);
    } catch (err: any) {
      setRouteError(err?.message || 'Unable to detect GPS location. Please allow location access or use Map Pin.');
    } finally {
      setIsDetectingGps(false);
    }
  };

  const getPhoneValidationMessage = (rawPhone: string, forceCheck = false): string => {
    const clean = (rawPhone || '').replace(/\D/g, '');
    if (!clean) {
      return forceCheck ? 'Mobile number is required. Please enter your 10-digit WhatsApp number.' : '';
    }
    if (!/^[6-9]/.test(clean)) {
      return 'Invalid mobile number: Indian mobile numbers must start with 6, 7, 8, or 9.';
    }
    if (clean.length < 10 && (forceCheck || phoneTouched || clean.length >= 1)) {
      return `Incomplete mobile number (${clean.length}/10 digits). Please enter all 10 digits.`;
    }
    return '';
  };

  // Single-dispatch WhatsApp OTP handler — strictly validates mandatory Customer Name & 10-digit Phone first
  const handleSendOtp = async (isResend: boolean = false) => {
    setNameTouched(true);
    setPhoneTouched(true);
    setOtpFieldError('');

    const cleanName = (inlineCustomerName || currentUser?.name || '').trim();
    if (!cleanName || cleanName.length < 2 || !/[a-zA-Z\u0900-\u097F]/.test(cleanName)) {
      setOtpError('Customer Name is mandatory. Please enter your full name (at least 2 characters) before requesting an OTP.');
      const nameEl = document.getElementById('booking-customer-name-input');
      if (nameEl) nameEl.focus();
      return;
    }

    const rawDigits = (customerMobile || '').replace(/\D/g, '');
    const phoneErr = getPhoneValidationMessage(rawDigits, true);
    if (phoneErr || rawDigits.length !== 10) {
      setOtpError(phoneErr || 'Please enter a valid 10-digit WhatsApp mobile number.');
      const mobileEl = document.getElementById('booking-mobile-input');
      if (mobileEl) mobileEl.focus();
      return;
    }

    const cleanNumber = sanitize10DigitPhone(rawDigits);
    if (cleanNumber.length !== 10) {
      setOtpError('Please enter a valid 10-digit WhatsApp mobile number starting with 6-9.');
      const mobileEl = document.getElementById('booking-mobile-input');
      if (mobileEl) mobileEl.focus();
      return;
    }

    if (sendingOtpLockRef.current || isSendingOtp) return;
    if (isResend && countdown > 0) return;
    if (!isResend && showInlineOtpBox && otpToken) {
      inlineOtpInputRef.current?.focus();
      return;
    }

    sendingOtpLockRef.current = true;
    setShowInlineOtpBox(true);
    setIsSendingOtp(true);
    setOtpError('');

    try {
      const res = await requestServerOtp(cleanNumber, {
        forceNew: isResend,
        customerName: cleanName
      });

      if (res.success && res.token) {
        setOtpToken(res.token);
        if (isResend) setOtpInput('');
        setOtpNotice(
          `Hello ${cleanName}, 4-digit OTP sent to your WhatsApp (+91 ${cleanNumber}). Enter it below & tap Submit OTP.`
        );
        setCountdown(30);
        setTimeout(() => inlineOtpInputRef.current?.focus(), 80);
      } else {
        setOtpError(res.message || 'Unable to send OTP right now. Please try again.');
      }
    } catch {
      setOtpError('Network issue while sending OTP. Please try again.');
    } finally {
      setIsSendingOtp(false);
      sendingOtpLockRef.current = false;
    }
  };

  const handleClickHereToGetOtp = async () => {
    await handleSendOtp(false);
  };

  const handleVerifyOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setNameTouched(true);
    setPhoneTouched(true);

    const cleanName = (inlineCustomerName || currentUser?.name || '').trim();
    if (!cleanName || cleanName.length < 2 || !/[a-zA-Z\u0900-\u097F]/.test(cleanName)) {
      setOtpError('Customer Name is mandatory. Please enter your full name before verifying OTP.');
      const nameEl = document.getElementById('booking-customer-name-input');
      if (nameEl) nameEl.focus();
      return;
    }

    const entered = otpInput.replace(/\D/g, '').trim();
    if (entered.length !== 4) {
      const msg = entered.length === 0
        ? 'OTP is required. Please enter the 4-digit OTP sent to your WhatsApp.'
        : `Incomplete OTP (${entered.length}/4 digits). Please enter all 4 digits.`;
      setOtpFieldError(msg);
      setOtpError(msg);
      inlineOtpInputRef.current?.focus();
      return;
    }

    const cleanNumber = sanitize10DigitPhone(customerMobile);
    if (!otpToken) {
      setOtpError('Please tap "Get OTP" first to receive your 4-digit WhatsApp OTP.');
      return;
    }

    setIsVerifyingOtp(true);
    setOtpError('');
    setOtpFieldError('');
    const verifyRes = await verifyServerOtp(cleanNumber, entered, otpToken);
    setIsVerifyingOtp(false);

    if (verifyRes.success) {
      setIsPhoneVerified(true);
      setShowInlineOtpBox(false);
      setShowOtpModal(false);
      setOtpError('');
      setOtpFieldError('');

      const loggedInCustomer: CustomerUser = {
        id: `CUST-${cleanNumber}`,
        name: cleanName,
        phone: cleanNumber,
        createdAt: new Date().toISOString()
      };

      try {
        const raw = localStorage.getItem('safar_registered_customers');
        let list: CustomerUser[] = raw ? JSON.parse(raw) : [];
        list = list.filter((u) => sanitize10DigitPhone(u.phone) !== cleanNumber);
        list.unshift(loggedInCustomer);
        localStorage.setItem('safar_registered_customers', JSON.stringify(list));
      } catch {}

      if (onLoginSuccess) {
        onLoginSuccess(loggedInCustomer);
      }
    } else {
      const failMsg =
        verifyRes.message ||
        verifyRes.error ||
        `Invalid OTP entered. Please check your WhatsApp (+91 ${cleanNumber}) and enter the correct 4-digit code.`;
      setOtpFieldError(failMsg);
      setOtpError(failMsg);
    }
  };

  const handleExploreSubmit = () => {
    setRouteError('');
    const cleanPickup = (pickupCity || '').trim();
    const cleanDrop = (dropCity || '').trim();

    if (!cleanPickup || cleanPickup.length < 2) {
      setRouteError('Please enter a valid Pickup City / Location before searching cabs.');
      document.getElementById('booking-pickup-city-input')?.focus();
      return;
    }
    if (tripType !== 'local' && (!cleanDrop || cleanDrop.length < 2)) {
      setRouteError('Please enter a valid Destination City / Location before searching cabs.');
      document.getElementById('booking-drop-city-input')?.focus();
      return;
    }
    if (!pickupDate || !pickupDate.trim()) {
      setRouteError('Please select a Pickup Date before searching cabs.');
      document.getElementById('booking-pickup-date-input')?.focus();
      return;
    }
    if ((tripType === 'roundtrip' || tripType === 'multiday') && (!returnDate || !returnDate.trim())) {
      setRouteError(
        tripType === 'multiday'
          ? 'Please select a Return Date for your Multi-Day Tour.'
          : 'Please select a Return Date for your Round Trip.'
      );
      document.getElementById('booking-return-date-input')?.focus();
      return;
    }
    if (!pickupTime || !pickupTime.trim()) {
      setRouteError('Please select a Pickup Time before searching cabs.');
      document.getElementById('booking-pickup-time-select')?.focus();
      return;
    }

    // If user typed a partial phone number, immediately highlight the error
    const rawDigits = (customerMobile || '').replace(/\D/g, '');
    if (rawDigits.length > 0 && rawDigits.length < 10) {
      setPhoneTouched(true);
      setOtpError(`Incomplete mobile number (${rawDigits.length}/10 digits). Please enter a complete 10-digit mobile number.`);
      document.getElementById('booking-mobile-input')?.focus();
      return;
    }

    setIsSearchingCabs(false);
    onExploreCabs();
  };

  const handleRequestManualQuote = async () => {
    const cleanPhone = sanitize10DigitPhone(customerMobile);
    if (cleanPhone.length !== 10) {
      setPhoneTouched(true);
      setOtpError('Please enter your 10-digit WhatsApp mobile number so our dispatch desk can send your custom quote.');
      document.getElementById('booking-mobile-input')?.focus();
      return;
    }
    setManualQuoteState({ submitting: true });
    const res = await submitManualQuoteRequest({
      pickupCity,
      dropCity,
      tripType,
      pickupDate,
      pickupTime,
      customerName: (inlineCustomerName || currentUser?.name || '').trim() || undefined,
      customerPhone: cleanPhone,
      stops: roundTripStops.map((s) => s.trim()).filter(Boolean),
      reason: routeErrorMessage || 'Unverified driving distance / Custom tour quote'
    });
    setManualQuoteState({
      submitting: false,
      ticketId: res.ticketId,
      message:
        res.message ||
        (res.success
          ? 'Manual quotation request sent to SafarIndiaCabs Dispatch Desk (+91 9570571516).'
          : 'Could not submit request online. Please tap WhatsApp Desk below.')
    });
  };

  const today = getLocalTodayDateString();
  const isPickupToday = Boolean(pickupDate && pickupDate === today);

  // Dynamically filter out past time slots when the selected pickup date is today
  const availableTimeSlots = (() => {
    if (!isPickupToday) {
      return TIME_SLOTS;
    }
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    // Only allow future time slots (at least 10 minutes ahead of current time)
    const futureSlots = TIME_SLOTS.filter((slot) => {
      const slotMins = parseTimeSlotToMinutes(slot);
      return slotMins > currentMinutes + 10;
    });
    if (futureSlots.length > 0) {
      return futureSlots;
    }
    // Late-night fallback if user is booking after 11:20 PM for today
    return ['11:45 PM'];
  })();

  // Automatically clear pickupTime if user selects Today and previously chosen time has already passed
  useEffect(() => {
    if (isPickupToday && pickupTime && !availableTimeSlots.includes(pickupTime)) {
      setPickupTime('');
    }
  }, [isPickupToday, pickupTime, availableTimeSlots, setPickupTime]);

  // Combine valid stops cleanly for pricing preview
  const validStops = roundTripStops.map((s) => (s || '').trim()).filter(Boolean);

  // Dynamic route preview fare to show Extra KM rate right next to Total KM
  const routePreviewFare = computeTripFare({
    tripType,
    cabId: 'sedan',
    distanceKm: calculatedDistance,
    extraKm: 0,
    pickupCity,
    dropCity,
    stops: validStops,
    waitingMinutes,
    days: tripDays,
    pickupDate,
    pickupTime,
    returnDate: tripType === 'roundtrip' || tripType === 'multiday' ? returnDate : undefined,
    localPackageId,
    includeTolls: false,
    routeVerified: !routeRequiresManualQuote
  });

  const renderAutocompleteDropdown = (
    predictions: GooglePlacePrediction[],
    isLoading: boolean,
    onSelect: (item: GooglePlacePrediction) => void,
    currentQuery: string
  ) => {
    const safePredictions = Array.isArray(predictions) ? predictions : [];
    const safeQuery = (currentQuery || '').trim();

    // Only show dropdown when user has actively typed at least 1 character
    if (safeQuery.length < 1) {
      return null;
    }

    return (
      <div className="absolute left-0 right-0 top-full mt-2 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 max-h-72 overflow-y-auto overscroll-contain divide-y divide-slate-100">
        <div className="px-3.5 py-2 bg-slate-50 flex items-center justify-between text-[11px] font-medium text-slate-500">
          <span>Matching Indian Cities &amp; Locations</span>
          {isLoading && <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin" />}
        </div>

        {safePredictions.length === 0 && !isLoading ? (
          <div className="p-4 text-center text-xs text-slate-500">
            No matching location found. You can type your exact city or address.
          </div>
        ) : (
          safePredictions.map((item, index) => {
            if (!item) return null;
            const mainLabel =
              item.mainText ||
              item.structured_formatting?.main_text ||
              item.description ||
              'Location';
            const subLabel =
              item.secondaryText ||
              item.structured_formatting?.secondary_text ||
              'India';
            const itemKey = item.placeId || item.place_id || `${item.description || mainLabel}-${index}`;

            return (
              <button
                key={itemKey}
                type="button"
                onMouseDown={(e) => {
                  // Prevent input blur before selection completes
                  e.preventDefault();
                  onSelect(item);
                }}
                className="w-full text-left px-4 py-3 hover:bg-amber-50/70 transition flex items-start gap-3 cursor-pointer"
              >
                <div className="mt-0.5 p-1.5 rounded-lg bg-slate-100">
                  {getPlaceIcon(item.types, item.category)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {mainLabel}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {subLabel}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    );
  };

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-200/90 px-5 sm:px-8 py-6 sm:py-8 space-y-5 relative z-20">
      
      {/* Primary Category Tabs */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 bg-slate-100 p-1.5 rounded-2xl">
        <button
          type="button"
          onClick={() => handleSelectCategory('outstation')}
          className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer ${
            activeMainCategory === 'outstation'
              ? 'bg-slate-900 text-amber-400 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Navigation className="w-4 h-4 shrink-0" />
          <span>Outstation</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectCategory('local')}
          className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer ${
            activeMainCategory === 'local'
              ? 'bg-slate-900 text-amber-400 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Car className="w-4 h-4 shrink-0" />
          <span>Local Rental</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectCategory('airport')}
          className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer ${
            activeMainCategory === 'airport'
              ? 'bg-slate-900 text-amber-400 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Plane className="w-4 h-4 shrink-0" />
          <span>Airport</span>
        </button>
      </div>

      {/* Sub-selection for Outstation (One-Way, Round Trip, Multi-Day, Custom) */}
      {activeMainCategory === 'outstation' && (
        <div className="flex items-center justify-between flex-wrap gap-2.5 pt-1">
          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTripType('oneway')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-bold text-xs transition cursor-pointer border ${
                tripType === 'oneway'
                  ? 'bg-amber-50 text-amber-900 border-amber-400'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${tripType === 'oneway' ? 'bg-amber-500' : 'bg-slate-300'}`} />
              One Way
            </button>

            <button
              type="button"
              onClick={() => {
                setTripType('roundtrip');
                if (pickupDate && (!returnDate || returnDate < pickupDate)) {
                  setReturnDate(pickupDate);
                }
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-bold text-xs transition cursor-pointer border ${
                tripType === 'roundtrip'
                  ? 'bg-amber-50 text-amber-900 border-amber-400'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${tripType === 'roundtrip' ? 'bg-amber-500' : 'bg-slate-300'}`} />
              Round Trip
            </button>

            <button
              type="button"
              onClick={() => {
                setTripType('multiday');
                if (pickupDate) {
                  const next = new Date(pickupDate);
                  if (!isNaN(next.getTime())) {
                    next.setDate(next.getDate() + 1);
                    if (!returnDate || returnDate <= pickupDate) {
                      setReturnDate(next.toISOString().split('T')[0]);
                    }
                  }
                }
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-bold text-xs transition cursor-pointer border ${
                tripType === 'multiday'
                  ? 'bg-amber-50 text-amber-900 border-amber-400'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${tripType === 'multiday' ? 'bg-amber-500' : 'bg-slate-300'}`} />
              Multi-Day Tour
            </button>

            <button
              type="button"
              onClick={() => setTripType('custom')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-bold text-xs transition cursor-pointer border ${
                tripType === 'custom'
                  ? 'bg-amber-50 text-amber-900 border-amber-400'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${tripType === 'custom' ? 'bg-amber-500' : 'bg-slate-300'}`} />
              Custom / Multi-Stop
            </button>
          </div>

          <button
            type="button"
            onClick={handleAddRoundTripStop}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-extrabold transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-amber-700" />
            Add City / Stop
          </button>
        </div>
      )}

      {/* Sub-selection for Airport */}
      {activeMainCategory === 'airport' && (
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => setAirportMode('pickup')}
            className={`px-4 py-2 rounded-xl font-bold text-xs transition cursor-pointer border ${
              airportMode === 'pickup'
                ? 'bg-amber-50 text-amber-900 border-amber-400'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Pickup from Airport
          </button>
          <button
            type="button"
            onClick={() => setAirportMode('drop')}
            className={`px-4 py-2 rounded-xl font-bold text-xs transition cursor-pointer border ${
              airportMode === 'drop'
                ? 'bg-amber-50 text-amber-900 border-amber-400'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Drop to Airport
          </button>
        </div>
      )}

      {/* Form Fields */}
      <div className="py-2 space-y-4 sm:space-y-5">
        
        {/* Row 1: From & To Locations */}
        <div className="grid grid-cols-1 sm:grid-cols-11 gap-4 items-center">
          
          {/* FROM / PICKUP */}
          <div
            ref={pickupRef}
            className={`${tripType === 'local' ? 'sm:col-span-6' : 'sm:col-span-5'} relative`}
          >
            <div className="flex items-center justify-between gap-1.5 mb-2">
              <label
                htmlFor={
                  tripType === 'airport' && airportMode === 'pickup'
                    ? 'booking-pickup-airport-select'
                    : 'booking-pickup-city-input'
                }
                className="block text-[11px] font-bold uppercase tracking-wider text-slate-600"
              >
                {tripType === 'airport' && airportMode === 'pickup' ? 'Airport Terminal' : 'From (Pickup City)'}
              </label>

              {!(tripType === 'airport' && airportMode === 'pickup') && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleUseCurrentGpsForPickup}
                    disabled={isDetectingGps}
                    title="Detect Current GPS Location & Reverse Geocode"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold transition cursor-pointer"
                  >
                    {isDetectingGps ? (
                      <Loader2 className="w-2.5 h-2.5 animate-spin text-emerald-600" />
                    ) : (
                      <LocateFixed className="w-2.5 h-2.5 text-emerald-600" />
                    )}
                    <span>GPS</span>
                  </button>
                  {onOpenRouteMap && (
                    <button
                      type="button"
                      onClick={() => onOpenRouteMap('pin_pickup')}
                      title="Select Pickup Location on Map Pin"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-slate-950 border border-slate-200 text-[10px] font-extrabold transition cursor-pointer"
                    >
                      <MapIcon className="w-2.5 h-2.5 text-amber-600" />
                      <span>Map Pin</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {tripType === 'airport' && airportMode === 'pickup' ? (
              <div className="relative">
                <select
                  id="booking-pickup-airport-select"
                  aria-label="Airport Terminal"
                  value={airportTerminal}
                  onChange={(e) => {
                    setAirportTerminal(e.target.value);
                    const found = MAJOR_AIRPORTS.find((a) => a.name === e.target.value);
                    if (found) setPickupCity(found.city);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl px-3.5 py-3 text-slate-900 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white appearance-none"
                >
                  {MAJOR_AIRPORTS.map((air) => (
                    <option key={air.code} value={air.name}>
                      {air.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            ) : (
              <div className="relative">
                <MapPin className="w-4 h-4 text-amber-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="booking-pickup-city-input"
                  aria-label="Pickup city or location"
                  type="text"
                  value={pickupCity}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPickupCity(val);
                    if (setPickupCoords) setPickupCoords(null);
                    setShowPickupDropdown(val.trim().length >= 1);
                  }}
                  placeholder="Enter pickup city"
                  className="w-full min-h-[50px] bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl pl-10 pr-8 py-3.5 text-slate-900 font-semibold text-sm placeholder:text-slate-400 focus:outline-none focus:border-amber-500 focus:bg-white transition"
                />
                {pickupCity && (
                  <button
                    type="button"
                    aria-label="Clear pickup location"
                    onClick={() => {
                      setPickupCity('');
                      if (setPickupCoords) setPickupCoords(null);
                      setShowPickupDropdown(false);
                      setPickupPredictions([]);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 p-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {showPickupDropdown &&
              pickupCity.trim().length >= 1 &&
              !(tripType === 'airport' && airportMode === 'pickup') &&
              renderAutocompleteDropdown(pickupPredictions, isLoadingPickup, handleSelectPickup, pickupCity)}
          </div>

          {/* Swap Button */}
          {tripType !== 'local' && (
            <div className="sm:col-span-1 flex justify-center sm:pt-5">
              <button
                type="button"
                onClick={handleSwapCities}
                aria-label="Swap Pickup and Destination"
                title="Swap Pickup & Destination"
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-amber-400 text-slate-700 hover:text-slate-950 border border-slate-200 flex items-center justify-center transition cursor-pointer"
              >
                <ArrowRightLeft className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* TO / DESTINATION OR LOCAL PACKAGE */}
          {tripType === 'local' ? (
            <div className="sm:col-span-5">
              <label
                htmlFor="booking-rental-package-select"
                className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5"
              >
                Rental Package
              </label>
              <div className="relative">
                <select
                  id="booking-rental-package-select"
                  aria-label="Rental Package"
                  value={localPackageId}
                  onChange={(e) => setLocalPackageId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl px-3.5 py-3 text-slate-900 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white appearance-none"
                >
                  {LOCAL_RENTAL_PACKAGES.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.label} — {pkg.sub}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          ) : (
            <div ref={dropRef} className="sm:col-span-5 relative">
              <div className="flex items-center justify-between gap-1.5 mb-2">
                <label
                  htmlFor={
                    tripType === 'airport' && airportMode === 'drop'
                      ? 'booking-drop-airport-select'
                      : 'booking-drop-city-input'
                  }
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-600"
                >
                  {tripType === 'airport' && airportMode === 'drop'
                    ? 'Destination Airport'
                    : tripType === 'roundtrip' && roundTripStops.length > 0
                    ? 'Stop 1 (First Destination City)'
                    : 'To (Destination City)'}
                </label>

                {!(tripType === 'airport' && airportMode === 'drop') && onOpenRouteMap && (
                  <button
                    type="button"
                    onClick={() => onOpenRouteMap('pin_drop')}
                    title="Select Destination Location on Map Pin"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-slate-950 border border-slate-200 text-[10px] font-extrabold transition cursor-pointer"
                  >
                    <MapIcon className="w-2.5 h-2.5 text-emerald-600" />
                    <span>Map Pin</span>
                  </button>
                )}
              </div>

              {tripType === 'airport' && airportMode === 'drop' ? (
                <div className="relative">
                  <select
                    id="booking-drop-airport-select"
                    aria-label="Destination Airport"
                    value={airportTerminal}
                    onChange={(e) => {
                      setAirportTerminal(e.target.value);
                      const found = MAJOR_AIRPORTS.find((a) => a.name === e.target.value);
                      if (found) setDropCity(found.city);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl px-3.5 py-3 text-slate-900 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white appearance-none"
                  >
                    {MAJOR_AIRPORTS.map((air) => (
                      <option key={air.code} value={air.name}>
                        {air.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              ) : (
                <div className="relative">
                  <MapPin className="w-4 h-4 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="booking-drop-city-input"
                    aria-label="Destination city or location"
                    type="text"
                    value={dropCity}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDropCity(val);
                      if (setDropCoords) setDropCoords(null);
                      setShowDropDropdown(val.trim().length >= 1);
                    }}
                    placeholder="Enter drop city"
                    className="w-full min-h-[50px] bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl pl-10 pr-8 py-3.5 text-slate-900 font-semibold text-sm placeholder:text-slate-400 focus:outline-none focus:border-amber-500 focus:bg-white transition"
                  />
                  {dropCity && (
                    <button
                      type="button"
                      aria-label="Clear destination location"
                      onClick={() => {
                        setDropCity('');
                        if (setDropCoords) setDropCoords(null);
                        setShowDropDropdown(false);
                        setDropPredictions([]);
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 p-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {showDropDropdown &&
                dropCity.trim().length >= 1 &&
                !(tripType === 'airport' && airportMode === 'drop') &&
                renderAutocompleteDropdown(dropPredictions, isLoadingDrop, handleSelectDrop, dropCity)}
            </div>
          )}
        </div>

        {/* MULTI-CITY / EXTRA STOPS BUILDER FOR OUTSTATION TRIPS */}
        {(tripType === 'roundtrip' || tripType === 'custom' || tripType === 'multiday' || (tripType === 'oneway' && roundTripStops.length > 0)) && (
          <div ref={stopsContainerRef} className="space-y-3 pt-1">
            {roundTripStops.map((stopValue, idx) => (
              <div key={idx} className="relative flex items-center gap-2">
                <div className="flex-1 relative">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-amber-700 mb-1">
                    Stop {idx + 1} (En-Route City / Sightseeing Waypoint)
                  </label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 text-amber-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={stopValue || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        handleUpdateRoundTripStop(idx, val);
                        setActiveStopDropdownIndex(val.trim().length >= 1 ? idx : null);
                      }}
                      placeholder={`Type stop city or landmark #${idx + 1} (e.g. Mathura, Agra)`}
                      className="w-full bg-amber-50/40 border border-amber-300 hover:border-amber-400 rounded-xl pl-10 pr-8 py-2.5 text-slate-900 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white transition"
                    />
                    {stopValue && (
                      <button
                        type="button"
                        onClick={() => {
                          handleUpdateRoundTripStop(idx, '');
                          setActiveStopDropdownIndex(null);
                          setStopPredictions([]);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {activeStopDropdownIndex === idx &&
                    (stopValue || '').trim().length >= 1 &&
                    renderAutocompleteDropdown(
                      stopPredictions,
                      isLoadingStop,
                      (item) => {
                        handleUpdateRoundTripStop(idx, item.description);
                        setActiveStopDropdownIndex(null);
                      },
                      stopValue || ''
                    )}
                </div>

                <button
                  type="button"
                  onClick={() => handleRemoveRoundTripStop(idx)}
                  title="Remove this stop"
                  className="mt-5 p-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}

            {roundTripStops.length < 6 && (tripType === 'roundtrip' || tripType === 'custom' || tripType === 'multiday' || roundTripStops.length > 0) && (
              <div className="bg-slate-50/90 border border-dashed border-slate-300 rounded-2xl p-3 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs text-slate-700 font-semibold">
                    Need en-route stops or multiple cities on your journey?
                  </span>
                  <button
                    type="button"
                    onClick={handleAddRoundTripStop}
                    className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-900 bg-amber-200/80 hover:bg-amber-300 px-3 py-1.5 rounded-xl transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    + Add Another City / Location
                  </button>
                </div>

                {/* Quick 1-Tap Popular Stop Chips */}
                <div className="flex items-center flex-wrap gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                    Quick Add Stop:
                  </span>
                  {QUICK_ROUNDTRIP_STOPS.map((cityStr) => {
                    const shortName = cityStr.split(',')[0];
                    const alreadyAdded = roundTripStops.some((s) =>
                      (s || '').toLowerCase().includes(shortName.toLowerCase())
                    );
                    if (alreadyAdded) return null;
                    return (
                      <button
                        key={cityStr}
                        type="button"
                        onClick={() => handleQuickAddStopCity(cityStr)}
                        className="text-[11px] font-semibold bg-white hover:bg-amber-50 text-slate-700 hover:text-amber-900 border border-slate-200 hover:border-amber-300 px-2.5 py-1 rounded-lg transition cursor-pointer"
                      >
                        + {shortName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Live Round Trip Route & Per-Leg Kilometer Breakdown */}
            {roundTripLegs.length > 0 && (
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 text-slate-700 font-semibold">
                  <span className="text-emerald-800 font-extrabold">Round Trip Route KM:</span>
                  {roundTripLegs.map((leg, i) => (
                    <span key={i} className="inline-flex items-center gap-1 bg-white px-2 py-0.5 rounded-md border border-emerald-200/80 text-[11px]">
                      <span>{leg.from} → {leg.to}</span>
                      <strong className="text-emerald-700 font-mono">({leg.distanceKm} KM)</strong>
                    </span>
                  ))}
                </div>
                <span className="font-mono font-extrabold text-emerald-900 bg-emerald-200/70 px-2.5 py-1 rounded-lg shrink-0">
                  Total: {routePreviewFare.billedDistanceKm} KM
                </span>
              </div>
            )}
          </div>
        )}

        {/* Row 2: Dates, Times & Mobile Number */}
        <div
          className={`grid grid-cols-1 ${
            tripType === 'roundtrip' || tripType === 'multiday' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
          } gap-4 pt-1 items-start`}
        >
          {/* Pickup Date */}
          <div>
            <label
              htmlFor="booking-pickup-date-input"
              className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2"
            >
              Pickup Date
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
              {!pickupDate && (
                <span className="pointer-events-none absolute left-10 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">
                  Select pickup date
                </span>
              )}
              <input
                id="booking-pickup-date-input"
                aria-label="Pickup Date"
                type="date"
                min={today}
                value={pickupDate}
                onClick={(e) => {
                  try {
                    (e.currentTarget as any).showPicker?.();
                  } catch {}
                }}
                onChange={(e) => {
                  const newPickup = e.target.value;
                  setPickupDate(newPickup);
                  if ((tripType === 'roundtrip' || tripType === 'multiday') && (!returnDate || returnDate < newPickup)) {
                    setReturnDate(newPickup);
                  }
                  if (routeError) setRouteError('');
                }}
                placeholder="Select pickup date"
                className={`w-full min-h-[50px] bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl pl-10 pr-3 py-3.5 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white cursor-pointer ${
                  pickupDate ? 'text-slate-900' : 'text-transparent focus:text-slate-900'
                }`}
              />
            </div>
          </div>

          {/* Return Date (Round Trip & Multi-Day) */}
          {(tripType === 'roundtrip' || tripType === 'multiday') && (
            <div>
              <div className="flex items-center justify-between gap-1 mb-1.5">
                <label
                  htmlFor="booking-return-date-input"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-600"
                >
                  Return Date ({tripDays === 1 ? 'Same Day · 1 Day' : `${tripDays} Days`})
                </label>
              </div>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
                {!returnDate && (
                  <span className="pointer-events-none absolute left-10 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">
                    Same day or return date
                  </span>
                )}
                <input
                  id="booking-return-date-input"
                  aria-label="Return Date"
                  type="date"
                  min={pickupDate || today}
                  value={returnDate}
                  onClick={(e) => {
                    try {
                      (e.currentTarget as any).showPicker?.();
                    } catch {}
                  }}
                  onChange={(e) => {
                    setReturnDate(e.target.value);
                    if (routeError) setRouteError('');
                  }}
                  placeholder="Select return date"
                  className={`w-full bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl pl-10 pr-3 py-3 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white cursor-pointer ${
                    returnDate ? 'text-slate-900' : 'text-transparent focus:text-slate-900'
                  }`}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                {[
                  { label: 'Same Day (1 Day)', addDays: 0 },
                  { label: '2 Days', addDays: 1 },
                  { label: '3 Days', addDays: 2 }
                ].map((opt) => {
                  const baseDateStr = pickupDate || today;
                  const dObj = new Date(baseDateStr);
                  if (!isNaN(dObj.getTime())) {
                    dObj.setDate(dObj.getDate() + opt.addDays);
                  }
                  const targetDate = !isNaN(dObj.getTime())
                    ? dObj.toISOString().split('T')[0]
                    : baseDateStr;
                  const isSelected = Boolean(returnDate && returnDate === targetDate);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        if (!pickupDate) setPickupDate(baseDateStr);
                        setReturnDate(targetDate);
                        if (routeError) setRouteError('');
                      }}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border transition cursor-pointer ${
                        isSelected
                          ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-2xs'
                          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Pickup Time & Optional Waiting Selector */}
          <div className="space-y-2.5">
            <div>
              <label
                htmlFor="booking-pickup-time-select"
                className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2"
              >
                Pickup Time
              </label>
              <div className="relative">
                <Clock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="booking-pickup-time-select"
                  aria-label="Pickup Time"
                  value={pickupTime}
                  onChange={(e) => {
                    setPickupTime(e.target.value);
                    if (routeError) setRouteError('');
                  }}
                  className={`w-full min-h-[50px] bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl pl-10 pr-8 py-3.5 font-semibold text-sm focus:outline-none focus:border-amber-500 focus:bg-white appearance-none ${
                    pickupTime ? 'text-slate-900' : 'text-slate-400'
                  }`}
                >
                  <option value="">
                    {isPickupToday ? 'Select upcoming pickup time (Today)' : 'Select pickup time'}
                  </option>
                  {availableTimeSlots.map((slot) => (
                    <option key={slot} value={slot} className="text-slate-900">
                      {slot}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            {tripType !== 'local' && setWaitingMinutes && (
              <div>
                <label
                  htmlFor="booking-waiting-select"
                  className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1"
                >
                  Expected Waiting (45m Free Grace)
                </label>
                <select
                  id="booking-waiting-select"
                  aria-label="Expected Waiting Time"
                  value={waitingMinutes}
                  onChange={(e) => setWaitingMinutes(Number(e.target.value) || 0)}
                  className="w-full bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-amber-500 focus:bg-white"
                >
                  <option value={0}>Up to 45 mins (₹0 Free Grace)</option>
                  <option value={60}>60 mins (+15 mins wait)</option>
                  <option value={120}>2 Hours (75 mins billed)</option>
                  <option value={180}>3 Hours (135 mins billed)</option>
                </select>
              </div>
            )}
          </div>

          {/* Customer Full Name & WhatsApp Number */}
          <div className="space-y-4">
            {!isPhoneVerified && (
              <div>
                <label
                  htmlFor="booking-customer-name-input"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2"
                >
                  Customer Name <span className="text-rose-600">*</span>
                </label>
                <input
                  id="booking-customer-name-input"
                  type="text"
                  required
                  value={inlineCustomerName}
                  onBlur={() => setNameTouched(true)}
                  onChange={(e) => {
                    setInlineCustomerName(e.target.value);
                    if (otpError) setOtpError('');
                  }}
                  placeholder="Enter your full name *"
                  className={`w-full min-h-[48px] bg-slate-50 border rounded-xl px-3.5 py-3 text-slate-900 font-semibold text-sm focus:outline-none focus:bg-white transition ${
                    nameTouched && inlineCustomerName.trim().length > 0 && inlineCustomerName.trim().length < 2
                      ? 'border-rose-500 bg-rose-50/40 ring-2 ring-rose-500/15'
                      : 'border-slate-200 hover:border-slate-300 focus:border-amber-500'
                  }`}
                />
                {nameTouched && inlineCustomerName.trim().length > 0 && inlineCustomerName.trim().length < 2 && (
                  <p role="alert" className="mt-1 text-[11px] font-bold text-rose-600 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Please enter at least 2 characters for your full name.</span>
                  </p>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="booking-mobile-input"
                className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2"
              >
                Mobile Number (WhatsApp) <span className="text-rose-600">*</span>
              </label>
              {(() => {
                const rawDigits = (customerMobile || '').replace(/\D/g, '');
                const livePhoneError = getPhoneValidationMessage(rawDigits, false);
                const hasPhoneError = Boolean(livePhoneError);

                return (
                  <>
                    <div className="relative flex items-center">
                      <Smartphone className={`w-4 h-4 absolute left-3.5 pointer-events-none ${hasPhoneError ? 'text-rose-500' : 'text-slate-500'}`} />
                      <span className="absolute left-9 text-xs font-bold text-slate-600 pointer-events-none">
                        +91
                      </span>
                      <input
                        id="booking-mobile-input"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={customerMobile}
                        onBlur={() => setPhoneTouched(true)}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                          if (setCustomerMobile) setCustomerMobile(val);
                          if (currentUser?.phone !== val) {
                            setIsPhoneVerified(false);
                            setShowInlineOtpBox(false);
                            setOtpToken('');
                            setCountdown(0);
                          }
                          if (val.length === 10 && !inlineCustomerName.trim()) {
                            try {
                              const raw = localStorage.getItem('safar_registered_customers');
                              const list: CustomerUser[] = raw ? JSON.parse(raw) : [];
                              const existing = list.find((u) => sanitize10DigitPhone(u.phone) === val);
                              if (existing?.name && !existing.name.startsWith('Traveler')) {
                                setInlineCustomerName(existing.name);
                              }
                            } catch {}
                          }
                          setOtpError('');
                        }}
                        placeholder="10-digit WhatsApp number"
                        aria-invalid={hasPhoneError}
                        className={`w-full min-h-[48px] bg-slate-50 border rounded-xl pl-16 pr-24 py-3 text-slate-900 font-semibold text-sm focus:outline-none focus:bg-white transition ${
                          hasPhoneError
                            ? 'border-rose-500 bg-rose-50/40 focus:border-rose-600 ring-2 ring-rose-500/15'
                            : 'border-slate-200 hover:border-slate-300 focus:border-amber-500'
                        }`}
                      />
                      {rawDigits.length === 10 && !hasPhoneError && (
                        <div className="absolute right-1.5">
                          {isPhoneVerified ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSendOtp(false)}
                              disabled={isSendingOtp || (showInlineOtpBox && countdown > 0)}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-600/70 text-white font-bold text-[11px] transition cursor-pointer disabled:cursor-not-allowed flex items-center gap-1"
                            >
                              {isSendingOtp ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>Sending</span>
                                </>
                              ) : showInlineOtpBox && countdown > 0 ? (
                                `${countdown}s`
                              ) : (
                                'Get OTP'
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Immediate Inline Phone Validation Error */}
                    {hasPhoneError && (
                      <div
                        role="alert"
                        className="mt-1.5 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold flex items-start gap-1.5 animate-in fade-in"
                      >
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        <span>{livePhoneError}</span>
                      </div>
                    )}
                  </>
                );
              })()}

              {/* PROMINENT "CLICK HERE TO GET OTP" BUTTON RIGHT BELOW MOBILE NUMBER */}
              {!isPhoneVerified && (
                <button
                  type="button"
                  onClick={() => handleSendOtp(false)}
                  disabled={isSendingOtp || (showInlineOtpBox && countdown > 0)}
                  className="mt-2.5 w-full min-h-[46px] flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 disabled:opacity-80 border border-emerald-300 text-emerald-900 transition cursor-pointer disabled:cursor-not-allowed group"
                >
                  <span className="flex items-center gap-2 text-xs font-extrabold text-emerald-800">
                    {isSendingOtp ? (
                      <Loader2 className="w-4 h-4 text-emerald-600 animate-spin shrink-0" />
                    ) : (
                      <MessageSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                    <span>
                      {isSendingOtp
                        ? 'Sending 4-Digit OTP to WhatsApp...'
                        : showInlineOtpBox && countdown > 0
                        ? `OTP Sent to WhatsApp ✓`
                        : 'Get OTP on WhatsApp'}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-black text-white bg-emerald-600 group-hover:bg-emerald-700 px-3 py-1 rounded-lg">
                    {isSendingOtp ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" /> Sending...
                      </>
                    ) : showInlineOtpBox && countdown > 0 ? (
                      `Wait ${countdown}s`
                    ) : (
                      <>
                        Get OTP <ArrowRight className="w-3 h-3" />
                      </>
                    )}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* INLINE 4-DIGIT OTP INPUT & SUBMIT BOX RIGHT BELOW MOBILE NUMBER */}
        {!isPhoneVerified && showInlineOtpBox && (
          <div className="p-4 rounded-2xl bg-emerald-50/80 border-2 border-emerald-300 space-y-3 animate-in fade-in">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Enter 4-Digit WhatsApp OTP to Verify (+91 {customerMobile})</span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {otpNotice || 'Enter the 4-digit OTP received on your WhatsApp below and tap Submit OTP.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <input
                  ref={inlineOtpInputRef}
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={otpInput}
                  aria-label="4-Digit WhatsApp OTP"
                  aria-invalid={Boolean(otpFieldError)}
                  onChange={(e) => {
                    setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setOtpError('');
                    setOtpFieldError('');
                  }}
                  placeholder="4-Digit OTP"
                  className={`w-36 min-h-[46px] bg-white border-2 rounded-xl px-3.5 py-2.5 text-center text-base tracking-[0.25em] font-mono font-extrabold text-slate-900 focus:outline-none placeholder:tracking-normal placeholder:font-sans placeholder:text-xs placeholder:text-slate-400 transition ${
                    otpFieldError
                      ? 'border-rose-500 bg-rose-50/50 focus:border-rose-600 ring-2 ring-rose-500/20'
                      : 'border-emerald-400 focus:border-emerald-600'
                  }`}
                />
                <button
                  type="button"
                  disabled={isVerifyingOtp || isSendingOtp}
                  onClick={() => handleVerifyOtp()}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-amber-400 font-extrabold text-xs transition cursor-pointer shrink-0 flex items-center gap-2 shadow-xs"
                >
                  {isVerifyingOtp ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Submit OTP</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={countdown > 0 || isSendingOtp}
                  onClick={() => handleSendOtp(true)}
                  className="min-h-[42px] text-xs font-bold text-emerald-700 hover:text-emerald-900 disabled:text-slate-400 px-2.5 py-1.5 cursor-pointer disabled:cursor-not-allowed"
                >
                  {countdown > 0 ? `Resend (${countdown}s)` : 'Resend OTP'}
                </button>
              </div>
            </div>
          </div>
        )}

        {(otpError || routeError) && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-bold flex items-start gap-2 animate-in fade-in"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{otpError || routeError}</span>
          </div>
        )}

        {/* Manual Quote Fallback Card when Road Route Cannot Be Automatically Verified */}
        {routeRequiresManualQuote && tripType !== 'local' && pickupCity.trim().length >= 2 && dropCity.trim().length >= 2 && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2.5 text-xs">
            <div className="flex items-start gap-2 text-amber-950 font-bold">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div>Custom / Unverified Route — Instant Manual Dispatch Quote Required</div>
                <p className="text-[11px] text-amber-800 font-medium mt-0.5">
                  {routeErrorMessage ||
                    'Our automated highway check could not verify the road distance for this location combination. Submit a quick quote request for exact door-to-door pricing.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={manualQuoteState.submitting}
                onClick={handleRequestManualQuote}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-400 font-extrabold text-xs transition cursor-pointer disabled:opacity-60"
              >
                {manualQuoteState.submitting ? 'Submitting Quote Request...' : 'Request Manual Quotation'}
              </button>
              <a
                href={buildWhatsAppSchemeUrl(
                  `Hi SafarIndiaCabs, please share a manual cab quote from ${pickupCity} to ${dropCity}${
                    validStops.length ? ` via ${validStops.join(', ')}` : ''
                  } (${tripType}).`
                )}
                onClick={(e) =>
                  triggerWhatsAppDeepLink(
                    e,
                    `Hi SafarIndiaCabs, please share a manual cab quote from ${pickupCity} to ${dropCity}.`
                  )
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs transition"
              >
                WhatsApp Dispatch Desk (+91 9570571516)
              </a>
            </div>
            {manualQuoteState.message && (
              <div className="text-[11px] font-bold text-emerald-800 bg-white/80 border border-emerald-200 rounded-xl px-3 py-2">
                {manualQuoteState.ticketId ? `[${manualQuoteState.ticketId}] ` : ''}
                {manualQuoteState.message}
              </div>
            )}
          </div>
        )}

        {/* Clean Route Preview Strip */}
        {!routeRequiresManualQuote && tripType !== 'local' && pickupCity.trim().length >= 2 && dropCity.trim().length >= 2 && (
          <div className="bg-slate-50 border border-slate-200/90 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-700 font-semibold">
              <RouteIcon className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {routeSummary || `${pickupCity.split(',')[0]} → ${dropCity.split(',')[0]}`} ·{' '}
                <strong className="text-slate-950 font-mono">{calculatedDistance} KM</strong>
                {travelDuration ? ` · ${travelDuration}` : ''}
              </span>
            </div>

            {onOpenRouteMap && (
              <button
                type="button"
                onClick={() => onOpenRouteMap('route_preview')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-400 font-bold text-xs transition cursor-pointer shrink-0"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>View Route Map</span>
              </button>
            )}
          </div>
        )}

        {/* Bottom Bar: Clean Route Distance + Dynamic Extra KM Rate & Primary CTA */}
        <div className="pt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-slate-600">
            <span className="font-bold text-slate-900">
              {routeRequiresManualQuote
                ? 'Distance: Manual Quote'
                : `Total Distance: ${routePreviewFare.billedDistanceKm} KM`}
            </span>
            <span className="text-slate-300">•</span>
            <span className="font-semibold text-amber-800 bg-amber-50 border border-amber-200/80 px-2.5 py-1 rounded-lg">
              Extra KM: ₹{routePreviewFare.extraKmRate}/km
            </span>
            {validStops.length > 0 && (
              <>
                <span className="text-slate-300">•</span>
                <span className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                  Stops: {validStops.map((s) => s.split(',')[0]).join(' → ')}
                </span>
              </>
            )}
            {routePreviewFare.isHillRoute && (
              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-1 rounded-lg">
                <Mountain className="w-3.5 h-3.5" />
                <span>
                  {routePreviewFare.isDifficultMountainRoute
                    ? 'Mountain Terrain'
                    : routePreviewFare.pickupIsHill
                    ? 'Hill Area Pickup'
                    : 'Hill Area Drop'}
                </span>
              </span>
            )}
            {travelDuration && !routeRequiresManualQuote && (
              <>
                <span className="text-slate-300 hidden sm:inline">•</span>
                <span className="text-slate-500 hidden sm:inline">Est. {travelDuration}</span>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={isSearchingCabs}
            onClick={handleExploreSubmit}
            className="min-h-[52px] bg-amber-400 hover:bg-amber-500 disabled:bg-amber-300 text-slate-950 font-black px-8 py-4 rounded-2xl text-sm shadow-md transition active:scale-98 cursor-pointer shrink-0 flex items-center justify-center gap-2.5"
          >
            {isSearchingCabs ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-slate-950 shrink-0" />
                <span>Searching Available Cabs...</span>
              </>
            ) : (
              <>
                <Car className="w-5 h-5 text-slate-950 shrink-0" />
                <span>{routeRequiresManualQuote ? 'View Quote Options →' : 'Search Available Cabs →'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
