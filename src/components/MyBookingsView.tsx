import React, { useState, useRef, useEffect } from 'react';
import {
  Car,
  Calendar,
  Clock,
  MapPin,
  FileText,
  Share2,
  Search,
  CheckCircle2,
  AlertTriangle,
  Lock,
  User,
  Download,
  Loader2,
  Smartphone,
  ShieldCheck,
  AlertCircle,
  MessageSquare,
  ArrowRight,
  RefreshCw,
  Phone,
  Navigation,
  KeyRound,
  Check,
  XCircle,
  RotateCcw,
  Ban,
  Info
} from 'lucide-react';
import { BookingRecord, CustomerUser } from '../types';
import { formatINR } from '../utils/fareCalculator';
import { CancelBookingApiResult } from '../lib/bookingDatabase';
import {
  evaluateCancellationPolicy,
  formatHoursRemainingLabel
} from '../utils/cancellationPolicy';
import {
  generateBookingInvoicePdf,
  shareBookingInvoicePdf,
  renderA4GstInvoicePreviewDataUrl,
  buildServerInvoicePdfUrl,
  computeRideBoardingPin
} from './BookingConfirmationModal';
import {
  requestServerOtp,
  verifyServerOtp,
  sanitize10DigitPhone
} from '../utils/smsService';

const CANCELLATION_REASONS = [
  'Change of travel plans',
  'Trip postponed / rescheduled',
  'Booked wrong date, time, or route',
  'Found alternative transport',
  'Other personal reason'
];

interface MyBookingsViewProps {
  currentUser: CustomerUser | null;
  bookings: BookingRecord[];
  onOpenLogin: () => void;
  onLoginSuccess?: (user: CustomerUser) => void;
  onSelectBookingForInvoice: (booking: BookingRecord) => void;
  onCancelBooking: (bookingId: string, reason?: string) => Promise<CancelBookingApiResult>;
  onNavigateToBooking: () => void;
  onTrackBookingOnMap?: (booking: BookingRecord) => void;
}

