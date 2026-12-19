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
  Clock,
  Lock,
  Check,
  ExternalLink
} from 'lucide-react';
import { CabVehicle, CustomerUser, TripType, BookingRecord } from '../types';
import {
  computeTripFare,
  formatINR,
  FareCalculationResult,
  PROMO_CODE,
  PROMO_DISCOUNT_AMOUNT,
  PROMO_SUCCESS_MESSAGE,
  isDrVijayKumarMatch,
  isValidFirst600Promo,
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
  CashfreeCheckoutStep,
  launchCashfreeModalCheckout,
  loadCashfreeSdk,
  verifyCashfreeOrder
} from '../utils/cashfreeService';
import {
  generateNextSequentialBookingId,
  insertPendingBookingInSupabase,
  markBookingPaidInSupabase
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

  // All-inclusive Highway Toll Tax powered by SafarIndiaCabs 1,674-Plaza Database (No extra/include toggle)
  const vehicleTollInfo = getVehicleTollFromEstimate(tollGuruEstimate, cab.id);
  const modalTollSource =
    tripType === 'local'
      ? 'local_default'
      : tollGuruEstimate?.source || fareDetails.tollSource || undefined;
  const routeEstimatedTollInr =
    tripType === 'local'
      ? 0
      : vehicleTollInfo.tagCost;
  const routeEstimatedCashTollInr =
    tripType === 'local'
      ? 0
      : vehicleTollInfo.cashCost;
  const includeTollsState = tripType !== 'local';
  const [extraKmState] = useState<number>(fareDetails.extraKm || 0);
  const [returnDateState, setReturnDateState] = useState<string>(returnDate || pickupDate);
  const [returnTimeState, setReturnTimeState] = useState<string>(returnTime || '06:00 PM');
  const [addonCarrier, setAddonCarrier] = useState(false);
  const [addonAssuredModel, setAddonAssuredModel] = useState(false);
  const [addonPet, setAddonPet] = useState(false);

  // Promo Code (FIRST600 = ₹600 Flat Discount)
  const initialPromoApplied = Boolean(
    externalIsPromoApplied ||
      fareDetails.promoDiscount > 0 ||
      isValidFirst600Promo(externalPromoCode, `${currentUser?.name || ''} ${welcomeMessage || ''}`)
  );
  const [promoCodeInput, setPromoCodeInput] = useState<string>(
    externalPromoCode && isValidFirst600Promo(externalPromoCode)
      ? PROMO_CODE
      : initialPromoApplied
      ? PROMO_CODE
      : ''
  );
  const [promoApplied, setPromoApplied] = useState<boolean>(initialPromoApplied);
  const [promoStatus, setPromoStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(
    initialPromoApplied ? { type: 'success', message: PROMO_SUCCESS_MESSAGE } : null
  );

  // Stable Booking ID per BookingModal session reserved directly from live Supabase sequence
  const [sessionBookingId, setSessionBookingId] = useState<string>('');
  const hasReservedSessionIdRef = useRef<boolean>(false);
  const reservingSessionIdPromiseRef = useRef<Promise<string> | null>(null);
  const insertedBookingIdRef = useRef<string | null>(null);

  // Payment choice: 20% advance or 100% full via Cashfree v3 Checkout
  const [paymentMode, setPaymentMode] = useState<'advance_20' | 'full'>('advance_20');
  const [isProcessing, setIsProcessing] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState<CashfreeCheckoutStep | null>(null);
  const [processingStatus, setProcessingStatus] = useState('Creating encrypted Cashfree payment order...');
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [lastCashfreeOrderId, setLastCashfreeOrderId] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState('');

  const bottomAlertRef = useRef<HTMLDivElement | null>(null);

  // Sync fields and immediately reserve the next live sequential SIC26XX Booking ID when modal opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    if (currentUser?.name) setCustomerName(currentUser.name);
    if (currentUser?.phone) setCustomerPhone(currentUser.phone);
    if (currentUser?.email) setCustomerEmail(currentUser.email);
    setPickupAddress(pickupCity || '');
    setDropAddress(dropCity || '');
    setReturnDateState(returnDate || pickupDate);
    setReturnTimeState(returnTime || '06:00 PM');
    setErrorMessage('');
    setIsProcessing(false);
    setCheckoutStep(null);
    setIsCheckingStatus(false);
    setLastCashfreeOrderId('');
    hasReservedSessionIdRef.current = false;
    insertedBookingIdRef.current = null;
    setSessionBookingId('');

    const reservePromise = generateNextSequentialBookingId();
    reservingSessionIdPromiseRef.current = reservePromise;
    reservePromise
      .then((nextId) => {
        if (cancelled) return;
        hasReservedSessionIdRef.current = true;
        setSessionBookingId(nextId);
      })
      .catch(() => {
        // Handled on Pay click if network was briefly unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, currentUser, pickupCity, dropCity, tripType, externalIncludeTolls, fareDetails.highwayToll, returnDate, pickupDate, returnTime]);

  // Automatically sync if external promo FIRST600 or Dr. Vijay Kumar is active
  useEffect(() => {
    const combinedWelcomeOrName = `${customerName || ''} ${currentUser?.name || ''} ${welcomeMessage || ''}`.trim();
    if (isDrVijayKumarMatch(combinedWelcomeOrName)) {
      setPromoApplied(true);
      setExternalIsPromoApplied?.(true);
      if (!promoCodeInput.trim()) {
        setPromoCodeInput(PROMO_CODE);
        setExternalPromoCode?.(PROMO_CODE);
      }
      setPromoStatus({ type: 'success', message: PROMO_SUCCESS_MESSAGE });
    } else if (externalIsPromoApplied || fareDetails.promoDiscount > 0) {
      setPromoApplied(true);
      if (!promoCodeInput.trim()) {
        setPromoCodeInput(PROMO_CODE);
      }
      setPromoStatus({ type: 'success', message: PROMO_SUCCESS_MESSAGE });
    }
  }, [customerName, currentUser?.name, welcomeMessage, externalIsPromoApplied, fareDetails.promoDiscount]);

  const handleApplyPromo = (codeOverride?: string) => {
    const rawCode = (codeOverride !== undefined ? codeOverride : promoCodeInput).trim();
    const combinedWelcomeOrName = `${customerName || ''} ${currentUser?.name || ''} ${welcomeMessage || ''}`.trim();

    if (isValidFirst600Promo(rawCode, combinedWelcomeOrName)) {
      setPromoCodeInput(PROMO_CODE);
      setExternalPromoCode?.(PROMO_CODE);
      setPromoApplied(true);
      setExternalIsPromoApplied?.(true);
      setPromoStatus({ type: 'success', message: PROMO_SUCCESS_MESSAGE });
    } else {
      setPromoApplied(false);
      setExternalIsPromoApplied?.(false);
      setPromoStatus({
        type: 'error',
        message: `Invalid promo code. Please enter ${PROMO_CODE} for ₹${PROMO_DISCOUNT_AMOUNT} off.`
      });
    }
  };

  const handleRemovePromo = () => {
    setPromoCodeInput('');
    setExternalPromoCode?.('');
    setPromoApplied(false);
    setExternalIsPromoApplied?.(false);
    setPromoStatus(null);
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
    tollEstimate: tollGuruEstimate,
    routeProvider,
    addonCarrier,
    addonPet,
    addonAssuredModel,
    promoCode: promoApplied ? PROMO_CODE : '',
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
        tollVerificationStatus: activeFare.tollVerificationStatus,
        tollPlazaBreakdown: activeFare.tollPlazaBreakdown,
        unverifiedTollPlazaCount: activeFare.unverifiedTollPlazaCount,
        tollUnverifiedReason: activeFare.tollUnverifiedReason || null,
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
            activeFare.promoDiscount > 0 ? `Promo Applied: ${PROMO_CODE} (-₹${activeFare.promoDiscount})` : '',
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
      serverNotificationsDispatched?: boolean,
      paymentMeta?: {
        bankReference?: string;
        paymentMethodDetail?: string;
        paymentVerifiedAt?: string;
        supabaseUpdated?: boolean;
        supabaseError?: string | null;
      }
    ) => {
      setCheckoutStep('confirming');
      const finalConfirmedBooking: BookingRecord = {
        ...bookingDraft,
        status: 'confirmed',
        supabaseStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
        cashfreeOrderId: cashfreeOrderId || bookingDraft.cashfreeOrderId,
        bankReference: paymentMeta?.bankReference || bookingDraft.bankReference,
        paymentMethodDetail:
          paymentMeta?.paymentMethodDetail || bookingDraft.paymentMethodDetail,
        paymentVerifiedAt:
          paymentMeta?.paymentVerifiedAt || new Date().toISOString(),
        transactionId: paymentId
      };

      // RULE 4: Ensure the exact booking row in Supabase has payment_status = 'PAID', booking_status = 'CONFIRMED', and accurate advance/balance
      if (!paymentMeta?.supabaseUpdated) {
        try {
          await markBookingPaidInSupabase(finalConfirmedBooking.id, {
            totalFare: finalConfirmedBooking.totalFare,
            advancePaid: finalConfirmedBooking.advancePaid,
            balanceDue: finalConfirmedBooking.balanceDue,
            cashfreeOrderId: finalConfirmedBooking.cashfreeOrderId,
            cfPaymentId: finalConfirmedBooking.transactionId
          });
        } catch (dbErr: any) {
          const exactDbError =
            dbErr?.message ||
            paymentMeta?.supabaseError ||
            'Failed to update booking payment status in Supabase.';
          setIsProcessing(false);
          setCheckoutStep(null);
          setIsCheckingStatus(false);
          setErrorMessage(
            `Payment verified (${paymentId}), but updating Supabase failed: ${exactDbError}`
          );
          return;
        }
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
      setCheckoutStep(null);
      setIsCheckingStatus(false);
      setLastCashfreeOrderId('');
      insertedBookingIdRef.current = null;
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
    const reservedId = reservingSessionIdPromiseRef.current
      ? await reservingSessionIdPromiseRef.current
      : await generateNextSequentialBookingId();
    reservingSessionIdPromiseRef.current = null;
    hasReservedSessionIdRef.current = true;
    setSessionBookingId(reservedId);
    return reservedId;
  };

  const handleReverifyLastCashfreeOrder = async () => {
    if (isCheckingStatus || isProcessing || !lastCashfreeOrderId) return;
    setIsCheckingStatus(true);
    setCheckoutStep('verifying');
    setProcessingStatus('Re-verifying payment directly with Cashfree...');
    setErrorMessage('');
    try {
      const bookingId = await getOrReserveSessionBookingId();
      const verifyRes = await verifyCashfreeOrder(lastCashfreeOrderId, bookingId);
      if (verifyRes.paid && verifyRes.order_status === 'PAID') {
        const draft = buildCurrentBookingDraft(
          bookingId,
          verifyRes.payment_method_detail || verifyRes.payment_method || 'UPI / QR'
        );
        await finalizeVerifiedBookingSuccess(
          verifyRes.cf_payment_id || verifyRes.order_id || lastCashfreeOrderId,
          draft,
          verifyRes.order_id || lastCashfreeOrderId,
          false,
          {
            bankReference: verifyRes.bank_reference || undefined,
            paymentMethodDetail:
              verifyRes.payment_method_detail || verifyRes.payment_method || 'UPI / QR',
            paymentVerifiedAt: verifyRes.payment_time || new Date().toISOString(),
            supabaseUpdated: Boolean(verifyRes.supabase_updated),
            supabaseError: verifyRes.supabase_error || null
          }
        );
        return;
      }
      setCheckoutStep(null);
      setErrorMessage('Payment incomplete, please try again.');
    } catch (err: any) {
      setCheckoutStep(null);
      setErrorMessage(err?.message || 'Payment incomplete, please try again.');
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
    setCheckoutStep('creating_order');
    setProcessingStatus('Saving your booking to Supabase...');

    try {
      let bookingId = await getOrReserveSessionBookingId();
      let preCheckoutDraft = buildCurrentBookingDraft(bookingId, 'UPI / QR');

      // RULE 1, 2, 3: Insert the booking directly into Supabase `bookings` table with
      // exact columns and default PENDING statuses BEFORE launching Cashfree checkout.
      // If Supabase INSERT fails, abort immediately and display the exact error message on screen.
      if (insertedBookingIdRef.current !== bookingId) {
        const insertedRow = await insertPendingBookingInSupabase({
          ...preCheckoutDraft,
          paymentStatus: 'PENDING',
          supabaseStatus: 'PENDING'
        });
        if (insertedRow?.booking_id && insertedRow.booking_id !== bookingId) {
          bookingId = insertedRow.booking_id;
          setSessionBookingId(bookingId);
          preCheckoutDraft = buildCurrentBookingDraft(bookingId, 'UPI / QR');
        }
        insertedBookingIdRef.current = bookingId;
      }

      // Prevent duplicate payment if customer already paid on the previous Cashfree order in this session
      if (lastCashfreeOrderId) {
        setCheckoutStep('verifying');
        setProcessingStatus('Checking previous Cashfree order status...');
        const existingCheck = await verifyCashfreeOrder(lastCashfreeOrderId, bookingId);
        if (existingCheck.paid && existingCheck.order_status === 'PAID') {
          const confirmedDraft = buildCurrentBookingDraft(
            bookingId,
            existingCheck.payment_method_detail || existingCheck.payment_method || 'UPI / QR'
          );
          await finalizeVerifiedBookingSuccess(
            existingCheck.cf_payment_id || existingCheck.order_id || lastCashfreeOrderId,
            confirmedDraft,
            existingCheck.order_id || lastCashfreeOrderId,
            false,
            {
              bankReference: existingCheck.bank_reference || undefined,
              paymentMethodDetail:
                existingCheck.payment_method_detail || existingCheck.payment_method || 'UPI / QR',
              paymentVerifiedAt: existingCheck.payment_time || new Date().toISOString(),
              supabaseUpdated: Boolean(existingCheck.supabase_updated),
              supabaseError: existingCheck.supabase_error || null
            }
          );
          return;
        }
      }

      setProcessingStatus('Creating encrypted Cashfree payment order...');
      const routeLabel =
        tripType === 'local' ? `${pickupCity} Local` : `${pickupCity} to ${dropCity}`;

      const checkoutOutcome = await launchCashfreeModalCheckout({
        bookingId,
        orderAmount: payableNowAmount,
        customerName: customerName.trim(),
        customerPhone: cleanPhone,
        customerEmail: customerEmail.trim() || undefined,
        orderNote: `SafarIndiaCabs ${bookingId} (${routeLabel})`,
        orderTags: {
          trip_type: tripType,
          route: routeLabel.slice(0, 58),
          vehicle: cab.name.slice(0, 58),
          payment_mode: paymentMode
        },
        bookingDraft: preCheckoutDraft,
        redirectTarget,
        onStepChange: (step) => setCheckoutStep(step),
        onStatusChange: (statusText) => setProcessingStatus(statusText),
        onOrderCreated: (createdOrderId) => setLastCashfreeOrderId(createdOrderId)
      });

      // Full-page redirect initiated — keep spinner visible until navigation completes
      if (checkoutOutcome.redirecting) {
        setCheckoutStep('awaiting_payment');
        setProcessingStatus('Redirecting to Cashfree secure payment page...');
        return;
      }

      if (checkoutOutcome.paid && checkoutOutcome.orderStatus === 'PAID') {
        setCheckoutStep('confirming');
        setProcessingStatus('Payment verified! Confirming booking in Supabase & sending receipt...');
        const confirmedDraft = buildCurrentBookingDraft(
          bookingId,
          checkoutOutcome.paymentMethodDetail || checkoutOutcome.paymentMethod || 'UPI / QR'
        );
        await finalizeVerifiedBookingSuccess(
          checkoutOutcome.cfPaymentId || checkoutOutcome.orderId || `CF_${Date.now()}`,
          confirmedDraft,
          checkoutOutcome.orderId,
          false,
          {
            bankReference: checkoutOutcome.bankReference,
            paymentMethodDetail:
              checkoutOutcome.paymentMethodDetail || checkoutOutcome.paymentMethod || 'UPI / QR',
            paymentVerifiedAt: checkoutOutcome.paymentTime || new Date().toISOString(),
            supabaseUpdated: checkoutOutcome.supabaseUpdated,
            supabaseError: checkoutOutcome.supabaseError
          }
        );
        return;
      }

      setIsProcessing(false);
      setCheckoutStep(null);
      setErrorMessage(
        checkoutOutcome.errorMessage || 'Payment incomplete, please try again.'
      );
    } catch (err: any) {
      setIsProcessing(false);
      setCheckoutStep(null);
      setErrorMessage(err?.message || 'Unable to submit booking. Please try again.');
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
                  ID: {sessionBookingId || 'Generating...'}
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
                  <div className="space-y-1.5 py-1">
                    <div className="flex justify-between items-center gap-2 text-slate-700">
                      <span className="font-semibold">
                        Highway Tolls
                        {activeFare.tollPlazaCount > 0
                          ? ` (${activeFare.tollPlazaCount} Plaza${activeFare.tollPlazaCount === 1 ? '' : 's'})`
                          : ''}
                        :
                      </span>
                      <span
                        className={`font-mono font-bold inline-flex items-center gap-1 ${
                          activeFare.tollVerificationStatus === 'UNVERIFIED'
                            ? 'text-amber-800'
                            : 'text-emerald-700'
                        }`}
                      >
                        {isCalculatingToll ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin text-sky-600" />
                            <span className="text-sky-700">Scanning...</span>
                          </>
                        ) : activeFare.tollVerificationStatus === 'UNVERIFIED' ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                            UNVERIFIED
                          </span>
                        ) : (
                          <>
                            {formatINR(resolvedModalTollInr)} (Included)
                            {activeFare.tollVerificationStatus === 'PARTIALLY_VERIFIED' && (
                              <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-extrabold">
                                +{activeFare.unverifiedTollPlazaCount} UNVERIFIED
                              </span>
                            )}
                          </>
                        )}
                      </span>
                    </div>

                    {!isCalculatingToll &&
                      activeFare.tollPlazaBreakdown &&
                      activeFare.tollPlazaBreakdown.length > 0 && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 space-y-1 max-h-36 overflow-y-auto">
                          {activeFare.tollPlazaBreakdown.map((plaza) => (
                            <div
                              key={plaza.id}
                              className="flex items-center justify-between gap-2 text-[10px]"
                            >
                              <span className="text-slate-700 truncate" title={`${plaza.name} · ${plaza.road}`}>
                                <span className="font-semibold text-slate-900">{plaza.name}</span>
                                <span className="text-slate-400"> · {plaza.road}</span>
                              </span>
                              {plaza.status === 'VERIFIED' && plaza.rateApplied !== null ? (
                                <span className="font-mono font-bold text-emerald-700 shrink-0">
                                  ₹{plaza.rateApplied.toLocaleString('en-IN')}
                                  {plaza.rateType === 'return_24h'
                                    ? ' (24h RT)'
                                    : plaza.rateType === 'roundtrip_2x'
                                    ? ' (2×)'
                                    : ''}
                                </span>
                              ) : (
                                <span className="font-mono font-extrabold text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded shrink-0">
                                  UNVERIFIED
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                    {!isCalculatingToll &&
                      (activeFare.tollVerificationStatus === 'UNVERIFIED' ||
                        activeFare.tollVerificationStatus === 'PARTIALLY_VERIFIED') &&
                      activeFare.tollUnverifiedReason && (
                        <div className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                          {activeFare.tollUnverifiedReason}
                        </div>
                      )}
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
              {activeFare.promoDiscount > 0 && (
                <div className="flex justify-between text-emerald-700 font-bold">
                  <span>Coupon Discount ({activeFare.promoCodeApplied || PROMO_CODE}):</span>
                  <span className="font-mono font-black text-emerald-700">
                    -{formatINR(activeFare.promoDiscount)}
                  </span>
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
                <span>Have a Promo Code? (Use {PROMO_CODE})</span>
              </label>

              <div className="flex items-center gap-2">
                <input
                  id="booking-promo-code-input"
                  name="promoCode"
                  type="text"
                  value={promoCodeInput}
                  onChange={(e) => {
                    setPromoCodeInput(e.target.value.toUpperCase());
                    if (promoStatus?.type === 'error') setPromoStatus(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyPromo();
                    }
                  }}
                  placeholder={`Enter ${PROMO_CODE}`}
                  aria-label="Promo code"
                  className="flex-1 sm:w-44 bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-slate-900 uppercase placeholder:normal-case placeholder:font-sans placeholder:font-medium focus:outline-none focus:border-amber-500"
                />
                {promoApplied ? (
                  <button
                    type="button"
                    onClick={handleRemovePromo}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-black text-xs transition cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleApplyPromo()}
                    className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-amber-400 text-white hover:text-slate-950 font-black text-xs transition cursor-pointer shrink-0"
                  >
                    Apply
                  </button>
                )}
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

          {/* All-Inclusive Highway Toll Summary Banner (No Toll Extra Toggle) */}
          {tripType !== 'local' && (
            <div className="pt-2.5 border-t border-slate-200/80">
              <div
                className={`w-full px-3.5 py-2.5 rounded-xl text-[11px] border flex items-center justify-between gap-3 ${
                  activeFare.tollVerificationStatus === 'UNVERIFIED'
                    ? 'bg-amber-50 text-amber-950 border-amber-200'
                    : 'bg-emerald-50 text-emerald-950 border-emerald-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-extrabold">
                    {activeFare.tollVerificationStatus === 'UNVERIFIED'
                      ? 'Route Highway Toll Status: UNVERIFIED'
                      : 'All-Inclusive Fare · Verified Highway Tolls Included'}
                  </div>
                  <div className="text-[10px] font-semibold text-slate-600">
                    {isCalculatingToll
                      ? 'Scanning GPS route across 1,674 India toll plazas...'
                      : activeFare.tollVerificationStatus === 'UNVERIFIED'
                      ? 'Missing route geometry or plaza rate — never guessed or treated as ₹0.'
                      : `${activeFare.tollPlazaCount} detected plaza${activeFare.tollPlazaCount === 1 ? '' : 's'} (${vehicleTollInfo.vehicleCategoryLabel}) · Parking extra as per actuals`}
                  </div>
                </div>
                <span
                  className={`font-mono font-black px-2 py-1 rounded-lg whitespace-nowrap shrink-0 ${
                    activeFare.tollVerificationStatus === 'UNVERIFIED'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {isCalculatingToll
                    ? '...'
                    : activeFare.tollVerificationStatus === 'UNVERIFIED'
                    ? 'UNVERIFIED'
                    : formatINR(resolvedModalTollInr)}
                </span>
              </div>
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
              Optional Trip Add-Ons
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">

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

        {/* Section 3: Enterprise Cashfree Payment & Instant Verification Flow */}
        <div className="space-y-4 border-t border-slate-200 pt-5">
          {/* Clean 3-Step Checkout Progress Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                3. Instant Online Payment
              </h4>
              <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                Step 1 Details · <span className="text-slate-900 font-bold">Step 2 Payment</span> · Step 3 Instant Ticket
              </p>
            </div>
            <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Cashfree Verified Gateway</span>
            </div>
          </div>

          {/* Payment Plan Selector: 20% Advance vs 100% Full Fare */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Select payment plan">
            <button
              type="button"
              role="radio"
              aria-checked={paymentMode === 'advance_20'}
              disabled={isProcessing || isCheckingStatus}
              onClick={() => setPaymentMode('advance_20')}
              className={`text-left p-4 rounded-2xl border transition cursor-pointer disabled:opacity-60 ${
                paymentMode === 'advance_20'
                  ? 'border-slate-900 bg-amber-50/70 ring-1 ring-slate-900'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                      paymentMode === 'advance_20'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {paymentMode === 'advance_20' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span className="text-xs font-extrabold text-slate-950">Pay 20% Advance</span>
                </div>
                <span className="text-base font-black text-slate-950 font-mono tabular-nums">
                  {formatINR(activeFare.advanceFare)}
                </span>
              </div>
              <div className="mt-2 pl-6 flex items-center justify-between text-[11px] text-slate-600">
                <span>Most popular · Locks cab now</span>
                <span className="font-mono font-bold text-slate-800 tabular-nums">
                  Due: {formatINR(activeFare.balanceDue)}
                </span>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={paymentMode === 'full'}
              disabled={isProcessing || isCheckingStatus}
              onClick={() => setPaymentMode('full')}
              className={`text-left p-4 rounded-2xl border transition cursor-pointer disabled:opacity-60 ${
                paymentMode === 'full'
                  ? 'border-slate-900 bg-amber-50/70 ring-1 ring-slate-900'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                      paymentMode === 'full'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {paymentMode === 'full' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span className="text-xs font-extrabold text-slate-950">Pay 100% Full Fare</span>
                </div>
                <span className="text-base font-black text-slate-950 font-mono tabular-nums">
                  {formatINR(activeFare.totalFare)}
                </span>
              </div>
              <div className="mt-2 pl-6 flex items-center justify-between text-[11px] text-slate-600">
                <span>100% cashless journey</span>
                <span className="font-mono font-bold text-emerald-700 tabular-nums">Due: ₹0</span>
              </div>
            </button>
          </div>

          {/* Clean Single-Elevation Cashfree Payment Summary Panel */}
          <div className="bg-slate-50/90 rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80">
              <div className="space-y-0.5">
                <div className="text-xs font-extrabold text-slate-950">
                  Payable Now ({paymentMode === 'advance_20' ? '20% Booking Advance' : '100% Full Trip Fare'})
                </div>
                <div className="text-[11px] text-slate-500 font-medium">
                  {paymentMode === 'advance_20'
                    ? `Remaining ${formatINR(balanceDueAmount)} payable directly to chauffeur after trip`
                    : 'Zero balance payable to chauffeur · All-inclusive advance receipt'}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg sm:text-xl font-black text-slate-950 font-mono tabular-nums leading-none">
                  {formatINR(payableNowAmount)}
                </div>
                <div className="text-[10px] font-bold text-emerald-700 mt-1">
                  Zero Convenience Fee
                </div>
              </div>
            </div>

            {/* Supported Payment Rails (Clean Hairline Grid, Zero Pill Clutter) */}
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div className="flex items-center gap-2 text-slate-700">
                <QrCode className="w-4 h-4 text-slate-900 shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 leading-tight truncate">UPI QR</div>
                  <div className="text-[10px] text-slate-500 truncate">Scan &amp; pay live</div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 leading-tight truncate">UPI Apps</div>
                  <div className="text-[10px] text-slate-500 truncate">GPay · PhonePe · Paytm</div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <CreditCard className="w-4 h-4 text-sky-700 shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 leading-tight truncate">Cards &amp; Bank</div>
                  <div className="text-[10px] text-slate-500 truncate">Visa · RuPay · NetBank</div>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-slate-600 font-medium">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Auto-verified in 2 seconds</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Instant WhatsApp &amp; SMS ticket</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Free cancel up to 6 hrs before pickup</span>
              </span>
            </div>
          </div>

          {/* Live 4-Step Payment Progress Tracker OR Calm Incomplete Payment Recovery */}
          <div ref={bottomAlertRef} className="space-y-2.5">
            {(isProcessing || isCheckingStatus) && (
              <div className="p-4 bg-slate-900 text-white rounded-2xl space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                    <span className="text-xs font-bold truncate">{processingStatus}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsProcessing(false);
                      setIsCheckingStatus(false);
                      setCheckoutStep(null);
                      setErrorMessage('Payment cancelled before completion. No booking was confirmed.');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-bold transition shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                {/* 4-Step Live Verification Stepper */}
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {(
                    [
                      { key: 'creating_order', label: '1. Order' },
                      { key: 'awaiting_payment', label: '2. Pay' },
                      { key: 'verifying', label: '3. Verify' },
                      { key: 'confirming', label: '4. Ticket' }
                    ] as const
                  ).map((item, idx) => {
                    const orderList: CashfreeCheckoutStep[] = [
                      'creating_order',
                      'awaiting_payment',
                      'verifying',
                      'confirming'
                    ];
                    const activeIdx = checkoutStep ? orderList.indexOf(checkoutStep) : 0;
                    const isDone = idx < activeIdx;
                    const isCurrent = idx === activeIdx;
                    return (
                      <div key={item.key} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full transition-all ${
                            isDone
                              ? 'bg-emerald-400'
                              : isCurrent
                              ? 'bg-amber-400'
                              : 'bg-slate-700'
                          }`}
                        />
                        <div
                          className={`text-[10px] font-bold truncate ${
                            isDone
                              ? 'text-emerald-300'
                              : isCurrent
                              ? 'text-amber-300'
                              : 'text-slate-400'
                          }`}
                        >
                          {item.label}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {lastCashfreeOrderId && (
                  <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                    Order Ref: {lastCashfreeOrderId}
                  </div>
                )}
              </div>
            )}

            {!isProcessing && !isCheckingStatus && errorMessage && (
              <div
                role="alert"
                className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-rose-950 text-xs space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-extrabold text-rose-900">Payment Not Completed</div>
                    <div className="text-rose-800 leading-relaxed font-medium">{errorMessage}</div>
                    <div className="text-[11px] text-rose-700/90">
                      No booking is charged if cancelled. If money was deducted by your bank, tap <strong>Already Paid? Re-verify</strong> below.
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => handlePayAndConfirm('_modal')}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Payment ({formatINR(payableNowAmount)})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePayAndConfirm('_self')}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-slate-700" />
                    <span>Open Full Page</span>
                  </button>
                  {lastCashfreeOrderId && (
                    <button
                      type="button"
                      disabled={isCheckingStatus}
                      onClick={handleReverifyLastCashfreeOrder}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Already Paid? Re-verify</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Primary Action CTA: Thumb-Friendly 52px Pay & Confirm Button */}
          <div className="pt-1 space-y-2.5">
            <button
              type="button"
              disabled={isProcessing || isCheckingStatus}
              onClick={() => handlePayAndConfirm('_modal')}
              className="w-full min-h-[54px] py-3.5 px-6 rounded-2xl bg-amber-400 hover:bg-amber-500 disabled:opacity-60 text-slate-950 font-black text-sm sm:text-base transition shadow-sm hover:shadow-md flex items-center justify-center gap-2.5 active:scale-[0.99] cursor-pointer"
            >
              {isProcessing || isCheckingStatus ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-slate-950 shrink-0" />
                  <span className="truncate">{processingStatus}</span>
                </>
              ) : (
                <>
                  <Lock className="w-4 h-4 text-slate-950 shrink-0" />
                  <span className="tabular-nums">
                    Pay {formatINR(payableNowAmount)} &amp; Confirm Booking
                  </span>
                </>
              )}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>256-bit SSL · PCI-DSS · Cashfree Payments</span>
              </span>
              <button
                type="button"
                disabled={isProcessing || isCheckingStatus}
                onClick={() => handlePayAndConfirm('_self')}
                className="font-bold text-sky-700 hover:text-sky-900 hover:underline disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Open Cashfree Full Page</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          </div>

        </div>

      </div>
    </div>
  );
};
