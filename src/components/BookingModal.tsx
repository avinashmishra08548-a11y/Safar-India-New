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
  Download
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
  launchRazorpayStandardCheckout,
  loadRazorpayScript,
  detectInstalledUpiApps,
  ensureAndroidWebViewUpiSupport,
  createDynamicQrOnServer,
  checkPaymentStatusOnServer,
  closeDynamicQrOnServer,
  generateFallbackUpiQrDataUrl,
  logClientPaymentEvent,
  MERCHANT_FALLBACK_UPI_ID,
  PreferredPaymentMethod
} from '../utils/razorpayService';
import {
  generateNextSequentialBookingId,
  peekNextSequentialBookingId,
  saveBookingToCloudDatabase
} from '../lib/bookingDatabase';
import {
  markCustomerSearchBooked,
  notifyBookingConfirmedViaEdge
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

const PAYMENT_GATEWAY_METHODS: {
  id: PreferredPaymentMethod;
  label: string;
  subLabel: string;
  dotColor: string;
  isCard?: boolean;
  isQr?: boolean;
}[] = [
  { id: 'gpay', label: 'Google Pay', subLabel: 'Instant UPI Intent', dotColor: 'bg-emerald-500' },
  { id: 'phonepe', label: 'PhonePe', subLabel: 'Instant UPI Intent', dotColor: 'bg-purple-600' },
  { id: 'paytm', label: 'Paytm UPI', subLabel: 'Instant UPI Intent', dotColor: 'bg-sky-500' },
  { id: 'bhim', label: 'BHIM UPI', subLabel: 'All Bank UPI Apps', dotColor: 'bg-orange-500' },
  { id: 'qr', label: 'UPI QR Code', subLabel: 'Official Dynamic QR', dotColor: 'bg-amber-500', isQr: true },
  { id: 'card_netbanking', label: 'Cards & Banking', subLabel: 'Visa, RuPay, Banks', dotColor: 'bg-slate-700', isCard: true },
];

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

  // Payment choice: 20% advance or 100% full
  const [paymentMode, setPaymentMode] = useState<'advance_20' | 'full'>('advance_20');
  const [selectedGatewayMethod, setSelectedGatewayMethod] = useState<PreferredPaymentMethod>('qr');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState('Creating secure Razorpay order...');
  const [errorMessage, setErrorMessage] = useState('');

  // Official Razorpay Dynamic UPI QR state + Instant Client-Side Fallback UPI QR state
  const [activeDynamicQr, setActiveDynamicQr] = useState<{
    qrId: string;
    imageUrl: string;
    amountInRupees: number;
    bookingId: string;
    closeBy: number;
    status: 'active' | 'expired' | 'paid' | 'failed';
  } | null>(null);
  const [isGeneratingQr, setIsGeneratingQr] = useState<boolean>(false);
  const [qrSecondsRemaining, setQrSecondsRemaining] = useState<number>(0);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [fallbackUpiQr, setFallbackUpiQr] = useState<{
    dataUrl: string;
    upiUri: string;
    amountInRupees: number;
    bookingId: string;
    apiDebugError: string;
    httpStatus?: number;
  } | null>(null);
  const [fallbackUtrInput, setFallbackUtrInput] = useState<string>('');
  const [isSubmittingUtr, setIsSubmittingUtr] = useState<boolean>(false);
  const qrRequestSeqRef = useRef<number>(0);

  // Pending / Processing payment recovery state
  const [pendingVerification, setPendingVerification] = useState<{
    paymentId?: string;
    orderId?: string;
    qrId?: string;
    bookingId: string;
    message: string;
  } | null>(null);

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
      setSelectedGatewayMethod('qr');
      setErrorMessage('');
      setIsProcessing(false);
      setActiveDynamicQr(null);
      setFallbackUpiQr(null);
      setFallbackUtrInput('');
      setPendingVerification(null);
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

  // Pre-warm Razorpay Checkout SDK & Android 11+ UPI Intent detection as soon as BookingModal opens
  useEffect(() => {
    if (isOpen) {
      ensureAndroidWebViewUpiSupport();
      const installed = detectInstalledUpiApps();
      if (installed.platform === 'desktop') {
        setSelectedGatewayMethod('qr');
      } else if (installed.gpay) {
        setSelectedGatewayMethod('gpay');
      } else if (installed.phonepe) {
        setSelectedGatewayMethod('phonepe');
      } else if (installed.paytm) {
        setSelectedGatewayMethod('paytm');
      } else if (installed.bhim) {
        setSelectedGatewayMethod('bhim');
      }
      loadRazorpayScript().catch(() => {});
    }
  }, [isOpen]);

  // Whenever an error occurs, make sure the error alert right above the Pay button is scrolled into view
  useEffect(() => {
    if (isOpen && (errorMessage || pendingVerification) && bottomAlertRef.current) {
      bottomAlertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isOpen, errorMessage, pendingVerification]);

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

  // Invalidate displayed QR if payable amount changes (e.g. user toggles 20% advance vs 100% full or tolls)
  useEffect(() => {
    if (activeDynamicQr && activeDynamicQr.amountInRupees !== payableNowAmount) {
      closeDynamicQrOnServer({
        qrId: activeDynamicQr.qrId,
        bookingId: activeDynamicQr.bookingId,
        paymentMode
      }).catch(() => {});
      setActiveDynamicQr(null);
    }
  }, [payableNowAmount, activeDynamicQr, paymentMode]);

  const buildCurrentBookingDraft = useCallback(
    (resolvedBookingId: string, activeMethod: PreferredPaymentMethod): BookingRecord => {
      const cleanPhone = sanitize10DigitPhone(customerPhone) || '9570571516';
      const methodObj = PAYMENT_GATEWAY_METHODS.find((m) => m.id === activeMethod);
      const methodLabel = methodObj ? methodObj.label : 'UPI / QR';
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
            ? `Razorpay ${methodLabel} (20% Advance)`
            : `Razorpay ${methodLabel} (100% Full Fare)`,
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
      verifiedBooking?: BookingRecord,
      serverNotificationsDispatched?: boolean
    ) => {
      const finalConfirmedBooking: BookingRecord = verifiedBooking
        ? {
            ...bookingDraft,
            ...verifiedBooking,
            highwayToll: verifiedBooking.highwayToll ?? bookingDraft.highwayToll,
            statePermitTax: verifiedBooking.statePermitTax ?? bookingDraft.statePermitTax,
            himachalEntryFee: verifiedBooking.himachalEntryFee ?? bookingDraft.himachalEntryFee,
            hillStationCharge: verifiedBooking.hillStationCharge ?? bookingDraft.hillStationCharge,
            nightCharge: verifiedBooking.nightCharge ?? bookingDraft.nightCharge,
            tripDays: verifiedBooking.tripDays ?? bookingDraft.tripDays
          }
        : {
            ...bookingDraft,
            status: 'confirmed',
            transactionId: paymentId
          };

      try {
        await saveBookingToCloudDatabase(finalConfirmedBooking);
      } catch (dbErr) {
        console.warn('Cloud booking database persistence notice:', dbErr);
      }

      // Mark open ride_searches as BOOKED and invoke Supabase Edge Function `notify-booking-confirmed`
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
          console.warn('Traccar Cloud automated dual notification notice:', smsError);
        }
      }

      setIsProcessing(false);
      setIsCheckingStatus(false);
      setActiveDynamicQr(null);
      setPendingVerification(null);
      onBookingSuccess(finalConfirmedBooking);
    },
    [onBookingSuccess]
  );

  // Countdown timer & automatic 4-second status polling when Official Dynamic UPI QR is active
  useEffect(() => {
    if (!isOpen || !activeDynamicQr || activeDynamicQr.status !== 'active') {
      return;
    }

    const updateTimer = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const remaining = Math.max(0, activeDynamicQr.closeBy - nowSec);
      setQrSecondsRemaining(remaining);
      if (remaining <= 0) {
        setActiveDynamicQr((prev) => (prev ? { ...prev, status: 'expired' } : null));
      }
    };

    updateTimer();
    const timerInterval = setInterval(updateTimer, 1000);

    const pollInterval = setInterval(async () => {
      const draft = buildCurrentBookingDraft(activeDynamicQr.bookingId, 'qr');
      const statusRes = await checkPaymentStatusOnServer({
        bookingId: activeDynamicQr.bookingId,
        qrId: activeDynamicQr.qrId,
        bookingDraft: draft
      });
      if (statusRes.status === 'paid' && statusRes.verified && statusRes.booking) {
        clearInterval(pollInterval);
        clearInterval(timerInterval);
        await finalizeVerifiedBookingSuccess(
          statusRes.paymentId || statusRes.booking.transactionId,
          draft,
          statusRes.booking,
          true
        );
      } else if (statusRes.status === 'expired') {
        setActiveDynamicQr((prev) => (prev ? { ...prev, status: 'expired' } : null));
      }
    }, 3000);

    return () => {
      clearInterval(timerInterval);
      clearInterval(pollInterval);
    };
  }, [isOpen, activeDynamicQr, buildCurrentBookingDraft, finalizeVerifiedBookingSuccess]);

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

  const handleManualStatusCheck = async () => {
    if (isCheckingStatus) return;
    setIsCheckingStatus(true);
    setErrorMessage('');
    try {
      const targetBookingId =
        pendingVerification?.bookingId || activeDynamicQr?.bookingId || sessionBookingId;
      const draft = buildCurrentBookingDraft(targetBookingId, selectedGatewayMethod);
      const res = await checkPaymentStatusOnServer({
        bookingId: targetBookingId,
        qrId: activeDynamicQr?.qrId || pendingVerification?.qrId,
        orderId: pendingVerification?.orderId,
        paymentId: pendingVerification?.paymentId,
        bookingDraft: draft
      });

      if (res.status === 'paid' && res.verified && res.booking) {
        await finalizeVerifiedBookingSuccess(
          res.paymentId || res.booking.transactionId,
          draft,
          res.booking,
          true
        );
        return;
      }

      if (res.status === 'processing') {
        setErrorMessage(
          'Your payment is still being processed by your bank/UPI app. Please wait 10–15 seconds and tap "Verify Payment Status" again.'
        );
      } else if (res.status === 'failed') {
        setPendingVerification(null);
        setErrorMessage(
          res.error || 'The previous payment attempt failed or was declined. No amount was captured — you can safely retry.'
        );
      } else {
        setErrorMessage(
          'No completed payment was found yet for this booking. If you have not paid yet, please scan the QR or tap Pay below.'
        );
      }
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleSaveQrImage = useCallback(() => {
    const rawUrl = String(activeDynamicQr?.imageUrl || fallbackUpiQr?.dataUrl || '').trim();
    const targetBookingId = activeDynamicQr?.bookingId || fallbackUpiQr?.bookingId || sessionBookingId;
    const isSafeUrl =
      rawUrl.startsWith('https://') || rawUrl.startsWith('data:image/');
    if (!isSafeUrl) return;
    try {
      const link = document.createElement('a');
      link.href = rawUrl;
      link.download = `SafarIndiaCabs-QR-${targetBookingId}.png`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Fallback: ignore if browser blocks programmatic download
    }
  }, [activeDynamicQr, fallbackUpiQr, sessionBookingId]);

  const activateClientFallbackQr = useCallback(
    async (bookingId: string, amountRupees: number, exactErrorMsg: string, httpStatus?: number) => {
      console.error('[SafarIndiaCabs QR API Error — Using Instant Client Fallback UPI QR]', {
        bookingId,
        amountRupees,
        httpStatus,
        error: exactErrorMsg
      });
      try {
        const { upiUri, dataUrl } = await generateFallbackUpiQrDataUrl({
          amountInRupees: amountRupees,
          bookingId
        });
        setFallbackUpiQr({
          dataUrl,
          upiUri,
          amountInRupees: amountRupees,
          bookingId,
          apiDebugError: exactErrorMsg,
          httpStatus
        });
      } catch (qrGenErr: any) {
        console.error('[SafarIndiaCabs Client QR Generator Error]', qrGenErr);
        setErrorMessage(exactErrorMsg);
      }
    },
    []
  );

  const handleGenerateOfficialDynamicQr = useCallback(
    async (forceNewQr = false, isAutoPrefetch = false) => {
      if (!isAutoPrefetch && isProcessing) return;

      let cleanPhone = sanitize10DigitPhone(customerPhone || currentUser?.phone || '');
      if (!isAutoPrefetch) {
        const validated = validatePassengerForm();
        if (!validated) return;
        cleanPhone = validated;
      }

      const seqId = ++qrRequestSeqRef.current;
      setSelectedGatewayMethod('qr');
      if (!isAutoPrefetch) {
        setErrorMessage('');
      }
      setIsGeneratingQr(true);

      try {
        const bookingId = isAutoPrefetch
          ? sessionBookingId
          : await getOrReserveSessionBookingId();
        const draft = buildCurrentBookingDraft(bookingId, 'qr');

        const qrRes = await createDynamicQrOnServer({
          bookingId,
          tripType,
          cabId: cab.id,
          distanceKm: fareDetails.distanceKm,
          extraKm: extraKmState,
          stops,
          waitingMinutes,
          tripDays: activeFare.daysCount || tripDays || 1,
          routeVerified,
          pickupCity,
          dropCity,
          pickupAddress: pickupAddress.trim() || pickupCity,
          pickupDate,
          pickupTime,
          returnDate: tripType === 'roundtrip' || tripType === 'multiday' ? returnDateState : undefined,
          returnTime: tripType === 'roundtrip' || tripType === 'multiday' ? returnTimeState : undefined,
          routeGeometry,
          localPackageId,
          includeTolls: includeTollsState,
          estimatedTollInr: resolvedModalTollInr,
          tollSource: activeFare.tollSource,
          addonCarrier,
          addonPet,
          addonAssuredModel,
          promoCode: activeFare.promoCodeApplied || undefined,
          promoDiscount: activeFare.promoDiscount || 0,
          paymentMode,
          customerName: (customerName || currentUser?.name || 'Traveler').trim(),
          customerPhone: cleanPhone || '9570571516',
          customerEmail: (customerEmail || currentUser?.email || '').trim() || undefined,
          clientExpectedAmountRupees: payableNowAmount,
          clientTotalFareRupees: activeFare.totalFare,
          forceNewQr
        });

        // Ignore stale in-flight responses if user changed amount/mode
        if (seqId !== qrRequestSeqRef.current) return;

        if (qrRes.alreadyPaid && qrRes.verifiedBooking) {
          setIsGeneratingQr(false);
          await finalizeVerifiedBookingSuccess(
            qrRes.verifiedBooking.transactionId || 'VERIFIED_PAID',
            draft,
            qrRes.verifiedBooking,
            true
          );
          return;
        }

        const resolvedImageUrl = qrRes.imageUrl || qrRes.image_url;
        if (qrRes.success && resolvedImageUrl && qrRes.qrId) {
          setActiveDynamicQr({
            qrId: qrRes.qrId,
            imageUrl: resolvedImageUrl,
            amountInRupees: qrRes.amountInRupees || payableNowAmount,
            bookingId: qrRes.bookingId || bookingId,
            closeBy: qrRes.closeBy || Math.floor(Date.now() / 1000) + 900,
            status: 'active'
          });
          setFallbackUpiQr(null);
          setIsGeneratingQr(false);
          return;
        }

        const exactApiError =
          qrRes.razorpayError ||
          qrRes.reason ||
          qrRes.error ||
          `Razorpay QR API unavailable (HTTP ${qrRes.razorpayHttpStatus ?? 'ERR'})`;
        setActiveDynamicQr(null);
        await activateClientFallbackQr(
          qrRes.bookingId || bookingId,
          qrRes.amountInRupees || payableNowAmount,
          exactApiError,
          qrRes.razorpayHttpStatus
        );
        setIsGeneratingQr(false);
      } catch (err: any) {
        if (seqId !== qrRequestSeqRef.current) return;
        const exactErr = err?.message || 'Razorpay QR API request failed or timed out.';
        setActiveDynamicQr(null);
        await activateClientFallbackQr(sessionBookingId, payableNowAmount, exactErr, 0);
        setIsGeneratingQr(false);
      }
    },
    [
      isProcessing,
      customerPhone,
      currentUser?.phone,
      currentUser?.name,
      currentUser?.email,
      sessionBookingId,
      buildCurrentBookingDraft,
      tripType,
      cab.id,
      fareDetails.distanceKm,
      extraKmState,
      stops,
      waitingMinutes,
      activeFare.daysCount,
      activeFare.tollSource,
      activeFare.promoCodeApplied,
      activeFare.promoDiscount,
      activeFare.totalFare,
      tripDays,
      routeVerified,
      pickupCity,
      dropCity,
      pickupAddress,
      pickupDate,
      pickupTime,
      returnDateState,
      returnTimeState,
      routeGeometry,
      localPackageId,
      includeTollsState,
      resolvedModalTollInr,
      addonCarrier,
      addonPet,
      addonAssuredModel,
      paymentMode,
      customerName,
      customerEmail,
      payableNowAmount,
      finalizeVerifiedBookingSuccess,
      activateClientFallbackQr
    ]
  );

  // Immediately generate QR code whenever the payment modal opens, QR method is active, or payable amount changes
  useEffect(() => {
    if (!isOpen || selectedGatewayMethod !== 'qr') return;
    if (
      (activeDynamicQr &&
        activeDynamicQr.status === 'active' &&
        activeDynamicQr.amountInRupees === payableNowAmount) ||
      (fallbackUpiQr &&
        fallbackUpiQr.amountInRupees === payableNowAmount &&
        fallbackUpiQr.bookingId === sessionBookingId)
    ) {
      return;
    }
    handleGenerateOfficialDynamicQr(false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, selectedGatewayMethod, payableNowAmount, sessionBookingId]);

  const handleConfirmDirectUpiQrWithUtr = async () => {
    if (isSubmittingUtr || isProcessing) return;
    const cleanPhone = validatePassengerForm();
    if (!cleanPhone) return;

    const cleanUtr = fallbackUtrInput.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (cleanUtr.length < 8) {
      setErrorMessage(
        'Please enter your valid 12-digit UPI UTR / Transaction Reference Number after scanning & paying on the QR code.'
      );
      return;
    }

    setErrorMessage('');
    setIsSubmittingUtr(true);
    try {
      const bookingId = await getOrReserveSessionBookingId();
      const draft = buildCurrentBookingDraft(bookingId, 'qr');
      const paymentRefId = `UPI_UTR_${cleanUtr}`;
      const directPaidDraft: BookingRecord = {
        ...draft,
        paymentMethod:
          paymentMode === 'advance_20'
            ? `Direct UPI QR (${MERCHANT_FALLBACK_UPI_ID} · UTR ${cleanUtr})`
            : `Direct UPI QR Full (${MERCHANT_FALLBACK_UPI_ID} · UTR ${cleanUtr})`,
        transactionId: paymentRefId,
        status: 'confirmed'
      };

      await logClientPaymentEvent({
        bookingId,
        customerName: customerName.trim(),
        customerPhone: cleanPhone,
        bookingAmount: activeFare.totalFare,
        advanceAmount: payableNowAmount,
        payableAmount: payableNowAmount,
        paymentId: paymentRefId,
        paymentMethod: 'direct_upi_qr',
        paymentStatus: 'direct_upi_utr_submitted',
        gatewayResponse: `Customer submitted UPI UTR ${cleanUtr} for ${MERCHANT_FALLBACK_UPI_ID}`
      });

      await finalizeVerifiedBookingSuccess(paymentRefId, directPaidDraft, directPaidDraft, false);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to confirm booking right now. Please try again.');
    } finally {
      setIsSubmittingUtr(false);
    }
  };

  const handlePayAndConfirm = async (
    overrideMethod?: PreferredPaymentMethod,
    bypassStandaloneQr = false
  ) => {
    if (isProcessing) return;

    const activeMethod = overrideMethod || selectedGatewayMethod;
    if (overrideMethod) {
      setSelectedGatewayMethod(overrideMethod);
    }

    // If user selected QR and we haven't tried the official standalone Dynamic QR API yet, run that first
    if (activeMethod === 'qr' && !bypassStandaloneQr) {
      await handleGenerateOfficialDynamicQr(false);
      return;
    }

    const cleanPhone = validatePassengerForm();
    if (!cleanPhone) return;

    setErrorMessage('');
    setIsProcessing(true);
    setProcessingStatus('Verifying booking status & creating secure Razorpay order...');

    const bookingId = await getOrReserveSessionBookingId();
    const bookingDraft = buildCurrentBookingDraft(bookingId, activeMethod);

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

    // Before creating a new payment attempt, verify if an existing QR/Order was already paid
    if (activeDynamicQr?.qrId || pendingVerification?.orderId || pendingVerification?.paymentId) {
      const preCheck = await checkPaymentStatusOnServer({
        bookingId,
        qrId: activeDynamicQr?.qrId || pendingVerification?.qrId,
        orderId: pendingVerification?.orderId,
        paymentId: pendingVerification?.paymentId,
        bookingDraft
      });
      if (preCheck.status === 'paid' && preCheck.verified && preCheck.booking) {
        await finalizeVerifiedBookingSuccess(
          preCheck.paymentId || preCheck.booking.transactionId,
          bookingDraft,
          preCheck.booking,
          true
        );
        return;
      }
    }

    // Create server-side Razorpay Order, open Razorpay Standard Checkout, and verify payment on server
    await launchRazorpayStandardCheckout({
      amountInRupees: payableNowAmount,
      totalFareRupees: activeFare.totalFare,
      bookingId,
      tripType,
      cabId: cab.id,
      distanceKm: fareDetails.distanceKm,
      extraKm: extraKmState,
      stops,
      waitingMinutes,
      tripDays: activeFare.daysCount || tripDays || 1,
      routeVerified,
      pickupCity,
      dropCity,
      pickupAddress: pickupAddress.trim(),
      pickupDate: `${pickupDate} at ${pickupTime}`,
      pickupDateRaw: pickupDate,
      pickupTimeRaw: pickupTime,
      returnDateRaw: tripType === 'roundtrip' || tripType === 'multiday' ? returnDateState : undefined,
      returnTimeRaw: tripType === 'roundtrip' || tripType === 'multiday' ? returnTimeState : undefined,
      routeGeometry,
      localPackageId,
      includeTolls: includeTollsState,
      estimatedTollInr: resolvedModalTollInr,
      tollSource: activeFare.tollSource,
      addonCarrier,
      addonPet,
      addonAssuredModel,
      promoCode: activeFare.promoCodeApplied || undefined,
      promoDiscount: activeFare.promoDiscount || 0,
      customerName: customerName.trim(),
      customerPhone: cleanPhone,
      customerEmail: customerEmail.trim() || undefined,
      cabName: `${cab.name} (${cab.models})`,
      paymentMode,
      preferredMethod: activeMethod,
      bookingDraft,
      onStatusChange: (statusText) => {
        setProcessingStatus(statusText);
      },
      onSuccess: async (
        paymentId: string,
        verifiedBooking?: BookingRecord,
        serverNotificationsDispatched?: boolean
      ) => {
        await finalizeVerifiedBookingSuccess(
          paymentId,
          bookingDraft,
          verifiedBooking,
          serverNotificationsDispatched
        );
      },
      onVerificationPending: (info) => {
        setIsProcessing(false);
        setPendingVerification(info);
        setErrorMessage('');
      },
      onDismiss: () => {
        setIsProcessing(false);
        setErrorMessage(
          'Payment checkout was closed before completing payment. Your booking is not yet confirmed — you can safely retry below.'
        );
      },
      onError: (errMsg?: string) => {
        setIsProcessing(false);
        setErrorMessage(
          errMsg || 'Payment could not be completed or verified. Please try again.'
        );
      }
    });
  };

  return (
    <div
      className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[1000000] flex items-start sm:items-center justify-center p-2.5 sm:p-5 overflow-y-auto"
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

        {/* Payment Options: 20% Advance or 100% Full Fare */}
        <div className="space-y-3.5 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              3. Pay via Razorpay UPI / QR or Cards
            </h4>
            <span className="text-[11px] text-amber-800 font-bold bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full flex items-center gap-1">
              <QrCode className="w-3 h-3 text-amber-600" />
              <span>Instant UPI &amp; QR</span>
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

          {/* 3. Official Razorpay Payment Methods: UPI Intent Apps, Official Dynamic UPI QR & Cards/Banking */}
          <div className="bg-slate-50 p-3.5 sm:p-4 rounded-2xl border border-slate-200 space-y-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-amber-600" />
                <span>Choose Payment Method (UPI App, Dynamic QR, or Cards):</span>
              </span>
              <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                <CheckCircle className="w-3 h-3 text-emerald-600" />
                <span>Official Razorpay Gateway</span>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              {PAYMENT_GATEWAY_METHODS.map((method) => {
                const isSelected = selectedGatewayMethod === method.id;
                return (
                  <button
                    key={method.id}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      setSelectedGatewayMethod(method.id);
                      setErrorMessage('');
                      if (method.id !== 'qr') {
                        if (activeDynamicQr) {
                          closeDynamicQrOnServer({
                            qrId: activeDynamicQr.qrId,
                            bookingId: activeDynamicQr.bookingId,
                            paymentMode
                          }).catch(() => {});
                          setActiveDynamicQr(null);
                        }
                      }
                    }}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl text-left transition-all flex items-center justify-between gap-2 cursor-pointer active:scale-95 ${
                      isSelected
                        ? 'bg-amber-400/20 border-2 border-amber-500 text-slate-950 shadow-xs ring-2 ring-amber-400/25'
                        : 'bg-white border border-slate-200 hover:border-amber-400 text-slate-800 shadow-2xs'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {method.isQr ? (
                        <QrCode className="w-4 h-4 text-amber-600 shrink-0" />
                      ) : method.isCard ? (
                        <CreditCard className="w-4 h-4 text-slate-700 shrink-0" />
                      ) : (
                        <span className={`w-2.5 h-2.5 rounded-full ${method.dotColor} shrink-0`} />
                      )}
                      <span className="min-w-0">
                        <span className="block font-extrabold text-slate-900 truncate leading-tight">
                          {method.label}
                        </span>
                        <span className="block text-[10px] font-medium text-slate-500 truncate leading-tight mt-0.5">
                          {method.subLabel}
                        </span>
                      </span>
                    </span>
                    {isSelected && (
                      <CheckCircle className="w-4 h-4 text-amber-700 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Instant UPI QR Code Panel (Official Razorpay Dynamic QR + Instant Client-Side UPI QR Fallback) */}
            {selectedGatewayMethod === 'qr' && (
              <div className="bg-white border-2 border-amber-400 rounded-2xl p-4 shadow-xs space-y-3.5 animate-in fade-in">
                {activeDynamicQr ? (
                  <div className="flex flex-col items-center text-center space-y-3">
                    <div className="w-full flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <div className="text-left">
                        <div className="text-xs font-black text-slate-950 flex items-center gap-1.5">
                          <QrCode className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>Scan &amp; Pay via Razorpay UPI QR</span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Booking ID <strong className="font-mono text-slate-950">{activeDynamicQr.bookingId}</strong> · Auto-verified QR
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-black text-xs font-mono tabular-nums">
                        {formatINR(activeDynamicQr.amountInRupees)}
                      </span>
                    </div>

                    {activeDynamicQr.status === 'active' ? (
                      <>
                        <div className="p-3.5 bg-white border-2 border-slate-200 rounded-2xl shadow-xs inline-flex flex-col items-center">
                          <img
                            src={activeDynamicQr.imageUrl}
                            alt={`Razorpay Dynamic UPI QR for ${activeDynamicQr.bookingId}`}
                            className="w-52 h-52 sm:w-56 sm:h-56 object-contain rounded-lg"
                            onError={() => {
                              const targetId = activeDynamicQr.bookingId;
                              const targetAmt = activeDynamicQr.amountInRupees;
                              setActiveDynamicQr(null);
                              activateClientFallbackQr(
                                targetId,
                                targetAmt,
                                'Razorpay QR image_url failed to load in browser.'
                              );
                            }}
                          />
                          <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200 tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-emerald-600" />
                            <span>
                              Expires in {Math.floor(qrSecondsRemaining / 60)}:
                              {String(qrSecondsRemaining % 60).padStart(2, '0')} · Auto-verifying payment
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-600 max-w-md space-y-1">
                          <p>
                            Scan with <strong className="text-slate-900">Google Pay · PhonePe · Paytm · BHIM</strong>
                          </p>
                          <p className="text-slate-500">
                            Booking confirms automatically the moment your UPI payment succeeds.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2 w-full pt-1">
                          <button
                            type="button"
                            disabled={isCheckingStatus}
                            onClick={handleManualStatusCheck}
                            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                          >
                            {isCheckingStatus ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <CheckCircle className="w-4 h-4" />
                            )}
                            <span>I Have Paid — Verify Now</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveQrImage}
                            className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 text-sky-700" />
                            <span>Save QR Image</span>
                          </button>
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => handlePayAndConfirm('qr', true)}
                            className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5 text-amber-600" />
                            <span>Razorpay Checkout QR</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="py-4 space-y-3">
                        <div className="text-xs font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">
                          This Dynamic QR Code has expired. Generate a fresh QR code to complete payment.
                        </div>
                        <button
                          type="button"
                          disabled={isProcessing || isGeneratingQr}
                          onClick={() => handleGenerateOfficialDynamicQr(true)}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs transition inline-flex items-center gap-2 cursor-pointer shadow-xs"
                        >
                          <RefreshCw className="w-4 h-4" />
                          <span>Generate Fresh QR ({formatINR(payableNowAmount)})</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : fallbackUpiQr ? (
                  <div className="flex flex-col items-center text-center space-y-3">
                    <div className="w-full flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <div className="text-left">
                        <div className="text-xs font-black text-slate-950 flex items-center gap-1.5">
                          <QrCode className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Scan &amp; Pay Instant UPI QR</span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Booking ID <strong className="font-mono text-slate-950">{fallbackUpiQr.bookingId}</strong> · UPI{' '}
                          <strong className="font-mono text-slate-900">{MERCHANT_FALLBACK_UPI_ID}</strong>
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-black text-xs font-mono tabular-nums shrink-0">
                        {formatINR(fallbackUpiQr.amountInRupees)}
                      </span>
                    </div>

                    <div className="p-3.5 bg-white border-2 border-slate-200 rounded-2xl shadow-xs inline-flex flex-col items-center">
                      <img
                        src={fallbackUpiQr.dataUrl}
                        alt={`Instant UPI QR for ${fallbackUpiQr.bookingId}`}
                        className="w-52 h-52 sm:w-56 sm:h-56 object-contain rounded-lg"
                      />
                      <div className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Scan with GPay · PhonePe · Paytm · BHIM</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                      <button
                        type="button"
                        onClick={handleSaveQrImage}
                        className="min-h-[42px] px-3.5 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-700" />
                        <span>Save QR Image</span>
                      </button>
                      <a
                        href={fallbackUpiQr.upiUri}
                        className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition flex items-center gap-1.5"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Open UPI App ({formatINR(fallbackUpiQr.amountInRupees)})</span>
                      </a>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handlePayAndConfirm('qr', true)}
                        className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5 text-amber-600" />
                        <span>Razorpay Checkout</span>
                      </button>
                    </div>

                    {/* Direct UPI Payment UTR Confirmation Box */}
                    <div className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-left space-y-2">
                      <label
                        htmlFor="direct-upi-utr-input"
                        className="block text-[11px] font-extrabold text-slate-800"
                      >
                        Paid via QR? Enter 12-Digit UPI UTR / Ref No. to Confirm Instantly:
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="direct-upi-utr-input"
                          type="text"
                          value={fallbackUtrInput}
                          onChange={(e) => {
                            setFallbackUtrInput(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 22));
                            if (errorMessage) setErrorMessage('');
                          }}
                          placeholder="e.g. 412895630142"
                          className="flex-1 min-h-[42px] bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-emerald-500"
                        />
                        <button
                          type="button"
                          disabled={isSubmittingUtr || isProcessing}
                          onClick={handleConfirmDirectUpiQrWithUtr}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {isSubmittingUtr ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle className="w-3.5 h-3.5" />
                          )}
                          <span>Confirm Booking</span>
                        </button>
                      </div>
                    </div>

                    {/* Exact Razorpay QR API Debug Info */}
                    <div className="w-full bg-amber-50/70 border border-amber-200/90 rounded-xl px-3 py-2 text-left flex items-start justify-between gap-2 text-[10.5px] text-amber-950">
                      <div className="min-w-0">
                        <span className="font-extrabold">Razorpay QR API Fallback Notice: </span>
                        <span className="font-mono break-all text-amber-900">
                          {fallbackUpiQr.apiDebugError}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isGeneratingQr}
                        onClick={() => handleGenerateOfficialDynamicQr(true, false)}
                        className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold text-[10px] hover:bg-amber-100 transition shrink-0 cursor-pointer inline-flex items-center gap-1"
                      >
                        <RefreshCw className={`w-3 h-3 ${isGeneratingQr ? 'animate-spin' : ''}`} />
                        <span>Retry API</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="py-6 flex flex-col items-center justify-center text-center gap-2.5">
                    <Loader2 className="w-7 h-7 animate-spin text-amber-600" />
                    <div className="text-xs font-extrabold text-slate-900">
                      Generating Instant UPI QR Code ({formatINR(payableNowAmount)})...
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Connecting to Razorpay QR API for Booking ID{' '}
                      <strong className="font-mono text-slate-800">{sessionBookingId}</strong>
                    </p>
                  </div>
                )}
              </div>
            )}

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

          {/* Visible Status / Pending Verification / Error Alert Directly Above the Pay Button */}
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
                    setErrorMessage('Payment attempt was reset. You can safely retry or verify status below.');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-300 text-[11px] font-extrabold transition shrink-0 cursor-pointer"
                >
                  Cancel / Reset
                </button>
              </div>
            )}

            {!isProcessing && pendingVerification && (
              <div className="p-3.5 bg-blue-50 border-2 border-blue-300 rounded-2xl text-blue-950 text-xs space-y-2.5 shadow-xs">
                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-extrabold text-blue-900">
                      PAYMENT PROCESSING — VERIFY STATUS ({pendingVerification.bookingId})
                    </div>
                    <div className="leading-relaxed text-blue-800">{pendingVerification.message}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isCheckingStatus}
                    onClick={handleManualStatusCheck}
                    className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-black text-xs transition flex items-center gap-1.5 cursor-pointer"
                  >
                    {isCheckingStatus ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>Verify Payment Status Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePayAndConfirm()}
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-blue-300 font-bold text-xs transition cursor-pointer"
                  >
                    Retry Payment
                  </button>
                </div>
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
                    <div className="font-extrabold text-rose-800">Payment Action Notice</div>
                    <div className="leading-relaxed">{errorMessage}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => handlePayAndConfirm()}
                    className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-extrabold text-[11px] transition flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry Payment ({formatINR(payableNowAmount)})</span>
                  </button>
                  <button
                    type="button"
                    disabled={isCheckingStatus}
                    onClick={handleManualStatusCheck}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-rose-300 font-bold text-[11px] transition flex items-center gap-1 cursor-pointer"
                  >
                    {isCheckingStatus ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <CheckCircle className="w-3 h-3 text-emerald-600" />
                    )}
                    <span>Already Paid? Verify Status</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Primary Action Button: Context-aware for QR vs Instant UPI/Card */}
          <div className="pt-1">
            <button
              type="button"
              disabled={isProcessing || isCheckingStatus || isSubmittingUtr}
              onClick={() => {
                if (selectedGatewayMethod === 'qr') {
                  if (activeDynamicQr?.status === 'active') {
                    handleManualStatusCheck();
                  } else if (fallbackUpiQr) {
                    if (fallbackUtrInput.trim().length >= 8) {
                      handleConfirmDirectUpiQrWithUtr();
                    } else {
                      handlePayAndConfirm('qr', true);
                    }
                  } else {
                    handleGenerateOfficialDynamicQr(false, false);
                  }
                } else {
                  handlePayAndConfirm();
                }
              }}
              className="w-full min-h-[52px] py-4 px-6 rounded-2xl bg-amber-400 hover:bg-amber-500 disabled:opacity-60 text-slate-950 font-black text-sm sm:text-base transition shadow-md hover:shadow-lg flex items-center justify-center gap-2 active:scale-98 cursor-pointer"
            >
              {isProcessing || isCheckingStatus || isSubmittingUtr ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-slate-950" />
                  <span>
                    {isSubmittingUtr
                      ? 'Confirming booking...'
                      : isCheckingStatus
                      ? 'Verifying payment status...'
                      : processingStatus}
                  </span>
                </>
              ) : selectedGatewayMethod === 'qr' && activeDynamicQr?.status === 'active' ? (
                <>
                  <CheckCircle className="w-5 h-5 text-slate-950" />
                  <span>I Have Paid — Verify Payment ({formatINR(payableNowAmount)})</span>
                </>
              ) : selectedGatewayMethod === 'qr' && fallbackUpiQr ? (
                fallbackUtrInput.trim().length >= 8 ? (
                  <>
                    <CheckCircle className="w-5 h-5 text-slate-950" />
                    <span>Confirm Booking with UTR ({formatINR(payableNowAmount)})</span>
                  </>
                ) : (
                  <>
                    <QrCode className="w-5 h-5 text-slate-950" />
                    <span>Pay via Razorpay Checkout ({formatINR(payableNowAmount)})</span>
                  </>
                )
              ) : selectedGatewayMethod === 'qr' ? (
                <>
                  <QrCode className="w-5 h-5 text-slate-950" />
                  <span>Generate UPI QR Code ({formatINR(payableNowAmount)})</span>
                </>
              ) : (
                <>
                  <CreditCard className="w-5 h-5 text-slate-950" />
                  <span>Pay {formatINR(payableNowAmount)} &amp; Confirm</span>
                </>
              )}
            </button>
          </div>

          <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1">
            <span className="flex items-center gap-1 font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>100% Secure Razorpay UPI, QR &amp; Card Gateway</span>
            </span>
            <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
              Instant SMS Confirmation
            </span>
          </div>

        </div>

      </div>
    </div>
  );
};