export const MyBookingsView: React.FC<MyBookingsViewProps> = ({
  currentUser,
  bookings,
  onOpenLogin,
  onLoginSuccess,
  onSelectBookingForInvoice,
  onCancelBooking,
  onNavigateToBooking,
  onTrackBookingOnMap
}) => {
  const [filterStatus, setFilterStatus] = useState<'all' | 'confirmed' | 'completed' | 'cancelled'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [cancelModalId, setCancelModalId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string>(CANCELLATION_REASONS[0]);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [cancelError, setCancelError] = useState<string>('');
  const [cancelSuccessBanner, setCancelSuccessBanner] = useState<{
    bookingId: string;
    refundAmount: number;
    refundStatus: string;
    refundRef?: string | null;
    message: string;
    eta: string;
  } | null>(null);
  const [downloadingBookingId, setDownloadingBookingId] = useState<string | null>(null);
  const [expandedPdfBookingId, setExpandedPdfBookingId] = useState<string | null>(null);
  const [billActionNotice, setBillActionNotice] = useState<{ id: string; text: string } | null>(null);

  // Inline Login States for My Rides
  const [loginName, setLoginName] = useState('');
  const [loginPhone, setLoginPhone] = useState('');
  const [loginOtp, setLoginOtp] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [loginError, setLoginError] = useState('');
  const [loginNotice, setLoginNotice] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [otpTouched, setOtpTouched] = useState(false);

  const otpInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  const getPhoneError = (rawPhone: string, force = false): string => {
    const digits = (rawPhone || '').replace(/\D/g, '');
    if (!digits) {
      return force ? 'Mobile number is required. Please enter your 10-digit mobile number.' : '';
    }
    if (!/^[6-9]/.test(digits)) {
      return 'Invalid mobile number: Indian numbers must start with 6, 7, 8, or 9.';
    }
    if (digits.length < 10 && (force || phoneTouched || digits.length >= 1)) {
      return `Incomplete mobile number (${digits.length}/10 digits). Please enter all 10 digits.`;
    }
    return '';
  };

  const getOtpError = (rawOtp: string, force = false): string => {
    const digits = (rawOtp || '').replace(/\D/g, '');
    if (!digits) {
      return force ? 'Please enter the 4-digit OTP received on your WhatsApp.' : '';
    }
    if (digits.length < 4 && (force || otpTouched || digits.length >= 1)) {
      return `Incomplete OTP (${digits.length}/4 digits). Please enter all 4 digits.`;
    }
    return '';
  };

  const handleRequestOtp = async (isResend = false) => {
    setNameTouched(true);
    setPhoneTouched(true);
    setLoginError('');

    const cleanName = loginName.trim();
    if (cleanName.length < 2) {
      setLoginError('Please enter your full name (at least 2 characters) to continue.');
      return;
    }

    const phoneErr = getPhoneError(loginPhone, true);
    const cleanPhone = sanitize10DigitPhone(loginPhone);
    if (phoneErr || cleanPhone.length !== 10) {
      setLoginError(phoneErr || 'Please enter a valid 10-digit mobile number.');
      return;
    }

    if (isSendingOtp || (isResend && resendCooldown > 0)) return;

    setIsSendingOtp(true);
    try {
      const res = await requestServerOtp(cleanPhone, {
        forceNew: isResend,
        customerName: cleanName
      });
      if (res.success && res.token) {
        setOtpToken(res.token);
        setOtpSent(true);
        if (isResend) setLoginOtp('');
        setResendCooldown(30);
        setLoginNotice(`4-Digit OTP sent to +91 ${cleanPhone} on WhatsApp. Enter it below to unlock your ride history.`);
        setTimeout(() => otpInputRef.current?.focus(), 80);
      } else {
        setLoginError(res.message || 'Unable to send OTP right now. Please try again.');
      }
    } catch {
      setLoginError('Network error while requesting OTP. Please try again.');
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyAndLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameTouched(true);
    setPhoneTouched(true);

    const cleanName = loginName.trim();
    if (cleanName.length < 2) {
      setLoginError('Please enter your full name (at least 2 characters).');
      return;
    }

    const phoneErr = getPhoneError(loginPhone, true);
    const cleanPhone = sanitize10DigitPhone(loginPhone);
    if (phoneErr || cleanPhone.length !== 10) {
      setLoginError(phoneErr || 'Please enter a valid 10-digit mobile number.');
      return;
    }

    if (!otpSent || !otpToken) {
      await handleRequestOtp(false);
      return;
    }

    setOtpTouched(true);
    const otpErr = getOtpError(loginOtp, true);
    const cleanOtp = loginOtp.replace(/\D/g, '').trim();
    if (otpErr || cleanOtp.length !== 4) {
      setLoginError(otpErr || 'Please enter the 4-digit OTP.');
      return;
    }

    setIsVerifyingOtp(true);
    setLoginError('');
    const verifyRes = await verifyServerOtp(cleanPhone, cleanOtp, otpToken);
    setIsVerifyingOtp(false);

    if (!verifyRes.success) {
      setLoginError(
        verifyRes.message ||
          verifyRes.error ||
          `Incorrect OTP entered. Please check your WhatsApp (+91 ${cleanPhone}) and try again.`
      );
      return;
    }

    const user: CustomerUser = {
      id: `CUST-${cleanPhone}`,
      name: cleanName,
      phone: cleanPhone,
      createdAt: new Date().toISOString()
    };

    try {
      localStorage.setItem('safar_user', JSON.stringify(user));
      localStorage.setItem('safar_active_session_v1', JSON.stringify(user));
    } catch {}

    if (onLoginSuccess) {
      onLoginSuccess(user);
    }
  };

  const handleDirectDownloadGstBill = async (booking: BookingRecord) => {
    setDownloadingBookingId(booking.id);
    setBillActionNotice({
      id: booking.id,
      text: `Downloading Official GST Tax Invoice PDF (${booking.id}.pdf)...`
    });
    try {
      await generateBookingInvoicePdf(booking);
    } finally {
      setTimeout(() => setDownloadingBookingId(null), 650);
    }
  };

  const filteredBookings = bookings.filter((b) => {
    const matchesFilter = filterStatus === 'all' || b.status === filterStatus;
    const matchesSearch =
      b.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.pickupCity.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.dropCity.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.customerName.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesFilter && matchesSearch;
  });

  const completedCount = bookings.filter((b) => b.status === 'completed').length;
  const activeCount = bookings.filter((b) => b.status === 'confirmed').length;
  const cancelledCount = bookings.filter((b) => b.status === 'cancelled').length;

  const cancelModalBooking = cancelModalId
    ? bookings.find((b) => b.id === cancelModalId) || null
    : null;
  const cancelPolicyPreview = cancelModalBooking
    ? evaluateCancellationPolicy(cancelModalBooking)
    : null;

  const handleOpenCancelModal = (bookingId: string) => {
    setCancelReason(CANCELLATION_REASONS[0]);
    setCancelError('');
    setIsCancelling(false);
    setCancelModalId(bookingId);
  };

  const handleConfirmCancelRide = async () => {
    if (!cancelModalId || isCancelling) return;
    setIsCancelling(true);
    setCancelError('');
    try {
      const res = await onCancelBooking(cancelModalId, cancelReason);
      setCancelSuccessBanner({
        bookingId: res.booking_id || cancelModalId,
        refundAmount: Number(res.refund?.amount ?? res.policy?.refund_amount ?? 0),
        refundStatus: String(res.refund?.status || 'CANCELLED'),
        refundRef: res.refund?.cf_refund_id || res.refund?.refund_id || null,
        message:
          res.refund?.message ||
          `Booking ${cancelModalId} has been cancelled permanently.`,
        eta:
          res.refund?.eta ||
          'UPI: Instant to 24–48 hrs · Cards / NetBanking: 3–5 business days'
      });
      setCancelModalId(null);
      setFilterStatus('cancelled');
    } catch (err: any) {
      setCancelError(
        err?.message || 'Unable to cancel booking right now. Please try again.'
      );
    } finally {
      setIsCancelling(false);
    }
  };

  const handleShareWhatsApp = async (b: BookingRecord) => {
    setDownloadingBookingId(b.id);
    setBillActionNotice({
      id: b.id,
      text: `Preparing & opening WhatsApp with Official GST Invoice PDF (${b.id}.pdf)...`
    });
    try {
      await shareBookingInvoicePdf(b);
    } finally {
      setTimeout(() => setDownloadingBookingId(null), 500);
    }
  };

  // PRIVACY & SESSION GATE: If not logged in, render Inline Mobile Login Card
  if (!currentUser) {
    const livePhoneErr = getPhoneError(loginPhone, false);
    const liveOtpErr = otpSent ? getOtpError(loginOtp, false) : '';
    const isNameInvalid = (loginName.length > 0 || nameTouched) && loginName.trim().length < 2;

    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-xl mx-auto space-y-6 shadow-xl">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-400/20 text-amber-700 flex items-center justify-center shrink-0 border border-amber-300">
            <Lock className="w-7 h-7 text-amber-600" />
          </div>
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
              <ShieldCheck className="w-3.5 h-3.5" /> Persistent Customer Session
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-slate-950">
              Login to View Your Rides &amp; GST Bills
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Enter your mobile number below to fetch your complete past &amp; upcoming ride details and download official GST Tax Invoices. Your login session stays saved automatically.
            </p>
          </div>
        </div>

        {loginError && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-start gap-2 animate-in fade-in"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{loginError}</span>
          </div>
        )}

        {loginNotice && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-start gap-2 animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{loginNotice}</span>
          </div>
        )}

        <form onSubmit={handleVerifyAndLogin} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="rides-login-name"
              className="block text-xs font-bold text-slate-700 mb-1.5"
            >
              Customer Full Name <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="rides-login-name"
                type="text"
                value={loginName}
                onBlur={() => setNameTouched(true)}
                onChange={(e) => {
                  setLoginName(e.target.value);
                  if (loginError) setLoginError('');
                }}
                placeholder="Enter your full name (e.g. Aman Sharma)"
                className={`w-full min-h-[48px] bg-slate-50 border rounded-xl pl-10 pr-4 py-3 text-slate-900 text-sm font-semibold focus:outline-none focus:bg-white transition ${
                  isNameInvalid
                    ? 'border-rose-500 bg-rose-50/40 ring-2 ring-rose-500/15'
                    : 'border-slate-300 focus:border-amber-500'
                }`}
              />
            </div>
            {isNameInvalid && (
              <p role="alert" className="mt-1 text-[11px] font-bold text-rose-600 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Please enter your valid full name (at least 2 characters).</span>
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="rides-login-phone"
              className="block text-xs font-bold text-slate-700 mb-1.5"
            >
              Registered Mobile Number (WhatsApp) <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <Smartphone className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${livePhoneErr ? 'text-rose-500' : 'text-slate-400'}`} />
              <span className="absolute left-9 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                +91
              </span>
              <input
                id="rides-login-phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={loginPhone}
                onBlur={() => setPhoneTouched(true)}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\D/g, '').slice(0, 10);
                  setLoginPhone(clean);
                  if (loginError) setLoginError('');
                  if (clean.length === 10 && !loginName.trim()) {
                    try {
                      const raw = localStorage.getItem('safar_registered_customers');
                      const list: CustomerUser[] = raw ? JSON.parse(raw) : [];
                      const found = list.find((u) => sanitize10DigitPhone(u.phone) === clean);
                      if (found?.name) setLoginName(found.name);
                    } catch {}
                  }
                }}
                placeholder="Enter 10-digit mobile number"
                aria-invalid={Boolean(livePhoneErr)}
                className={`w-full min-h-[48px] bg-slate-50 border rounded-xl pl-16 pr-4 py-3 text-slate-900 font-mono text-sm font-bold focus:outline-none focus:bg-white transition ${
                  livePhoneErr
                    ? 'border-rose-500 bg-rose-50/40 ring-2 ring-rose-500/15'
                    : 'border-slate-300 focus:border-amber-500'
                }`}
              />
            </div>

            {livePhoneErr && (
              <div
                role="alert"
                className="mt-1.5 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold flex items-start gap-1.5 animate-in fade-in"
              >
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                <span>{livePhoneErr}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => handleRequestOtp(false)}
              disabled={isSendingOtp || (otpSent && resendCooldown > 0)}
              className="mt-3 w-full min-h-[48px] flex items-center justify-between px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-600/80 text-white font-extrabold text-xs transition shadow-sm cursor-pointer disabled:cursor-not-allowed"
            >
              <span className="flex items-center gap-2">
                {isSendingOtp ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <MessageSquare className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isSendingOtp
                    ? 'Sending OTP to WhatsApp...'
                    : otpSent && resendCooldown > 0
                    ? `OTP Sent to +91 ${loginPhone} ✓`
                    : 'Get OTP on WhatsApp'}
                </span>
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black text-[11px]">
                {isSendingOtp ? (
                  'Sending...'
                ) : otpSent && resendCooldown > 0 ? (
                  `Wait ${resendCooldown}s`
                ) : (
                  <>
                    Get OTP <ArrowRight className="w-3 h-3" />
                  </>
                )}
              </span>
            </button>
          </div>

          {otpSent && (
            <div className="p-4 rounded-2xl bg-slate-50 border-2 border-emerald-300 space-y-3 animate-in fade-in">
              <div className="flex items-center justify-between">
                <label htmlFor="rides-login-otp" className="text-xs font-extrabold text-slate-900">
                  Enter 4-Digit WhatsApp OTP <span className="text-rose-600">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => handleRequestOtp(true)}
                  disabled={resendCooldown > 0 || isSendingOtp}
                  className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 disabled:text-slate-400 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isSendingOtp ? 'animate-spin' : ''}`} />
                  <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}</span>
                </button>
              </div>

              <input
                ref={otpInputRef}
                id="rides-login-otp"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={loginOtp}
                onBlur={() => setOtpTouched(true)}
                onChange={(e) => {
                  setLoginOtp(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (loginError) setLoginError('');
                }}
                placeholder="Enter 4-Digit OTP"
                className={`w-full min-h-[50px] bg-white border-2 rounded-xl px-4 py-3 text-center text-xl tracking-[0.35em] font-mono font-extrabold text-slate-900 focus:outline-none placeholder:text-xs placeholder:tracking-normal placeholder:font-sans transition ${
                  liveOtpErr
                    ? 'border-rose-500 bg-rose-50/40 ring-2 ring-rose-500/15'
                    : 'border-emerald-400 focus:border-emerald-600'
                }`}
              />

              {liveOtpErr && (
                <p role="alert" className="text-[11px] font-bold text-rose-600 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{liveOtpErr}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={isVerifyingOtp}
                className="w-full min-h-[50px] py-3.5 px-5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-sm transition flex items-center justify-center gap-2 shadow-md cursor-pointer"
              >
                {isVerifyingOtp ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-slate-950" />
                    <span>Verifying &amp; Loading Ride History...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-slate-950" />
                    <span>Verify OTP &amp; View My Rides</span>
                  </>
                )}
              </button>
            </div>
          )}
        </form>

        <div className="pt-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span>Prefer popup login?</span>
          <button
            type="button"
            onClick={onOpenLogin}
            className="font-bold text-amber-700 hover:underline cursor-pointer"
          >
            Open Full Login Modal →
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Soft-Dark Slate-Navy Customer Account & Ride Summary Banner */}
      <div className="bg-gradient-to-br from-[#23324D] via-[#2B3D5C] to-[#344A6E] text-white border border-slate-600/40 rounded-3xl p-5 sm:p-6 shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 font-black text-lg flex items-center justify-center shrink-0 shadow-sm ring-2 ring-white/15">
            {currentUser.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className="text-lg sm:text-xl font-black text-white tracking-tight">
                {currentUser.name}&apos;s Rides &amp; GST Bills
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                <span>Verified · +91 {currentUser.phone}</span>
              </span>
            </div>
            <p className="text-xs text-slate-200/90 mt-1">
              Track active cab bookings, chauffeur details, boarding PINs, and download official GST Tax Invoices anytime.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
          <div className="bg-white/10 border border-white/15 rounded-2xl px-3 py-2.5 text-center backdrop-blur-xs">
            <div className="text-base sm:text-lg font-black text-white tabular-nums">{bookings.length}</div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-200">Total Rides</div>
          </div>
          <div className="bg-emerald-400/15 border border-emerald-300/30 rounded-2xl px-3 py-2.5 text-center backdrop-blur-xs">
            <div className="text-base sm:text-lg font-black text-emerald-200 tabular-nums">{completedCount}</div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-200/90">Completed</div>
          </div>
          <div className="bg-amber-400/15 border border-amber-300/30 rounded-2xl px-3 py-2.5 text-center backdrop-blur-xs">
            <div className="text-base sm:text-lg font-black text-amber-300 tabular-nums">{activeCount}</div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-amber-200/90">Upcoming</div>
          </div>
          <div className="bg-rose-400/15 border border-rose-300/30 rounded-2xl px-3 py-2.5 text-center backdrop-blur-xs">
            <div className="text-base sm:text-lg font-black text-rose-200 tabular-nums">{cancelledCount}</div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-rose-200/90">Cancelled</div>
          </div>
        </div>
      </div>

      {/* Cancellation & Refund Confirmation Banner */}
      {cancelSuccessBanner && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-950 shadow-xs space-y-2 animate-in fade-in">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <RotateCcw className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-black text-sm text-emerald-950">
                  Booking {cancelSuccessBanner.bookingId} Cancelled
                  {cancelSuccessBanner.refundAmount > 0
                    ? ` · Refund of ${formatINR(cancelSuccessBanner.refundAmount)} ${
                        cancelSuccessBanner.refundStatus === 'PROCESSED'
                          ? 'Processed'
                          : cancelSuccessBanner.refundStatus === 'INITIATED'
                          ? 'Initiated via Cashfree'
                          : 'Queued (24–48 hrs)'
                      }`
                    : ''}
                </div>
                <p className="text-emerald-900 font-medium leading-relaxed">
                  {cancelSuccessBanner.message}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-bold text-emerald-800 pt-0.5">
                  {cancelSuccessBanner.refundRef && (
                    <span>Refund Ref: {cancelSuccessBanner.refundRef}</span>
                  )}
                  <span>Timeline: {cancelSuccessBanner.eta}</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCancelSuccessBanner(null)}
              className="text-xs font-extrabold text-emerald-800 hover:text-emerald-950 px-2 py-1 rounded-lg hover:bg-emerald-100 cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Light-Theme Segmented Filter Tabs & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100/90 p-1 rounded-xl">
          {[
            { id: 'all' as const, label: `All Rides (${bookings.length})` },
            { id: 'completed' as const, label: `Completed (${completedCount})` },
            { id: 'confirmed' as const, label: `Upcoming (${activeCount})` },
            { id: 'cancelled' as const, label: `Cancelled (${cancelledCount})` }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                filterStatus === tab.id
                  ? tab.id === 'cancelled'
                    ? 'bg-rose-600 text-white shadow-xs border border-rose-600'
                    : 'bg-white text-slate-950 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 sm:max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Booking ID or City..."
            aria-label="Search rides by Booking ID or City"
            className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3.5 py-2 text-xs text-slate-900 font-semibold placeholder-slate-400 focus:outline-none focus:border-sky-500 focus:bg-white"
          />
        </div>
      </div>

      {/* Bookings List */}
      {filteredBookings.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-3xl p-10 text-center space-y-4 shadow-xs">
          <div className="w-16 h-16 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto border border-slate-200">
            <Car className="w-8 h-8" />
          </div>
          <div className="max-w-sm mx-auto">
            <h3 className="text-base font-black text-slate-900">No Matching Rides Found</h3>
            <p className="text-xs text-slate-600 mt-1">
              {bookings.length === 0
                ? `No rides found for +91 ${currentUser.phone}. Book your outstation or local cab now!`
                : 'No rides matched your selected filter or search query.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateToBooking}
            className="min-h-[46px] px-6 py-3 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs transition shadow-sm cursor-pointer"
          >
            Book a Cab Now →
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredBookings.map((b) => {
            const isCompleted = b.status === 'completed';
            const isCancelled = b.status === 'cancelled';
            const isDownloading = downloadingBookingId === b.id;
            const safeTotalFare = Math.max(0, Math.round(Number(b.totalFare || 0)));
            const safeAdvancePaid = Math.min(
              safeTotalFare,
              Math.max(0, Math.round(Number(b.advancePaid || 0)))
            );
            const safeBalanceDue =
              isCompleted || isCancelled ? 0 : Math.max(0, safeTotalFare - safeAdvancePaid);
            const hasValidDistance = Number(b.distanceKm || 0) > 1;
            const gstAmount = b.gstAmount ?? Math.round((b.baseFare || safeTotalFare) * 0.05);
            const rawTolls = b.tollsAndTaxes || 0;
            const highwayToll =
              b.highwayToll !== undefined
                ? b.highwayToll
                : rawTolls > 0
                ? Math.round(rawTolls * 0.55)
                : 0;
            const himachalEntryFee = Math.max(
              0,
              Number(b.himachalEntryFee ?? b.fareSnapshot?.himachalEntryFee ?? 0)
            );
            const statePermitTax =
              b.statePermitTax !== undefined
                ? b.statePermitTax
                : Math.max(0, rawTolls - highwayToll - himachalEntryFee);
            const hillStationCharge = b.hillStationCharge || 0;
            const parkingCharge = b.parkingCharge || 0;
            const extraKmDriven = b.extraKmDriven || 0;
            const extraKmCharge = b.extraKmCharge || 0;
            const extraTollCharges = b.extraTollCharges || 0;
            const otherSurcharges = b.otherSurcharges || 0;
            const tripDays = Math.max(1, b.tripDays || 1);
            let driverAllowance = b.driverAllowance || 0;
            let baseFareAmount =
              b.baseFare ||
              Math.max(
                0,
                safeTotalFare -
                  gstAmount -
                  rawTolls -
                  parkingCharge -
                  driverAllowance -
                  hillStationCharge -
                  extraKmCharge -
                  extraTollCharges -
                  otherSurcharges
              );
            if (driverAllowance === 0 && baseFareAmount > 600 && b.tripType !== 'local') {
              const separatedBata = 260 * tripDays;
              if (baseFareAmount > separatedBata + 300) {
                driverAllowance = separatedBata;
                baseFareAmount -= separatedBata;
              }
            }
            const cleanIdSuffix = b.id.replace(/^SIC-?/i, '');
            const documentRefNumber = isCompleted ? `INV-SIC${cleanIdSuffix}` : `VCR-SIC${cleanIdSuffix}`;
            const boardingPin = computeRideBoardingPin(b.id);
            const isDriverAssigned = Boolean(b.driverName);
            const computedRefundAmt =
              b.refundAmount !== undefined
                ? Math.max(0, Math.round(Number(b.refundAmount)))
                : safeAdvancePaid;
            const paymentStatusLabel = isCancelled
              ? computedRefundAmt > 0
                ? b.refundStatus === 'PROCESSED' || b.paymentStatus === 'REFUNDED'
                  ? `Refunded · ${formatINR(computedRefundAmt)}`
                  : b.refundStatus === 'INITIATED' || b.paymentStatus === 'REFUND_INITIATED'
                  ? `Cashfree Refund Initiated · ${formatINR(computedRefundAmt)}`
                  : `Refund Queued (24–48h) · ${formatINR(computedRefundAmt)}`
                : 'Cancelled'
              : isCompleted || (safeBalanceDue === 0 && safeAdvancePaid > 0)
              ? `Paid in Full · ${formatINR(safeTotalFare)}`
              : safeAdvancePaid > 0
              ? `Advance Paid · ${formatINR(safeAdvancePaid)} · Balance ${formatINR(safeBalanceDue)}`
              : 'Payment Pending';

            return (
              <div
                key={b.id}
                className={`bg-white border rounded-3xl p-5 sm:p-6 transition shadow-xs space-y-4 ${
                  isCancelled
                    ? 'border-rose-200/90 bg-rose-50/15'
                    : 'border-slate-200/90 hover:border-sky-300'
                }`}
              >
                {/* Clean Light Header Row: Booking ID, Metadata & Single Crisp Status */}
                <div className="flex flex-wrap items-start sm:items-center justify-between gap-2.5 border-b border-slate-100 pb-3.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm sm:text-base font-black text-slate-950 font-mono tabular-nums">
                        {b.id}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-xs font-mono font-bold text-slate-600">
                        {documentRefNumber}
                      </span>
                      {b.status === 'confirmed' && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg font-mono tabular-nums">
                            <KeyRound className="w-3 h-3 text-amber-700" />
                            <span>PIN {boardingPin}</span>
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs font-medium text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{b.pickupDate} · {b.pickupTime}</span>
                      <span className="text-slate-300">·</span>
                      <span
                        className={
                          isCancelled
                            ? 'text-rose-700 font-bold'
                            : isCompleted || (safeBalanceDue === 0 && safeAdvancePaid > 0)
                            ? 'text-emerald-700 font-bold'
                            : 'text-sky-800 font-semibold'
                        }
                      >
                        {paymentStatusLabel}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {b.status === 'completed' && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 rounded-xl font-extrabold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Completed · GST Invoice Ready</span>
                      </span>
                    )}
                    {b.status === 'confirmed' && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] bg-sky-50 text-sky-900 border border-sky-200 px-3 py-1 rounded-xl font-extrabold">
                        <Clock className="w-3.5 h-3.5 text-sky-600" />
                        <span>Confirmed · Upcoming</span>
                      </span>
                    )}
                    {b.status === 'cancelled' && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] bg-rose-50 text-rose-700 border border-rose-200 px-3 py-1 rounded-xl font-extrabold">
                        <XCircle className="w-3.5 h-3.5 text-rose-600" />
                        <span>Cancelled</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Live 4-Stage Booking Progress Bar for Active Confirmed Rides */}
                {b.status === 'confirmed' && (
                  <div className="bg-slate-50/90 border border-slate-200/90 rounded-2xl px-3.5 py-3">
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { label: 'Confirmed', done: true, active: false },
                        { label: 'Driver Assigned', done: isDriverAssigned, active: !isDriverAssigned },
                        { label: 'Pickup Ready', done: false, active: isDriverAssigned },
                        { label: 'Completed', done: false, active: false }
                      ].map((step, idx) => (
                        <div key={step.label} className="flex flex-col items-center">
                          <span
                            className={`w-6 h-6 rounded-full text-[11px] font-black flex items-center justify-center border ${
                              step.done
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : step.active
                                ? 'bg-amber-400 text-slate-950 border-amber-500'
                                : 'bg-white text-slate-400 border-slate-300'
                            }`}
                          >
                            {step.done ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : idx + 1}
                          </span>
                          <span
                            className={`mt-1 text-[10px] sm:text-[11px] font-bold leading-tight ${
                              step.done || step.active ? 'text-slate-900' : 'text-slate-500'
                            }`}
                          >
                            {step.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Middle Row: Pickup & Drop Locations, Schedule, Chauffeur & Detailed Fare Breakdown */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center text-xs">
                  {/* Route & Vehicle Details */}
                  <div className="lg:col-span-5 space-y-2">
                    <div className="flex items-center gap-2 text-sm sm:text-base font-black text-slate-950">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                      <span>{b.pickupCity}</span>
                      <span className="text-slate-400">→</span>
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                      <span>{b.dropCity}</span>
                    </div>
                    <div className="text-xs text-slate-600 space-y-1 pl-4">
                      <div>
                        <strong className="text-slate-800">Pickup Location:</strong>{' '}
                        {b.pickupAddress || b.pickupCity}
                      </div>
                      <div>
                        <strong className="text-slate-800">Drop Location:</strong>{' '}
                        {b.dropAddress || b.dropCity}
                      </div>
                      <div>
                        <strong className="text-slate-800">Vehicle:</strong>{' '}
                        <span className="font-bold text-slate-900">{b.cabName}</span> (
                        {b.tripType === 'roundtrip'
                          ? `ROUND TRIP • ${tripDays === 1 ? 'SAME DAY 1D' : `${tripDays} DAYS`}`
                          : b.tripType.toUpperCase()}
                        )
                      </div>
                    </div>
                  </div>

                  {/* Schedule & Chauffeur Info */}
                  <div className="lg:col-span-3 space-y-1.5 lg:border-l lg:border-slate-200 lg:pl-4">
                    <div className="flex items-center gap-2 text-slate-800 font-bold">
                      <Calendar className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Ride Date: {b.pickupDate}</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-800 font-bold">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Pickup Time: {b.pickupTime}</span>
                    </div>
                    {hasValidDistance && (
                      <div className="text-xs text-slate-600 font-semibold">
                        Billed Distance:{' '}
                        <strong className="text-slate-900">
                          {b.distanceKm} KM
                          {b.actualOdometerKm && b.actualOdometerKm > b.distanceKm
                            ? ` (Actual Odometer: ${b.actualOdometerKm} KM)`
                            : ''}
                        </strong>
                      </div>
                    )}
                    {b.driverName && !isCancelled && (
                      <div className="pt-1 text-[11px] text-emerald-800 font-bold flex items-center gap-1">
                        <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                        <span>
                          Driver: {b.driverName} ({b.driverVehicleNo || 'Verified Cab'})
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Itemized Fare Breakup Box */}
                  <div className="lg:col-span-4 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-1.5">
                    <div className="flex justify-between items-center text-slate-600">
                      <span>{hasValidDistance ? `Base Cab Fare (${b.distanceKm} KM):` : 'Base Cab Fare:'}</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatINR(baseFareAmount)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-slate-600">
                      <span>Driver Allowance ({tripDays === 1 ? '1 Day' : `${tripDays} Days`}):</span>
                      <span className="font-mono font-bold text-emerald-700">
                        {formatINR(driverAllowance)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-slate-600">
                      <span>Highway FASTag Toll Tax:</span>
                      <span className="font-mono font-bold text-amber-800">
                        {highwayToll > 0 ? formatINR(highwayToll) : 'Extra (As Per Actuals)'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-slate-600">
                      <span>State Tax &amp; Entry Charges:</span>
                      <span className={`font-mono font-bold ${statePermitTax > 0 ? 'text-emerald-700' : 'text-slate-700'}`}>
                        {statePermitTax > 0 ? `${formatINR(statePermitTax)} (Included)` : '₹0'}
                      </span>
                    </div>
                    {himachalEntryFee > 0 && (
                      <div className="flex justify-between items-center text-slate-600">
                        <span>Himachal Entry Parchi (Border Fee):</span>
                        <span className="font-mono font-bold text-emerald-700">
                          {formatINR(himachalEntryFee)} (Included)
                        </span>
                      </div>
                    )}
                    {parkingCharge > 0 && (
                      <div className="flex justify-between items-center text-slate-600">
                        <span>Parking Charges:</span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatINR(parkingCharge)}
                        </span>
                      </div>
                    )}
                    {hillStationCharge > 0 && (
                      <div className="flex justify-between items-center text-slate-600">
                        <span>Hill Station Charge:</span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatINR(hillStationCharge)}
                        </span>
                      </div>
                    )}
                    {extraKmCharge > 0 && (
                      <div className="flex justify-between items-center text-amber-900 font-semibold">
                        <span>Extra KM Charge ({extraKmDriven} KM):</span>
                        <span className="font-mono font-bold">+{formatINR(extraKmCharge)}</span>
                      </div>
                    )}
                    {extraTollCharges > 0 && (
                      <div className="flex justify-between items-center text-amber-900 font-semibold">
                        <span>Extra Highway Toll Charges:</span>
                        <span className="font-mono font-bold">+{formatINR(extraTollCharges)}</span>
                      </div>
                    )}
                    {otherSurcharges > 0 && (
                      <div className="flex justify-between items-center text-amber-900 font-semibold">
                        <span>Other Post-Trip Surcharges:</span>
                        <span className="font-mono font-bold">+{formatINR(otherSurcharges)}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center text-slate-600">
                      <span>GST Tax (5% SAC 996412):</span>
                      <span className="font-mono font-bold text-slate-900">{formatINR(gstAmount)}</span>
                    </div>
                    <div className="flex justify-between items-center border-t border-slate-200 pt-1.5">
                      <span className="font-extrabold text-slate-950">
                        {isCompleted
                          ? 'Final GST Invoice Total:'
                          : isCancelled
                          ? 'Original Trip Fare:'
                          : 'Total Trip Fare:'}
                      </span>
                      <span className="text-sm font-black font-mono text-slate-950">{formatINR(safeTotalFare)}</span>
                    </div>
                    <div className="flex justify-between items-center text-[11px] pt-0.5">
                      <span className="text-emerald-700 font-bold">
                        {isCompleted
                          ? `Paid in Full: ${formatINR(safeTotalFare)}`
                          : `Advance Paid: ${formatINR(safeAdvancePaid)}`}
                      </span>
                      <span className={`font-bold ${isCancelled ? 'text-rose-700' : 'text-amber-800'}`}>
                        {isCompleted
                          ? 'Balance: ₹0 (Settled)'
                          : isCancelled
                          ? `Refund: ${formatINR(computedRefundAmt)}`
                          : `Balance: ${formatINR(safeBalanceDue)}`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cancelled Ride Refund Status Card OR Live Driver & Cab Assignment Card */}
                {isCancelled ? (
                  <div className="p-4 rounded-2xl bg-rose-50/70 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-rose-700">
                          <Ban className="w-3.5 h-3.5" />
                          <span>Ride Cancelled</span>
                        </span>
                        {computedRefundAmt > 0 && (
                          <span
                            className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border ${
                              b.refundStatus === 'PROCESSED' || b.paymentStatus === 'REFUNDED'
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : 'bg-amber-100 text-amber-900 border-amber-300'
                            }`}
                          >
                            {b.refundStatus === 'PROCESSED' || b.paymentStatus === 'REFUNDED'
                              ? 'Refund Credited'
                              : b.refundStatus === 'INITIATED' || b.paymentStatus === 'REFUND_INITIATED'
                              ? 'Cashfree Refund Initiated'
                              : 'Refund Queued (24–48 hrs)'}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-800 font-semibold">
                        {b.refundMessage ||
                          (computedRefundAmt > 0
                            ? `Refund of ${formatINR(computedRefundAmt)} will be credited to your original UPI / Bank / Card via Cashfree within 24–48 hours (UPI) or 3–5 business days (Cards).`
                            : 'Booking cancelled. No pending balance payable.')}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-medium">
                        {b.cancellationReason && (
                          <span>
                            <strong className="text-slate-800">Reason:</strong> {b.cancellationReason}
                          </span>
                        )}
                        {b.cancellationFee !== undefined && b.cancellationFee > 0 && (
                          <span>
                            <strong className="text-slate-800">Cancellation Fee:</strong>{' '}
                            {formatINR(b.cancellationFee)}
                          </span>
                        )}
                        {(b.cfRefundId || b.refundId) && (
                          <span className="font-mono">
                            <strong className="text-slate-800 font-sans">Refund Ref:</strong>{' '}
                            {b.cfRefundId || b.refundId}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href="tel:+919570571516"
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-extrabold text-xs flex items-center gap-1.5 transition"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Refund Helpdesk</span>
                      </a>
                    </div>
                  </div>
                ) : (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  {b.driverName ? (
                    <>
                      <div className="space-y-1">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                          Live Chauffeur &amp; Cab Assignment Confirmed ✓
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                          <div>
                            <span className="text-slate-500 font-semibold">Driver Name:</span>{' '}
                            <strong className="text-slate-950 font-black">{b.driverName}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500 font-semibold">Driver Contact:</span>{' '}
                            <strong className="text-emerald-800 font-mono font-black">
                              +91 {b.driverPhone || '9570571516'}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500 font-semibold">Vehicle Model:</span>{' '}
                            <strong className="text-slate-900 font-bold">
                              {b.driverVehicleModel || b.cabName}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500 font-semibold">Vehicle Number Plate:</span>{' '}
                            <strong className="text-slate-950 font-mono font-black bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded">
                              {b.driverVehicleNo || 'DL 1Z C 4829'}
                            </strong>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {onTrackBookingOnMap && (
                          <button
                            type="button"
                            onClick={() => onTrackBookingOnMap(b)}
                            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                          >
                            <Navigation className="w-3.5 h-3.5 text-slate-950" />
                            <span>Live Map Tracking</span>
                          </button>
                        )}
                        {b.driverPhone && (
                          <a
                            href={`tel:+91${b.driverPhone.replace(/\D/g, '').slice(-10)}`}
                            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center gap-1.5 transition"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>Call Driver</span>
                          </a>
                        )}
                        <a
                          href="tel:+919570571516"
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-extrabold text-xs flex items-center gap-1.5 transition"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>24x7 Support</span>
                        </a>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="space-y-0.5">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-700">
                          Chauffeur &amp; Cab Assignment Status
                        </div>
                        <div className="font-bold text-slate-800">
                          Verified chauffeur &amp; commercial cab number are shared 2–3 hrs before pickup via WhatsApp &amp; SMS.
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
                        {onTrackBookingOnMap && (
                          <button
                            type="button"
                            onClick={() => onTrackBookingOnMap(b)}
                            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                          >
                            <Navigation className="w-3.5 h-3.5 text-slate-950" />
                            <span>Live Map Tracking</span>
                          </button>
                        )}
                        <a
                          href="tel:+919570571516"
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-extrabold text-xs flex items-center gap-1.5 transition shrink-0"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>24x7 Helpline (+91 9570571516)</span>
                        </a>
                      </div>
                    </>
                  )}
                </div>
                )}

                {/* Inline A4 Final GST Invoice PDF Sheet Preview (ONLY when COMPLETED) */}
                {isCompleted && expandedPdfBookingId === b.id && (
                  <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-100 border-2 border-slate-300 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#0F2958] uppercase tracking-wider">
                        {`📄 Official A4 Final GST Tax Invoice Preview (${b.id}.pdf)`}
                      </span>
                      <div className="flex items-center gap-2">
                        <a
                          href={buildServerInvoicePdfUrl(b, 'inline')}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold text-[11px]"
                        >
                          Open Full PDF ↗
                        </a>
                        <button
                          type="button"
                          onClick={() => setExpandedPdfBookingId(null)}
                          className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-[11px] cursor-pointer"
                        >
                          Hide Preview
                        </button>
                      </div>
                    </div>
                    <div className="rounded-xl overflow-hidden border border-slate-300 bg-white shadow-sm">
                      <img
                        src={renderA4GstInvoicePreviewDataUrl(b)}
                        alt={`Official Document ${b.id}`}
                        className="w-full h-auto block"
                      />
                    </div>
                  </div>
                )}

                {billActionNotice && billActionNotice.id === b.id && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{billActionNotice.text}</span>
                  </div>
                )}

                {/* Bottom Action Buttons: Booking Confirmed Summary vs Final Tax Invoice (Unlocked only when COMPLETED) */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (isCompleted) {
                          setExpandedPdfBookingId((prev) => (prev === b.id ? null : b.id));
                        }
                        onSelectBookingForInvoice(b);
                      }}
                      className="min-h-[46px] flex items-center gap-2 text-white bg-sky-700 hover:bg-sky-800 px-4 py-2.5 rounded-xl font-black text-xs transition shadow-2xs cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-white shrink-0" />
                      <span>
                        {isCompleted
                          ? 'View Final Tax Invoice'
                          : 'View Ride Details & Voucher'}
                      </span>
                    </button>

                    {isCompleted && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDirectDownloadGstBill(b)}
                          disabled={isDownloading}
                          className="min-h-[46px] px-4 py-2.5 rounded-xl font-black text-xs transition flex items-center gap-2 shadow-sm cursor-pointer active:scale-98 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          {isDownloading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                              <span>Generating PDF...</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-4 h-4 shrink-0" />
                              <span>Download Final Tax Invoice (PDF)</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleShareWhatsApp(b)}
                          disabled={isDownloading}
                          className="min-h-[46px] flex items-center gap-2 text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3.5 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer"
                        >
                          <Share2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Share Final Tax Invoice on WhatsApp</span>
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isCompleted && b.status === 'confirmed' && (
                      <span className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>Final Tax Invoice unlocks after Ride is marked COMPLETED</span>
                      </span>
                    )}
                    {b.status === 'confirmed' && (
                      <button
                        type="button"
                        onClick={() => handleOpenCancelModal(b.id)}
                        className="min-h-[42px] px-3 py-2 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-xl font-bold transition cursor-pointer"
                      >
                        Cancel Booking
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Enterprise Cancellation & 6-Hour Cashfree Refund Modal */}
      {cancelModalId && cancelModalBooking && cancelPolicyPreview && (
        <div
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[10060] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isCancelling) {
              setCancelModalId(null);
            }
          }}
        >
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl my-auto">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 border border-rose-200">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-base font-black text-slate-950">Cancel Cab Booking</h4>
                  <span className="text-[11px] font-mono font-black px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                    {cancelModalBooking.id}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5 font-medium">
                  {cancelModalBooking.pickupCity} → {cancelModalBooking.dropCity} ·{' '}
                  {cancelModalBooking.pickupDate} {cancelModalBooking.pickupTime}
                </p>
              </div>
            </div>

            {/* 6-Hour Refund Eligibility Policy Box */}
            <div
              className={`p-3.5 rounded-2xl border text-xs space-y-2 ${
                cancelPolicyPreview.eligibleFullRefund
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-black">{cancelPolicyPreview.policyTitle}</span>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-white/80 border border-black/10 shrink-0">
                  {formatHoursRemainingLabel(cancelPolicyPreview.hoursUntilPickup)}
                </span>
              </div>
              <p className="leading-relaxed font-medium opacity-90">
                {cancelPolicyPreview.policySummary}
              </p>

              <div className="bg-white/90 rounded-xl p-2.5 border border-black/10 space-y-1 font-semibold">
                <div className="flex justify-between text-slate-600">
                  <span>Amount Paid Online:</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatINR(cancelPolicyPreview.advancePaid)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Cancellation Fee:</span>
                  <span className="font-mono font-bold text-rose-700">
                    {cancelPolicyPreview.cancellationFee > 0
                      ? `-${formatINR(cancelPolicyPreview.cancellationFee)}`
                      : '₹0 (Free)'}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-1 text-slate-950 font-black">
                  <span>Refund to Original Source:</span>
                  <span className="font-mono text-emerald-700 text-sm">
                    {formatINR(cancelPolicyPreview.refundAmount)}
                  </span>
                </div>
              </div>
            </div>

            {/* How Cashfree Refund Works */}
            {cancelPolicyPreview.refundAmount > 0 && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-950 flex items-start gap-2">
                <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5 leading-relaxed">
                  <div className="font-extrabold">Automatic Cashfree Refund Process</div>
                  <div>
                    Refund is sent directly back to your original UPI / GPay / PhonePe / Bank / Card — no bank details needed.{' '}
                    <strong>{cancelPolicyPreview.refundTimeline}</strong>.
                  </div>
                </div>
              </div>
            )}

            {/* Reason Selector */}
            <div className="space-y-1.5">
              <label
                htmlFor="cancel-reason-select"
                className="block text-xs font-bold text-slate-700"
              >
                Reason for Cancellation
              </label>
              <select
                id="cancel-reason-select"
                value={cancelReason}
                disabled={isCancelling}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full min-h-[44px] bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:border-rose-500 focus:bg-white"
              >
                {CANCELLATION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            {cancelError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{cancelError}</span>
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                disabled={isCancelling}
                onClick={() => setCancelModalId(null)}
                className="flex-1 min-h-[46px] py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Keep Booking
              </button>
              <button
                type="button"
                disabled={isCancelling}
                onClick={handleConfirmCancelRide}
                className="flex-1 min-h-[46px] py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isCancelling ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Cancelling...</span>
                  </>
                ) : (
                  <span>
                    {cancelPolicyPreview.refundAmount > 0
                      ? `Cancel & Refund ${formatINR(cancelPolicyPreview.refundAmount)}`
                      : 'Yes, Cancel Ride'}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
