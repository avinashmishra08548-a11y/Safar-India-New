import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  X, 
  ShieldCheck, 
  CreditCard, 
  CheckCircle,
  Car,
  QrCode,
  Loader2,
  Smartphone,
  AlertCircle,
  Tag,
  RefreshCw,
  Clock
} from 'lucide-react';
import { CabVehicle, CustomerUser, TripType, BookingRecord } from '../types';
import {
  computeTripFare,
  formatINR,
  FareCalculationResult,
  PROMO_DISCOUNT_AMOUNT,
  PROMO_SUCCESS_MESSAGE,
  isDrVijayKumarMatch,
  isValidFirst300Promo,
  buildBookingFareSnapshot
} from '../utils/fareCalculator';
import { Coordinates } from '../utils/googleMapsService';
import {
  getVehicleTollFromEstimate,
  TollGuruEstimateResult
} from '../utils/tollGuruService';
import {
  sendDualBookingNotifications,
  sanitize10DigitPhone,
  markBookingNotificationDispatched
} from '../utils/smsService';
import {
  launchCashfreeModalCheckout,
  loadCashfreeSdk,
  verifyCashfreeOrder
} from '../utils/cashfreeService';
import {
  generateNextSequentialBookingId,
  peekNextSequentialBookingId,
  saveBookingToCloudDatabase
} from '../lib/bookingDatabase';
import {
  markCustomerSearchBooked,
  notifyBookingConfirmedViaEdge,
  trackCustomerFareSearch
} from '../utils/whatsappAutomationService';

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  cab: CabVehicle;
  fareDetails: FareCalculationResult;
  tripType: TripType;
  pickupCity: string;
  dropCity: string;
  stops?: string[];
  waitingMinutes?: number;
  tripDays?: number;
  routeVerified?: boolean;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  localPackageId: string;
  airportMode: 'pickup' | 'drop';
  airportTerminal: string;
  currentUser: CustomerUser | null;
  includeTolls?: boolean;
  setIncludeTolls?: (val: boolean) => void;
  estimatedTollInr?: number;
  tollGuruEstimate?: TollGuruEstimateResult | null;
  isCalculatingToll?: boolean;
  parkingExtra?: boolean;
  setParkingExtra?: (val: boolean) => void;
  promoCode?: string;
  setPromoCode?: (code: string) => void;
  isPromoApplied?: boolean;
  setIsPromoApplied?: (applied: boolean) => void;
  welcomeMessage?: string;
  pickupCoords?: Coordinates | null;
  dropCoords?: Coordinates | null;
  routeProvider?: string;
  routeSummary?: string;
  routeDurationText?: string;
  routeGeometry?: Array<[number, number]>;
  onBookingSuccess: (booking: BookingRecord) => void;
}

export const BookingModal: React.FC<BookingModalProps> = ({
  isOpen,
  onClose,
  cab,
  fareDetails,
  tripType,
  pickupCity,
  dropCity,
  stops = [],
  waitingMinutes = 0,
  tripDays = 1,
  routeVerified = true,
  pickupDate,
  pickupTime,
  returnDate,
  returnTime,
  localPackageId,
  airportMode,
  airportTerminal,
  currentUser,
  includeTolls: externalIncludeTolls,
  setIncludeTolls: setExternalIncludeTolls,
  estimatedTollInr: externalEstimatedTollInr,
  tollGuruEstimate = null,
  isCalculatingToll = false,
  parkingExtra: externalParkingExtra,
  setParkingExtra: setExternalParkingExtra,
  promoCode: externalPromoCode,
  setPromoCode: setExternalPromoCode,
  isPromoApplied: externalIsPromoApplied,
  setIsPromoApplied: setExternalIsPromoApplied,
  welcomeMessage,
  pickupCoords,
  dropCoords,
  routeProvider,
  routeSummary,
  routeDurationText,
  routeGeometry,
  onBookingSuccess
}) => {
  const [customerName, setCustomerName] = useState(currentUser?.name || '');
  const [customerPhone, setCustomerPhone] = useState(currentUser?.phone || '');
  const [customerEmail, setCustomerEmail] = useState(currentUser?.email || '');
  const [pickupAddress, setPickupAddress] = useState(pickupCity || '');
  const [landmark, setLandmark] = useState('');
  const [dropAddress, setDropAddress] = useState(dropCity || '');
  const [specialNotes] = useState('');

  // GST optional
  const [needGst, setNeedGst] = useState(false);
  const [gstNumber, setGstNumber] = useState(currentUser?.gstNumber || '');
  const [gstCompanyName, setGstCompanyName] = useState(currentUser?.companyName || '');

  // Customer-selectable Highway Toll Tax option (Live TollGuru / Google Routes / 2026 NHAI FASTag)
  const vehicleTollInfo = getVehicleTollFromEstimate(tollGuruEstimate, cab.id);
  const modalTollSource =
    tripType === 'local'
      ? 'local_default'
      : tollGuruEstimate?.source || fareDetails.tollSource || undefined;
  const isModalLiveServerToll =
    modalTollSource === 'tollguru' || modalTollSource === 'google_routes';
  const routeEstimatedTollInr =
    tripType === 'local'
      ? 0
      : isModalLiveServerToll
      ? vehicleTollInfo.tagCost
      : modalTollSource === 'local_default'
      ? 0
      : Math.max(0, Math.round(Number(externalEstimatedTollInr ?? fareDetails.estimatedTollInr ?? 0)));
  const routeEstimatedCashTollInr =
    tripType === 'local'
      ? 0
      : isModalLiveServerToll
      ? vehicleTollInfo.cashCost
      : Math.max(0, Math.round(Number(fareDetails.estimatedCashTollInr ?? 0)));
  const [includeTollsState, setIncludeTollsState] = useState<boolean>(
    Boolean(externalIncludeTolls ?? (fareDetails.highwayToll > 0))
  );
  const handleToggleIncludeTolls = (nextVal: boolean) => {
    setIncludeTollsState(nextVal);
    setExternalIncludeTolls?.(nextVal);
  };
  const [extraKmState] = useState<number>(fareDetails.extraKm || 0);
  const [returnDateState, setReturnDateState] = useState<string>(returnDate || pickupDate);
  const [returnTimeState, setReturnTimeState] = useState<string>(returnTime || '06:00 PM');
  const [addonCarrier, setAddonCarrier] = useState(false);
  const [addonAssuredModel, setAddonAssuredModel] = useState(false);
  const [addonPet, setAddonPet] = useState(false);

  // Promo Code & Dr. Vijay Kumar Automatic ₹300 Discount States
  const initialPromoApplied = Boolean(
    externalIsPromoApplied ||
      fareDetails.promoDiscount >= PROMO_DISCOUNT_AMOUNT ||
      isValidFirst300Promo(externalPromoCode, `${currentUser?.name || ''} ${welcomeMessage || ''}`)
  );
  const [promoCodeInput, setPromoCodeInput] = useState<string>(
    externalPromoCode || (initialPromoApplied ? 'FIRST300' : '')
  );
  const [promoApplied, setPromoApplied] = useState<boolean>(initialPromoApplied);
  const [promoStatus, setPromoStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(
    initialPromoApplied ? { type: 'success', message: PROMO_SUCCESS_MESSAGE } : null
  );

  // Stable Booking ID per BookingModal session so retries NEVER create duplicate Booking IDs
  const [sessionBookingId, setSessionBookingId] = useState<string>(() => peekNextSequentialBookingId());
  const hasReservedSessionIdRef = useRef<boolean>(false);

  // Payment choice: 20% advance or 100% full via Cashfree v3 Checkout
  const [paymentMode, setPaymentMode] = useState<'advance_20' | 'full'>('advance_20');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState('Initializing secure Cashfree payment...');
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [lastCashfreeOrderId, setLastCashfreeOrderId] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState('');

  const bottomAlertRef = useRef<HTMLDivElement | null>(null);

  // Sync fields when modal opens with latest props
  useEffect(() => {
    if (isOpen) {
      if (currentUser?.name) setCustomerName(currentUser.name);
      if (currentUser?.phone) setCustomerPhone(currentUser.phone);
      if (currentUser?.email) setCustomerEmail(currentUser.email);
      setPickupAddress(pickupCity || '');
      setDropAddress(dropCity || '');
      setIncludeTollsState(Boolean(externalIncludeTolls ?? (fareDetails.highwayToll > 0)));
      setReturnDateState(returnDate || pickupDate);
      setReturnTimeState(returnTime || '06:00 PM');
      setErrorMessage('');
      setIsProcessing(false);
      setIsCheckingStatus(false);
      setLastCashfreeOrderId('');
      hasReservedSessionIdRef.current = false;
      setSessionBookingId(peekNextSequentialBookingId());
    }
  }, [isOpen, currentUser, pickupCity, dropCity, tripType, externalIncludeTolls, fareDetails.highwayToll, returnDate, pickupDate, returnTime]);

  // Automatically check if user name, welcome message, or external promo matches Dr. Vijay Kumar or FIRST300
  useEffect(() => {
    const combinedWelcomeOrName = `${customerName || ''} ${currentUser?.name || ''} ${welcomeMessage || ''}`.trim();
    if (isDrVijayKumarMatch(combinedWelcomeOrName)) {
      setPromoApplied(true);
      setExternalIsPromoApplied?.(true);
      if (!promoCodeInput.trim()) {
        setPromoCodeInput('FIRST300');
        setExternalPromoCode?.('FIRST300');
      }
      setPromoStatus({ type: 'success', message: PROMO_SUCCESS_MESSAGE });
    } else if (externalIsPromoApplied || fareDetails.promoDiscount >= PROMO_DISCOUNT_AMOUNT) {
      setPromoApplied(true);
      if (!promoCodeInput.trim()) {
        setPromoCodeInput(externalPromoCode || 'FIRST300');
      }
      setPromoStatus({ type: 'success', message: PROMO_SUCCESS_MESSAGE });
    }
  }, [customerName, currentUser?.name, welcomeMessage, externalIsPromoApplied, fareDetails.promoDiscount]);

  const handleApplyPromo = (codeOverride?: string) => {
    const rawCode = (codeOverride !== undefined ? codeOverride : promoCodeInput).trim();
    const combinedWelcomeOrName = `${customerName || ''} ${currentUser?.name || ''} ${welcomeMessage || ''}`.trim();

    if (isValidFirst300Promo(rawCode, combinedWelcomeOrName)) {
      const normalizedDisplayCode = rawCode.toUpperCase() === 'FIRST300' || !rawCode ? 'FIRST300' : rawCode;
      setPromoCodeInput(normalizedDisplayCode);
      setExternalPromoCode?.(normalizedDisplayCode);
      setPromoApplied(true);
      setExternalIsPromoApplied?.(true);
      setPromoStatus({ type: 'success', message: PROMO_SUCCESS_MESSAGE });
    } else {
      setPromoApplied(false);
      setExternalIsPromoApplied?.(false);
      setPromoStatus({
        type: 'error',
        message: 'Invalid promo code. Please enter a valid code.'
      });
    }
  };

  // Pre-warm Cashfree v3 Checkout SDK as soon as BookingModal opens
  useEffect(() => {
    if (isOpen) {
      loadCashfreeSdk().catch(() => {});
    }
  }, [isOpen]);

  // If user enters a 10-digit mobile number in BookingModal, track their fare search in Supabase `ride_searches`
  useEffect(() => {
    if (!isOpen) return;
    const cleanPhone = sanitize10DigitPhone(customerPhone);
    if (cleanPhone.length !== 10) return;
    const targetPickup = (pickupAddress || pickupCity || '').trim();
    const targetDrop =
      tripType === 'local'
        ? `${(pickupCity || 'Local').trim()} Local`
        : (dropAddress || dropCity || '').trim();
    if (!targetPickup || !targetDrop) return;

    const timer = window.setTimeout(() => {
      trackCustomerFareSearch({
        customerPhone: cleanPhone,
        customerName: customerName.trim() || currentUser?.name || 'Website Visitor',
        tripType,
        pickupCity: targetPickup,
        dropCity: targetDrop,
        vehicleType: cab.name || 'Sedan AC',
        pickupDate,
        distanceKm: fareDetails.distanceKm,
        estimatedFare: Math.round(Number(fareDetails.totalFare || 0))
      }).catch((err) => {
        console.error('[ride_searches] BookingModal phone tracking error:', err);
      });
    }, 600);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, customerPhone]);

  // Whenever an error occurs, make sure the alert right above the Pay button is scrolled into view
  useEffect(() => {
    if (isOpen && errorMessage && bottomAlertRef.current) {
      bottomAlertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isOpen, errorMessage]);

  // Live fare calculation synchronized with server
  const activeFare = computeTripFare({
    tripType,
    cabId: cab.id,
    distanceKm: fareDetails.distanceKm,
    extraKm: extraKmState,
    pickupCity,
    dropCity,
    stops,
    waitingMinutes,
    days: tripDays,
    pickupDate,
    pickupTime,
    returnDate: tripType === 'roundtrip' || tripType === 'multiday' ? returnDateState : undefined,
    returnTime: tripType === 'roundtrip' || tripType === 'multiday' ? returnTimeState : undefined,
    localPackageId,
    includeTolls: includeTollsState,
    estimatedTollInr: routeEstimatedTollInr,
    estimatedCashTollInr: routeEstimatedCashTollInr,
    tollSource: modalTollSource,
    addonCarrier,
    addonPet,
    addonAssuredModel,
    promoCode: promoApplied ? 'FIRST300' : '',
    promoDiscount: promoApplied ? PROMO_DISCOUNT_AMOUNT : 0,
    customerName,
    routeGeometry,
    routeVerified
  });

  const actualTripDistanceKm =
    tripType === 'local'
      ? activeFare.billedDistanceKm
      : tripType === 'roundtrip' || tripType === 'multiday'
      ? Math.round(Number(fareDetails.distanceKm || 0) * 2 + Number(extraKmState || 0))
      : Math.round(Number(fareDetails.distanceKm || 0) + Number(extraKmState || 0));

  const resolvedModalTollInr =
    tripType === 'local'
      ? 0
      : Math.max(0, Math.round(Number(activeFare.estimatedTollInr ?? routeEstimatedTollInr ?? 0)));
  const resolvedModalCashTollInr =
    tripType === 'local'
      ? 0
      : Math.max(0, Math.round(Number(activeFare.estimatedCashTollInr ?? routeEstimatedCashTollInr ?? 0)));

  const payableNowAmount = paymentMode === 'advance_20' ? activeFare.advanceFare : activeFare.totalFare;
  const balanceDueAmount = paymentMode === 'advance_20' ? activeFare.balanceDue : 0;

  const buildCurrentBookingDraft = useCallback(
    (resolvedBookingId: string, paymentChannelLabel = 'UPI / QR'): BookingRecord => {
      const cleanPhone = sanitize10DigitPhone(customerPhone) || '9570571516';
      const methodLabel = paymentChannelLabel || 'UPI / QR';
      const boundedGeometry = Array.isArray(routeGeometry) ? routeGeometry.slice(0, 40) : undefined;
      const fareSnapshot = buildBookingFareSnapshot(activeFare, routeProvider || 'google_maps');

      return {
        id: resolvedBookingId,
        tripType,
        pickupCity,
        dropCity,
        stops: stops.map((s) => s.trim()).filter(Boolean),
        waitingMinutes,
        pickupCoords: pickupCoords || undefined,
        dropCoords: dropCoords || undefined,
        routeProvider: routeProvider || 'google_maps',
        routeSummary: routeSummary || `${pickupCity} → ${dropCity} Highway`,
        routeDurationText: routeDurationText || undefined,
        routeGeometry: boundedGeometry,
        pricingVersion: activeFare.pricingVersion || 1,
        locationCategories: activeFare.locationCategories,
        competitorBenchmark: activeFare.competitorBenchmark,
        requiresManualQuote: Boolean(activeFare.requiresManualQuote),
        fareSnapshot,
        pickupAddress: pickupAddress.trim() || pickupCity,
        landmark: landmark.trim() || undefined,
        dropAddress: dropAddress.trim() || undefined,
        pickupDate,
        pickupTime,
        returnDate: tripType === 'roundtrip' || tripType === 'multiday' ? returnDateState : undefined,
        returnTime: tripType === 'roundtrip' || tripType === 'multiday' ? returnTimeState : undefined,
        tripDays: activeFare.daysCount || tripDays || 1,
        localPackage: tripType === 'local' ? localPackageId : undefined,
        airportMode: tripType === 'airport' ? airportMode : undefined,
        airportTerminal: airportTerminal.trim() || undefined,
        cabId: cab.id,
        cabName: `${cab.name} (${cab.models})`,
        distanceKm: actualTripDistanceKm > 0 ? actualTripDistanceKm : activeFare.billedDistanceKm,
        baseFare: activeFare.baseFare + activeFare.addonsTotal,
        driverAllowance: activeFare.driverAllowance,
        tollsAndTaxes: activeFare.tollsAndTaxes,
        highwayToll: activeFare.highwayToll || 0,
        statePermitTax: activeFare.statePermitTax,
        himachalEntryFee: activeFare.himachalEntryFee || 0,
        hillStationCharge: activeFare.hillStationCharge || 0,
        nightCharge: activeFare.nightCharges || 0,
        gstAmount: activeFare.gstAmount,
        discountAmount: activeFare.promoDiscount > 0 ? activeFare.promoDiscount : undefined,
        promoCode: activeFare.promoCodeApplied || undefined,
        totalFare: activeFare.totalFare,
        advancePaid: payableNowAmount,
        balanceDue: balanceDueAmount,
        paymentMode,
        paymentMethod:
          paymentMode === 'advance_20'
            ? `Cashfree ${methodLabel} (20% Advance)`
            : `Cashfree ${methodLabel} (100% Full Fare)`,
        paymentStatus: 'PAID',
        transactionId: '',
        customerName: customerName.trim() || 'Guest Passenger',
        customerPhone: cleanPhone,
        customerEmail: customerEmail.trim() || undefined,
        customerGst: needGst ? gstNumber.trim().toUpperCase() : undefined,
        gstCompanyName: needGst ? gstCompanyName.trim() : undefined,
        status: 'confirmed',
        createdAt: new Date().toISOString(),
        notes:
          [
            specialNotes.trim(),
            includeTollsState
              ? activeFare.highwayToll > 0
                ? `HIGHWAY TOLL INCLUDED (₹${activeFare.highwayToll}) · PARKING EXTRA AS PER ACTUALS`
                : 'HIGHWAY TOLL INCLUDED (₹0) · PARKING EXTRA AS PER ACTUALS'
              : 'TOLL & PARKING EXTRA AS PER ACTUALS',
            activeFare.promoDiscount > 0 ? `Promo Applied: FIRST300 (-₹${activeFare.promoDiscount})` : '',
            extraKmState > 0 ? `Extra Slider KM Included: +${extraKmState} KM` : '',
            addonCarrier ? 'Add-on: Roof Carrier' : '',
            addonAssuredModel ? 'Add-on: Assured New Model' : '',
            addonPet ? 'Add-on: Pet Travel' : ''
          ]
            .filter(Boolean)
            .join(' | ') || undefined
      };
    },
    [
      customerPhone,
      routeGeometry,
      activeFare,
      routeProvider,
      tripType,
      pickupCity,
      dropCity,
      stops,
      waitingMinutes,
      tripDays,
      pickupCoords,
      dropCoords,
      routeSummary,
      routeDurationText,
      pickupAddress,
      landmark,
      dropAddress,
      pickupDate,
      pickupTime,
      returnDateState,
      returnTimeState,
      localPackageId,
      airportMode,
      airportTerminal,
      cab.id,
      cab.name,
      cab.models,
      includeTollsState,
      payableNowAmount,
      balanceDueAmount,
      paymentMode,
      customerName,
      customerEmail,
      needGst,
      gstNumber,
      gstCompanyName,
      specialNotes,
      extraKmState,
      addonCarrier,
      addonAssuredModel,
      addonPet
    ]
  );

  const finalizeVerifiedBookingSuccess = useCallback(
    async (
      paymentId: string,
      bookingDraft: BookingRecord,
      cashfreeOrderId?: string,
      serverNotificationsDispatched?: boolean
    ) => {
      const finalConfirmedBooking: BookingRecord = {
        ...bookingDraft,
        status: 'confirmed',
        paymentStatus: 'PAID',
        cashfreeOrderId: cashfreeOrderId || bookingDraft.cashfreeOrderId,
        transactionId: paymentId
      };

      try {
        await saveBookingToCloudDatabase(finalConfirmedBooking);
      } catch (dbErr) {
        console.warn('Cloud booking database persistence notice:', dbErr);
      }

      // Mark open ride_searches as BOOKED and invoke Supabase Edge Function `whatsapp-service` (BOOKING_CONFIRMED)
      const cleanBookingCode = String(finalConfirmedBooking.id || '')
        .replace(/^#/, '')
        .trim()
        .toUpperCase();
      markCustomerSearchBooked(finalConfirmedBooking.customerPhone, cleanBookingCode).catch(
        () => {}
      );
      notifyBookingConfirmedViaEdge({
        booking_code: cleanBookingCode,
        customer_name: finalConfirmedBooking.customerName || 'Traveler',
        customer_phone: finalConfirmedBooking.customerPhone,
        pickup:
          finalConfirmedBooking.pickupAddress ||
          finalConfirmedBooking.pickupCity ||
          'Pickup',
        drop:
          finalConfirmedBooking.dropAddress ||
          finalConfirmedBooking.dropCity ||
          'Drop',
        pickup_datetime: `${finalConfirmedBooking.pickupDate} @ ${finalConfirmedBooking.pickupTime}`,
        trip_type: finalConfirmedBooking.tripType || 'oneway',
        vehicle_type: finalConfirmedBooking.cabName || 'Sedan AC',
        total_fare: Math.round(Number(finalConfirmedBooking.totalFare || 0)),
        advance_paid: Math.round(Number(finalConfirmedBooking.advancePaid || 0)),
        balance_due: Math.round(Number(finalConfirmedBooking.balanceDue || 0))
      }).catch(() => {});

      if (serverNotificationsDispatched) {
        markBookingNotificationDispatched(finalConfirmedBooking.id);
      } else {
        try {
          await sendDualBookingNotifications(finalConfirmedBooking);
        } catch (smsError) {
          console.warn('Dual notification dispatch notice:', smsError);
        }
      }

      setIsProcessing(false);
      setIsCheckingStatus(false);
      setLastCashfreeOrderId('');
      onBookingSuccess(finalConfirmedBooking);
    },
    [onBookingSuccess]
  );

  if (!isOpen) return null;

  const validatePassengerForm = (): string | null => {
    if (!customerName.trim() || customerName.trim().length < 2) {
      setErrorMessage('Please enter passenger Full Name (at least 2 characters) before proceeding to payment.');
      const nameInput = document.getElementById('traveler-full-name');
      if (nameInput) nameInput.focus();
      return null;
    }
    const cleanPhone = sanitize10DigitPhone(customerPhone);
    if (!customerPhone.trim() || cleanPhone.length !== 10) {
      setErrorMessage('Please enter a valid 10-digit mobile number without +91 (e.g. 9876543210).');
      const phoneInput = document.getElementById('traveler-phone');
      if (phoneInput) phoneInput.focus();
      return null;
    }
    if (!pickupAddress.trim()) {
      setErrorMessage('Please enter your complete doorstep pickup address.');
      const addrInput = document.getElementById('pickup-full-address');
      if (addrInput) addrInput.focus();
      return null;
    }
    if (!activeFare || activeFare.billedDistanceKm <= 0 || activeFare.totalFare <= 0) {
      setErrorMessage('Route distance and fare validation failed. Please re-select your pickup and drop cities.');
      return null;
    }
    return cleanPhone;
  };

  const getOrReserveSessionBookingId = async (): Promise<string> => {
    if (hasReservedSessionIdRef.current && sessionBookingId) {
      return sessionBookingId;
    }
    const reservedId = await generateNextSequentialBookingId();
    hasReservedSessionIdRef.current = true;
    setSessionBookingId(reservedId);
    return reservedId;
  };

  const handleReverifyLastCashfreeOrder = async () => {
    if (isCheckingStatus || isProcessing || !lastCashfreeOrderId) return;
    setIsCheckingStatus(true);
    setErrorMessage('');
    try {
      const verifyRes = await verifyCashfreeOrder(lastCashfreeOrderId);
      if (verifyRes.paid && verifyRes.order_status === 'PAID') {
        const bookingId = await getOrReserveSessionBookingId();
        const draft = buildCurrentBookingDraft(
          bookingId,
          verifyRes.payment_method || 'UPI / QR'
        );
        await finalizeVerifiedBookingSuccess(
          verifyRes.cf_payment_id || verifyRes.order_id || lastCashfreeOrderId,
          draft,
          verifyRes.order_id || lastCashfreeOrderId,
          false
        );
        return;
      }
      setErrorMessage('Payment incomplete, please try again.');
    } catch {
      setErrorMessage('Payment incomplete, please try again.');
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handlePayAndConfirm = async (redirectTarget: '_modal' | '_self' = '_modal') => {
    if (isProcessing || isCheckingStatus) return;

    const cleanPhone = validatePassengerForm();
    if (!cleanPhone) return;

    setErrorMessage('');
    setIsProcessing(true);
    setProcessingStatus('Initializing secure Cashfree payment session...');

    try {
      const bookingId = await getOrReserveSessionBookingId();

      // Save/update registered customer directory
      try {
        const raw = localStorage.getItem('safar_registered_customers');
        const list: CustomerUser[] = raw ? JSON.parse(raw) : [];
        if (!list.some((c) => c.phone === cleanPhone)) {
          list.push({
            id: `USR-${cleanPhone}`,
            name: customerName.trim(),
            phone: cleanPhone,
            email: customerEmail.trim() || undefined,
            gstNumber: needGst ? gstNumber.trim().toUpperCase() : undefined,
            companyName: needGst ? gstCompanyName.trim() : undefined,
            createdAt: new Date().toISOString()
          });
          localStorage.setItem('safar_registered_customers', JSON.stringify(list));
        }
      } catch {}

      // Prevent duplicate payment if customer already paid on the previous Cashfree order in this session
      if (lastCashfreeOrderId) {
        setProcessingStatus('Checking previous payment status...');
        const existingCheck = await verifyCashfreeOrder(lastCashfreeOrderId);
        if (existingCheck.paid && existingCheck.order_status === 'PAID') {
          const confirmedDraft = buildCurrentBookingDraft(
            bookingId,
            existingCheck.payment_method || 'UPI / QR'
          );
          await finalizeVerifiedBookingSuccess(
            existingCheck.cf_payment_id || existingCheck.order_id || lastCashfreeOrderId,
            confirmedDraft,
            existingCheck.order_id || lastCashfreeOrderId,
            false
          );
          return;
        }
      }

      const preCheckoutDraft = buildCurrentBookingDraft(bookingId, 'UPI / QR');

      const checkoutOutcome = await launchCashfreeModalCheckout({
        bookingId,
        orderAmount: payableNowAmount,
        customerName: customerName.trim(),
        customerPhone: cleanPhone,
        customerEmail: customerEmail.trim() || undefined,
        orderNote: `SafarIndiaCabs ${bookingId} (${pickupCity} to ${dropCity})`,
        bookingDraft: preCheckoutDraft,
        redirectTarget,
        onStatusChange: (statusText) => setProcessingStatus(statusText),
        onOrderCreated: (createdOrderId) => setLastCashfreeOrderId(createdOrderId)
      });

      // Full-page redirect initiated — keep spinner visible until navigation completes
      if (checkoutOutcome.redirecting) {
        setProcessingStatus('Redirecting to Cashfree secure payment page...');
        return;
      }

      if (checkoutOutcome.paid && checkoutOutcome.orderStatus === 'PAID') {
        setProcessingStatus('Payment verified! Confirming your cab & sending WhatsApp receipt...');
        const confirmedDraft = buildCurrentBookingDraft(
          bookingId,
          checkoutOutcome.paymentMethod || 'UPI / QR'
        );
        await finalizeVerifiedBookingSuccess(
          checkoutOutcome.cfPaymentId || checkoutOutcome.orderId || `CF_${Date.now()}`,
          confirmedDraft,
          checkoutOutcome.orderId,
          false
        );
        return;
      }

      setIsProcessing(false);
      setErrorMessage(
        checkoutOutcome.errorMessage || 'Payment incomplete, please try again.'
      );
    } catch (err: any) {
      setIsProcessing(false);
      setErrorMessage(err?.message || 'Payment incomplete, please try again.');
    }
  };

  return (
    <div
      className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[10050] flex items-start sm:items-center justify-center p-2.5 sm:p-5 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isProcessing) {
          onClose();
        }
      }}
    >
      <div className="booking-modal-container bg-white border border-slate-200 rounded-3xl w-full max-w-2xl my-2 sm:my-auto p-4 sm:p-6 pb-[130px] shadow-2xl relative space-y-5 animate-in fade-in zoom-in-95">
        
        {/* Sticky Top Header with Prominent Close (✕) Button */}
        <div className="sticky top-0 z-30 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-3.5 bg-white/95 backdrop-blur-md border-b border-slate-200 rounded-t-3xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold shrink-0 shadow-xs">
              <Car className="w-5 h-5 text-slate-950" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-lg font-extrabold text-slate-950 truncate">
                  Confirm Cab Booking &amp; Payment
                </h3>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 font-mono font-black text-[11px]">
                  ID: {sessionBookingId}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
                {cab.name} · {tripType === 'local' ? 'Local Rental' : `${pickupCity} → ${dropCity}`}
              </p>
            </div>
          </div>

          {/* 1. Clear, Clickable Close (✕) Button on Top-Right */}
          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            aria-label="Close checkout modal"
            title="Close & Return to Search"
            className="w-10 h-10 rounded-full bg-slate-100 hover:bg-rose-100 disabled:opacity-50 text-slate-800 hover:text-rose-600 border border-slate-300 flex items-center justify-center shadow-xs transition active:scale-95 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5 stroke-[2.5]" />
          </button>
        </div>

        {/* Clean Informational Banner at Top */}
        {errorMessage ? (
          <div className="p-3.5 bg-rose-50 border border-rose-300 rounded-2xl text-rose-900 text-xs flex items-start gap-2.5 font-semibold shadow-2xs">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        ) : (
          <div className="p-3.5 bg-[#EFF6FF] border border-blue-200/90 rounded-2xl text-[#1E40AF] text-xs sm:text-[13px] flex items-center gap-2.5 font-semibold shadow-2xs">
            <span className="text-base shrink-0" aria-hidden="true">🚖</span>
            <span>Please complete your advance payment below to confirm your cab booking instantly.</span>
          </div>
        )}

        {/* Itinerary & SafarIndiaCabs Fare Snapshot */}
        <div className="bg-slate-50 p-3.5 sm:p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <span className="text-[10px] text-slate-500 uppercase font-bold block">Pickup Date &amp; Time</span>
              <span className="text-slate-900 font-bold">{pickupDate} · {pickupTime}</span>
            </div>
            {tripType === 'roundtrip' || tripType === 'multiday' ? (
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-amber-800 uppercase font-bold block">
                    Return Date ({activeFare.days === 1 ? 'Same Day · 1 Day' : `${activeFare.days} Days`})
                  </span>
                </div>
                <input
                  type="date"
                  min={pickupDate}
                  value={returnDateState}
                  onChange={(e) => setReturnDateState(e.target.value)}
                  className="bg-white border border-amber-300 rounded-lg px-2 py-0.5 text-slate-900 font-bold text-xs mt-0.5 w-full"
                />
                <div className="flex flex-wrap items-center gap-1 mt-1">
                  {[
                    { label: 'Same Day (1D)', addDays: 0 },
                    { label: '2 Days', addDays: 1 },
                    { label: '3 Days', addDays: 2 }
                  ].map((opt) => {
                    const baseP = pickupDate ? new Date(pickupDate) : new Date();
                    if (!isNaN(baseP.getTime())) {
                      baseP.setDate(baseP.getDate() + opt.addDays);
                    }
                    const targetDateStr = !isNaN(baseP.getTime())
                      ? baseP.toISOString().split('T')[0]
                      : pickupDate;
                    const isSelected = returnDateState === targetDateStr;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setReturnDateState(targetDateStr)}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold border transition cursor-pointer ${
                          isSelected
                            ? 'bg-amber-400 text-slate-950 border-amber-500'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-amber-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div>
                <span className="text-[10px] text-slate-500 uppercase font-bold block">Route Type</span>
                <span className="text-slate-900 font-bold">
                  {activeFare.isHillAreaRoute ? '⛰️ Hill Area Route' : 'Highway Route'}
                </span>
              </div>
            )}
            <div>
              <span className="text-[10px] text-slate-500 uppercase font-bold block">Total Distance</span>
              <span className="text-slate-900 font-bold font-mono">
                {actualTripDistanceKm} KM · Extra: ₹{activeFare.extraKmRate}/km{activeFare.isHillAreaRoute ? ' (Hill)' : ''}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 uppercase font-bold block">Total Fare</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeFare.promoDiscount > 0 && (
                  <span className="text-xs text-slate-400 line-through font-mono">
                    {formatINR(activeFare.totalFareBeforePromo)}
                  </span>
                )}
                <span className="text-emerald-700 font-black text-sm">{formatINR(activeFare.totalFare)}</span>
              </div>
            </div>
          </div>

          {/* Transparent Itemized Fare Breakdown */}
          <div className="bg-white rounded-xl border border-slate-200/90 p-3 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between font-extrabold text-slate-900 border-b border-slate-100 pb-1">
              <span>Transparent Itemized Fare Breakdown ({actualTripDistanceKm} KM)</span>
              <span className="text-emerald-700 font-bold">
                100% Honest Pricing
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-1">
              <div className="flex justify-between text-slate-600">
                <span>
                  Base Cab Fare (
                  {activeFare.billedDistanceKm > actualTripDistanceKm
                    ? `Min. ${activeFare.billedDistanceKm} KM package`
                    : `${actualTripDistanceKm} KM`}
                  ):
                </span>
                <span className="font-mono font-bold text-slate-900">
                  {formatINR(Math.max(0, activeFare.baseFare - (activeFare.hillStationCharge || 0)))}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Driver Allowance (Daily Bata):</span>
                <span className="font-mono font-bold text-emerald-700">
                  {formatINR(activeFare.driverAllowance)} (Included)
                </span>
              </div>
              {activeFare.hillStationCharge > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>{activeFare.isDifficultMountainRoute ? 'Mountain Drive Charge:' : 'Hill Station Climb Charge:'}</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatINR(activeFare.hillStationCharge)} (Included)
                  </span>
                </div>
              )}
              {(activeFare.extraStopsCharge || 0) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Multi-City Stops ({activeFare.validStopsCount || 1}):</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatINR(activeFare.extraStopsCharge || 0)} (Included)
                  </span>
                </div>
              )}
              {(activeFare.waitingCharge || 0) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Waiting Beyond 45m Grace ({activeFare.billableWaitMinutes}m):</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatINR(activeFare.waitingCharge || 0)}
                  </span>
                </div>
              )}
              {(activeFare.positioningCharge || 0) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Fleet Positioning ({activeFare.positioningDistanceKm} KM):</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatINR(activeFare.positioningCharge || 0)}
                  </span>
                </div>
              )}
              {tripType === 'local' ? (
                <div className="flex justify-between text-slate-600">
                  <span>Estimated Toll Charges (FASTag):</span>
                  <span className="font-mono font-bold text-slate-700">
                    ₹0 · Payable as per actuals
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between items-center gap-2 text-slate-600">
                    <span>Estimated Toll Charges (FASTag):</span>
                    <span
                      className={`font-mono font-bold inline-flex items-center gap-1 ${
                        includeTollsState ? 'text-emerald-700' : 'text-amber-800'
                      }`}
                    >
                      {isCalculatingToll ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin text-sky-600" />
                          <span className="text-sky-700">Calculating...</span>
                        </>
                      ) : includeTollsState ? (
                        `${formatINR(resolvedModalTollInr)} (Included)`
                      ) : (
                        `${formatINR(resolvedModalTollInr)} · Paid at Toll Plaza`
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Parking Charges:</span>
                    <span className="font-mono font-bold text-amber-800">
                      Extra (As per actuals)
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>
                      State Tax{(activeFare.stateTaxDays || 1) > 1 ? ` (${activeFare.stateTaxDays} Days)` : ''}
                      {(activeFare.delhiMcdToll || 0) > 0 ? ' + Delhi MCD' : ''}:
                    </span>
                    <span className={`font-mono font-bold ${activeFare.statePermitTax > 0 ? 'text-emerald-700' : 'text-slate-700'}`}>
                      {activeFare.statePermitTax > 0
                        ? `${formatINR(activeFare.statePermitTax)} (Included)`
                        : '₹0'}
                    </span>
                  </div>
                  {(activeFare.himachalEntryFee || 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Himachal Entry Parchi (Border Fee):</span>
                      <span className="font-mono font-bold text-emerald-700">
                        {formatINR(activeFare.himachalEntryFee || 100)} (Included)
                      </span>
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-between text-slate-600">
                <span>GST (5% SAC 996412):</span>
                <span className="font-mono font-bold text-slate-900">{formatINR(activeFare.gstAmount)}</span>
              </div>
              {activeFare.addonsTotal > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Selected Add-Ons:</span>
                  <span className="font-mono font-bold text-slate-900">{formatINR(activeFare.addonsTotal)}</span>
                </div>
              )}
            </div>
            <div className="pt-1 border-t border-slate-100 text-[10px] font-semibold text-emerald-700">
              {activeFare.cancellationPolicy || 'Free cancellation up to 6 hours before pickup'}
            </div>
          </div>

          {/* Promo Code Input Field & 'Apply' Button on Booking Summary */}
          <div className="pt-2.5 border-t border-slate-200/80 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <label
                htmlFor="booking-promo-code-input"
                className="font-bold text-slate-800 flex items-center gap-1.5 text-[11px] sm:text-xs"
              >
                <Tag className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>Have a Promo Code?</span>
              </label>

              <div className="flex items-center gap-2">
                <input
                  id="booking-promo-code-input"
                  name="promoCode"
                  type="text"
                  value={promoCodeInput}
                  onChange={(e) => {
                    setPromoCodeInput(e.target.value);
                    if (promoStatus?.type === 'error') setPromoStatus(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyPromo();
                    }
                  }}
                  placeholder="Enter promo code"
                  aria-label="Promo code"
                  className="flex-1 sm:w-48 bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-slate-900 uppercase placeholder:normal-case placeholder:font-sans placeholder:font-medium focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => handleApplyPromo()}
                  className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-amber-400 text-white hover:text-slate-950 font-black text-xs transition cursor-pointer shrink-0"
                >
                  Apply
                </button>
              </div>
            </div>

            {promoStatus && (
              <div
                role="status"
                className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                  promoStatus.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {promoStatus.type === 'success' ? (
                    <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{promoStatus.message}</span>
                </span>
                {promoStatus.type === 'success' && activeFare.promoDiscount > 0 && (
                  <span className="font-mono font-black text-emerald-700 bg-white px-2 py-0.5 rounded border border-emerald-200">
                    -₹{activeFare.promoDiscount}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Customer Option: Include Highway Toll Tax OR Pay Toll & Parking Extra as per Actuals */}
          {tripType !== 'local' && (
            <div className="pt-2.5 border-t border-slate-200/80">
              <button
                type="button"
                role="switch"
                aria-checked={includeTollsState}
                onClick={() => handleToggleIncludeTolls(!includeTollsState)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-[11px] border flex items-center justify-between gap-3 transition cursor-pointer text-left ${
                  includeTollsState
                    ? 'bg-emerald-50 text-emerald-950 border-emerald-200'
                    : 'bg-sky-50/80 text-slate-900 border-sky-200 hover:border-sky-300'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors shrink-0 ${
                      includeTollsState ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-extrabold">
                      {includeTollsState
                        ? 'Toll Charges Included in Total Fare'
                        : 'Paid Separately by Customer at Toll Plaza'}
                    </div>
                    <div className="text-[10px] font-semibold text-slate-600">
                      {isCalculatingToll
                        ? 'Calculating live FASTag & Cash tolls...'
                        : includeTollsState
                        ? `Estimated FASTag toll added (${vehicleTollInfo.vehicleType === '2AxlesLCV' ? 'Tempo/LCV' : 'Car'} rate) · Parking extra`
                        : 'Switch ON to include FASTag toll in total fare · Parking extra as per actuals'}
                    </div>
                  </div>
                </div>
                <span
                  className={`font-mono font-black px-2 py-1 rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                    includeTollsState
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-white text-sky-900 border border-sky-200'
                  }`}
                >
                  {isCalculatingToll ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>...</span>
                    </>
                  ) : resolvedModalTollInr > 0 ? (
                    `${includeTollsState ? '' : '+'}${formatINR(resolvedModalTollInr)}`
                  ) : (
                    '₹0'
                  )}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Form Fields: Traveler & Address */}
        <div className="space-y-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            1. Passenger &amp; Contact Details
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="traveler-full-name" className="block text-xs font-semibold text-slate-700 mb-1">
                Full Name *
              </label>
              <input
                id="traveler-full-name"
                name="customerName"
                type="text"
                required
                aria-label="Traveler Full Name"
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="e.g. Rahul Sharma"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-900 text-xs font-medium focus:outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor="traveler-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                Mobile Number *
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-xs text-slate-500 font-bold">
                  +91
                </span>
                <input
                  id="traveler-phone"
                  name="customerPhone"
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={10}
                  aria-label="Traveler 10-digit mobile number"
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value.replace(/\D/g, ''));
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="9876543210"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-11 pr-3 py-2.5 text-slate-900 text-xs font-mono font-bold focus:outline-none focus:border-amber-500 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="traveler-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Email (for Invoice)
              </label>
              <input
                id="traveler-email"
                name="customerEmail"
                type="email"
                aria-label="Traveler Email for Invoice"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                placeholder="name@gmail.com"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-900 text-xs font-medium focus:outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>
          </div>

          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 pt-2">
            2. Doorstep Pickup &amp; Drop Address
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pickup-full-address" className="block text-xs font-semibold text-slate-700 mb-1">
                Complete Pickup Address *
              </label>
              <input
                id="pickup-full-address"
                name="pickupAddress"
                type="text"
                required
                aria-label="Complete Doorstep Pickup Address"
                value={pickupAddress}
                onChange={(e) => {
                  setPickupAddress(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="House/Office No., Street, Sector, Society Name"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-900 text-xs font-medium focus:outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor="pickup-landmark" className="block text-xs font-semibold text-slate-700 mb-1">
                Landmark (Optional)
              </label>
              <input
                id="pickup-landmark"
                name="landmark"
                type="text"
                aria-label="Nearby Landmark"
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                placeholder="Near Metro Gate, Behind City Hospital"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-900 text-xs font-medium focus:outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>
          </div>

          {/* Optional Drop Address */}
          {tripType !== 'local' && (
            <div>
              <label htmlFor="drop-full-address" className="block text-xs font-semibold text-slate-700 mb-1">
                Drop Address / Hotel / Area (Optional)
              </label>
              <input
                id="drop-full-address"
                name="dropAddress"
                type="text"
                aria-label="Destination Drop Address or Hotel"
                value={dropAddress}
                onChange={(e) => setDropAddress(e.target.value)}
                placeholder={`Destination area in ${dropCity} (e.g. Hotel Radisson / Airport / Cantt)`}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-900 text-xs font-medium focus:outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>
          )}

          {/* GST Input Option */}
          <div className="pt-1">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700">
              <input
                type="checkbox"
                checked={needGst}
                onChange={(e) => setNeedGst(e.target.checked)}
                className="rounded border-slate-300 text-amber-500 focus:ring-amber-400"
              />
              <span className="font-semibold text-slate-900">Add GST Details for Business Tax Credit</span>
            </label>

            {needGst && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Company Name</label>
                  <input
                    type="text"
                    value={gstCompanyName}
                    onChange={(e) => setGstCompanyName(e.target.value)}
                    placeholder="e.g. Acme Tech Solutions Pvt Ltd"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">GSTIN (15 Digits)</label>
                  <input
                    type="text"
                    maxLength={15}
                    value={gstNumber}
                    onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
                    placeholder="07AAAAA0000A1Z5"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 text-xs font-mono font-bold"
                  />
                </div>
              </div>
            )}
          </div>
          {/* SafarIndiaCabs Optional Add-Ons */}
          <div className="pt-2 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              SafarIndiaCabs Fare Mode &amp; Optional Trip Add-Ons
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {tripType !== 'local' && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeTollsState}
                  onClick={() => handleToggleIncludeTolls(!includeTollsState)}
                  className={`flex items-center justify-between p-3 rounded-xl border transition cursor-pointer text-left sm:col-span-2 ${
                    includeTollsState
                      ? 'border-emerald-200 bg-emerald-50/85 text-emerald-950'
                      : 'border-sky-200 bg-sky-50/70 text-slate-900 hover:border-sky-300'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors shrink-0 ${
                        includeTollsState ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                    </span>
                    <span className="font-extrabold">
                      {includeTollsState
                        ? 'Highway Toll Included in Fare'
                        : 'Include Highway Toll in Fare'}
                    </span>
                  </span>
                  <span
                    className={`font-extrabold text-[11px] whitespace-nowrap ${
                      includeTollsState ? 'text-emerald-700' : 'text-sky-700'
                    }`}
                  >
                    {includeTollsState ? 'Included' : 'OFF · Paid at Plaza'}
                  </span>
                </button>
              )}

              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer hover:border-amber-400 transition">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={addonCarrier}
                    onChange={(e) => setAddonCarrier(e.target.checked)}
                    className="rounded border-slate-300 text-amber-500 focus:ring-amber-400"
                  />
                  <span className="font-semibold text-slate-800">Roof Luggage Carrier</span>
                </span>
                <span className="font-mono font-bold text-slate-700">+₹300</span>
              </label>

              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer hover:border-amber-400 transition">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={addonAssuredModel}
                    onChange={(e) => setAddonAssuredModel(e.target.checked)}
                    className="rounded border-slate-300 text-amber-500 focus:ring-amber-400"
                  />
                  <span className="font-semibold text-slate-800">Assured Diesel / New Model</span>
                </span>
                <span className="font-mono font-bold text-slate-700">+₹400</span>
              </label>

              <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer hover:border-amber-400 transition">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={addonPet}
                    onChange={(e) => setAddonPet(e.target.checked)}
                    className="rounded border-slate-300 text-amber-500 focus:ring-amber-400"
                  />
                  <span className="font-semibold text-slate-800">Traveling with Pet</span>
                </span>
                <span className="font-mono font-bold text-slate-700">
                  +{cab.id === 'suv' || cab.id === 'innova' || cab.id === 'tempo' ? '₹1,000' : '₹800'}
                </span>
              </label>
            </div>
          </div>
        </div>

        {/* Payment Options: 20% Advance or 100% Full Fare via Cashfree v3 Checkout */}
        <div className="space-y-3.5 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              3. Pay via Cashfree (Instant UPI QR, Apps &amp; Cards)
            </h4>
            <span className="text-[11px] text-emerald-800 font-bold bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full flex items-center gap-1 shrink-0">
              <QrCode className="w-3 h-3 text-emerald-600" />
              <span>Auto-Verified QR</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 20% Advance */}
            <div
              onClick={() => !isProcessing && setPaymentMode('advance_20')}
              className={`p-3.5 rounded-2xl border cursor-pointer transition ${
                paymentMode === 'advance_20'
                  ? 'border-amber-400 bg-amber-50/70 shadow-xs ring-2 ring-amber-400/40'
                  : 'border-slate-200 bg-slate-50 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-slate-900">Pay 20% Advance Now</span>
                <span className="text-sm font-black text-amber-700">{formatINR(activeFare.advanceFare)}</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Balance {formatINR(activeFare.balanceDue)} payable to chauffeur at trip completion.
              </p>
            </div>

            {/* 100% Full Payment */}
            <div
              onClick={() => !isProcessing && setPaymentMode('full')}
              className={`p-3.5 rounded-2xl border cursor-pointer transition ${
                paymentMode === 'full'
                  ? 'border-amber-400 bg-amber-50/70 shadow-xs ring-2 ring-amber-400/40'
                  : 'border-slate-200 bg-slate-50 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-slate-900">Pay 100% Full Fare</span>
                <span className="text-sm font-black text-slate-950">{formatINR(activeFare.totalFare)}</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Completely cashless journey. Zero balance payable at drop.
              </p>
            </div>
          </div>

          {/* Cashfree Native Checkout Summary Card */}
          <div className="bg-slate-50 p-3.5 sm:p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Cashfree Official Checkout Popup</span>
              </span>
              <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                <CheckCircle className="w-3 h-3 text-emerald-600" />
                <span>Instant Confirmation · No UTR Needed</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="bg-white rounded-xl border border-slate-200/90 px-3 py-2 flex items-center gap-2">
                <QrCode className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <div className="font-extrabold text-slate-900 leading-tight">Dynamic UPI QR</div>
                  <div className="text-[10px] text-slate-500">5-min timer · Instant scan</div>
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/90 px-3 py-2 flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-emerald-600 shrink-0" />
                <div>
                  <div className="font-extrabold text-slate-900 leading-tight">All UPI Apps</div>
                  <div className="text-[10px] text-slate-500">GPay · PhonePe · Paytm</div>
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/90 px-3 py-2 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-slate-700 shrink-0" />
                <div>
                  <div className="font-extrabold text-slate-900 leading-tight">Cards &amp; Banking</div>
                  <div className="text-[10px] text-slate-500">Visa · RuPay · NetBanking</div>
                </div>
              </div>
            </div>

            {/* Compact Payable Summary Strip */}
            <div className="flex items-center justify-between bg-white px-3.5 py-2.5 rounded-xl border border-slate-200/90 text-xs">
              <div className="text-slate-600 font-medium">
                Payable Now ({paymentMode === 'advance_20' ? '20% Advance' : '100% Full Fare'}):
              </div>
              <div className="font-black text-slate-950 text-sm font-mono tabular-nums">
                {formatINR(payableNowAmount)}
              </div>
            </div>
          </div>

          {/* Visible Status / Error Alert Directly Above the Pay Button */}
          <div ref={bottomAlertRef} className="space-y-2.5">
            {isProcessing && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-slate-900 text-xs flex items-center justify-between gap-2.5 font-bold shadow-2xs">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600 shrink-0" />
                  <span>{processingStatus}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsProcessing(false);
                    setErrorMessage('Payment incomplete, please try again.');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-300 text-[11px] font-extrabold transition shrink-0 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            {!isProcessing && errorMessage && (
              <div
                role="alert"
                className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-2xl text-rose-900 text-xs space-y-2.5 font-bold shadow-xs"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-extrabold text-rose-800">Payment Not Completed</div>
                    <div className="leading-relaxed">{errorMessage}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => handlePayAndConfirm('_modal')}
                    className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-extrabold text-[11px] transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry Payment ({formatINR(payableNowAmount)})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePayAndConfirm('_self')}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-[11px] transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <CreditCard className="w-3 h-3 text-amber-400" />
                    <span>Open Cashfree Full Page</span>
                  </button>
                  {lastCashfreeOrderId && (
                    <button
                      type="button"
                      disabled={isCheckingStatus}
                      onClick={handleReverifyLastCashfreeOrder}
                      className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-rose-300 font-bold text-[11px] transition flex items-center gap-1.5 cursor-pointer"
                    >
                      {isCheckingStatus ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Clock className="w-3 h-3 text-emerald-600" />
                      )}
                      <span>Already Paid? Re-verify</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Primary Action Button: Pay & Confirm Booking via Cashfree v3 Modal */}
          <div className="pt-1 space-y-2">
            <button
              type="button"
              disabled={isProcessing || isCheckingStatus}
              onClick={() => handlePayAndConfirm('_modal')}
              className="w-full min-h-[52px] py-4 px-6 rounded-2xl bg-amber-400 hover:bg-amber-500 disabled:opacity-60 text-slate-950 font-black text-sm sm:text-base transition shadow-md hover:shadow-lg flex items-center justify-center gap-2 active:scale-98 cursor-pointer"
            >
              {isProcessing || isCheckingStatus ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-slate-950" />
                  <span>
                    {isCheckingStatus
                      ? 'Verifying payment status...'
                      : processingStatus}
                  </span>
                </>
              ) : (
                <>
                  <QrCode className="w-5 h-5 text-slate-950" />
                  <span>Pay {formatINR(payableNowAmount)} &amp; Confirm Booking</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isProcessing || isCheckingStatus}
              onClick={() => handlePayAndConfirm('_self')}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200/80 disabled:opacity-50 text-slate-700 font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 text-slate-600" />
              <span>Popup not opening? Pay on Cashfree Full Payment Page →</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 pt-1">
            <span className="flex items-center gap-1 font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>100% Secure Cashfree UPI, QR &amp; Card Gateway</span>
            </span>
            <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
              Auto-Verified · Instant WhatsApp &amp; SMS
            </span>
          </div>

        </div>

      </div>
    </div>
  );
};
