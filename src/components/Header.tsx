import React, { useState, useEffect } from 'react';
import {
  Car,
  Phone,
  MessageSquare,
  Clock,
  Shield,
  Menu,
  X,
  User,
  MapPin,
  Info,
  HelpCircle,
  Mail,
  CheckCircle2,
  LogOut,
  ChevronRight
} from 'lucide-react';
import { CustomerUser } from '../types';
import { buildWhatsAppSchemeUrl, triggerWhatsAppDeepLink } from '../utils/whatsapp';
import { SAFAR_CONTACT_INFO } from '../constants/contactInfo';
import { PWAInstallButton } from './PWAInstallButton';
import { motion } from 'motion/react';

export type NavTabId = 'booking' | 'routes' | 'rides' | 'about' | 'help';

interface HeaderProps {
  currentUser: CustomerUser | null;
  onOpenLogin: () => void;
  onLogout: () => void;
  onNavigateTab: (tab: NavTabId) => void;
  activeNavTab: NavTabId;
  onOpenAdmin?: () => void;
  onOpenAdminMappingConsole?: () => void;
  onOpenDriverPartner?: () => void;
  onOpenLegalPolicy?: (tab: 'privacy' | 'terms' | 'refund' | 'contact' | 'delete-account') => void;
}

const TAB_HEADER_META: Record<
  NavTabId,
  { badge: string; title: string; subtitle: string }
> = {
  booking: {
    badge: 'A1 Cab Services • All India Outstation & Local',
    title: 'Outstation & Local Cabs with Guaranteed Low Fares',
    subtitle: 'Verified AC Sedans, Ertiga SUV & Innova Crysta • Pay 20% Advance'
  },
  routes: {
    badge: '150+ Fixed-Fare Intercity Corridors',
    title: 'Popular One-Way & Outstation Highway Routes',
    subtitle: 'Instant fixed fares with zero return charges across North & Pan India'
  },
  rides: {
    badge: 'Verified Customer Portal & Billing',
    title: 'My Rides & Official GST Tax Invoices',
    subtitle: 'View complete past & upcoming trip details and download GST bills'
  },
  about: {
    badge: 'All India Tourist Permit (AITP) Fleet',
    title: 'About Safarindiacabs & Transparent Fare Rules',
    subtitle: 'Trusted highway chauffeurs, zero hidden charges & 24/7 trip support'
  },
  help: {
    badge: '24×7 Customer Care & Dispatch Desk',
    title: 'Help, Support Center & Legal Policies',
    subtitle: 'Instant assistance via Call (+91 9570571516), WhatsApp & Email'
  }
};

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  onOpenLogin,
  onLogout,
  onNavigateTab,
  activeNavTab,
  onOpenLegalPolicy
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Close drawer on Escape key
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const handleNavClick = (tab: NavTabId) => {
    onNavigateTab(tab);
    setMobileMenuOpen(false);
  };

  const whatsappHref = buildWhatsAppSchemeUrl(SAFAR_CONTACT_INFO.whatsappRaw);
  const currentTabMeta = TAB_HEADER_META[activeNavTab] || TAB_HEADER_META.booking;

  const navItems: Array<{
    id: NavTabId;
    label: string;
    mobileLabel: string;
    subText: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'booking',
      label: 'Book Cab',
      mobileLabel: 'Book Outstation / Local Cab',
      subText: 'One-Way, Round Trip, Local & Airport',
      icon: Car
    },
    {
      id: 'routes',
      label: 'Routes',
      mobileLabel: 'Popular Intercity Routes',
      subText: '150+ Fixed-Fare Highway Routes',
      icon: MapPin
    },
    {
      id: 'rides',
      label: 'My Rides',
      mobileLabel: 'My Rides & GST Invoices',
      subText: 'View Past Rides, Driver Info & GST Bills',
      icon: Clock
    },
    {
      id: 'about',
      label: 'About',
      mobileLabel: 'About Company & Fleet',
      subText: 'Why Choose Safarindiacabs & Fare Rules',
      icon: Info
    },
    {
      id: 'help',
      label: 'Help',
      mobileLabel: '24/7 Help & Support Center',
      subText: 'Call, WhatsApp, Email, FAQs & Policies',
      icon: HelpCircle
    }
  ];

  return (
    <>
      <header className="safar-dark-header fixed top-0 inset-x-0 w-full z-[1000] bg-white/95 backdrop-blur-md text-slate-900 border-b border-sky-200/80 shadow-[0_2px_12px_rgba(14,116,144,0.06)]">
        {/* Compact Sleek Top Row: Menu + Brand Logo + Desktop Nav + Helpline & Login */}
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-1.5 sm:gap-2.5 h-[54px] sm:h-[58px]">
            {/* Zone 1: Menu Button + Compact Brand Lockup */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 shrink">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className={`min-w-[40px] min-h-[40px] w-10 h-10 rounded-xl border flex items-center justify-center transition active:scale-95 shrink-0 cursor-pointer ${
                  mobileMenuOpen
                    ? 'bg-sky-700 text-white border-sky-700 shadow-xs'
                    : 'bg-sky-50/90 hover:bg-sky-100 text-slate-800 border-sky-200/90'
                }`}
                aria-label="Open navigation menu"
                aria-expanded={mobileMenuOpen}
                title="Menu"
              >
                {mobileMenuOpen ? <X className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.5]" /> : <Menu className="w-4 h-4 sm:w-5 sm:h-5" />}
              </button>

              <button
                type="button"
                onClick={() => handleNavClick('booking')}
                className="flex items-center gap-1.5 sm:gap-2 text-left transition-transform active:scale-98 whitespace-nowrap min-w-0 cursor-pointer py-0.5"
              >
                <img
                  src="/assets/aistudio/logo-96.webp"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = '1';
                      img.src = 'https://safarindiacabs.com/assets/aistudio/logo-96.webp';
                    }
                  }}
                  alt="Safarindiacabs Logo"
                  width={36}
                  height={36}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-contain bg-white border border-sky-200/80 p-0.5 shrink-0 shadow-2xs"
                />
                <div className="min-w-0">
                  <span className="font-black tracking-tight text-[14px] sm:text-lg leading-none block">
                    <span className="text-slate-900">Safar</span>
                    <span className="text-amber-600">india</span>
                    <span className="text-sky-700">cabs</span>
                  </span>
                  <span className="text-[8.5px] sm:text-[10px] font-bold text-sky-800/75 tracking-wider uppercase block mt-0.5 truncate">
                    Intercity &amp; Outstation
                  </span>
                </div>
              </button>
            </div>

            {/* Zone 2: Desktop Navigation Links with Smooth Spring Active Indicator */}
            <nav className="hidden lg:flex items-center gap-1 text-xs font-bold" aria-label="Main navigation">
              {navItems.map((item) => {
                const isActive = activeNavTab === item.id;
                const IconComp = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative min-h-[38px] px-3.5 py-1.5 rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'text-white font-extrabold'
                        : 'text-slate-700 hover:text-sky-900 hover:bg-sky-50/90'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="desktopNavPill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-xl bg-sky-700 shadow-xs"
                      />
                    )}
                    <IconComp
                      className={`relative z-10 w-3.5 h-3.5 ${
                        isActive ? 'text-amber-300 stroke-[2.3]' : 'text-sky-700'
                      }`}
                    />
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Quick Helpline + Login/Account */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <a
                href={SAFAR_CONTACT_INFO.telHref}
                aria-label="Call 24/7 Helpline"
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] min-w-[40px] h-10 px-2.5 sm:px-3 rounded-xl bg-sky-50/90 hover:bg-sky-100 border border-sky-200/90 text-xs font-bold text-sky-950 transition"
                title="Call 24/7 Helpline (+91 9570571516)"
              >
                <Phone className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-sky-700 shrink-0" />
                <span className="hidden sm:inline font-mono tabular-nums">95705 71516</span>
              </a>

              {currentUser ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleNavClick('rides')}
                    className="min-h-[40px] h-10 inline-flex items-center justify-center gap-1.5 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 px-2.5 sm:px-3.5 rounded-xl transition active:scale-95 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
                    title={`Logged in as ${currentUser.name} (+91 ${currentUser.phone})`}
                  >
                    <User className="w-3.5 h-3.5 text-slate-950 shrink-0" />
                    <span className="max-w-[64px] sm:max-w-[84px] truncate">{currentUser.name.split(' ')[0]}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="hidden sm:inline-flex min-h-[40px] h-10 w-10 items-center justify-center rounded-xl bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 text-slate-600 hover:text-rose-600 transition active:scale-95 cursor-pointer"
                    aria-label="Logout"
                    title="Logout"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="min-h-[40px] h-10 inline-flex items-center justify-center gap-1.5 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 px-2.5 sm:px-3.5 rounded-xl transition active:scale-95 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
                >
                  <User className="w-3.5 h-3.5 text-slate-950 shrink-0" />
                  <span>Login</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sleek Desktop Contextual Strip (32px height, Soft Sky & Cream) */}
        <div className="hidden lg:flex items-center h-[32px] bg-gradient-to-r from-sky-50/90 via-[#FDFBF7] to-sky-50/90 border-t border-sky-200/70 px-6 lg:px-8">
          <div className="max-w-7xl mx-auto w-full flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-2.5">
              <span className="text-[11px] font-extrabold text-sky-800 whitespace-nowrap">
                {currentTabMeta.badge}
              </span>
              <span aria-hidden="true" className="text-sky-300">·</span>
              <h1 className="text-xs font-bold text-slate-800 tracking-tight truncate">
                {currentTabMeta.title}
              </h1>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="text-[11px] text-slate-600 font-medium hidden xl:inline">
                {currentTabMeta.subtitle}
              </span>
              {activeNavTab !== 'booking' && (
                <button
                  type="button"
                  onClick={() => handleNavClick('booking')}
                  className="px-2.5 py-0.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold text-[11px] transition shrink-0 cursor-pointer"
                >
                  Book Cab →
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Bounded 3-Line Sidebar Drawer (Warm Cream & Soft Sky-Blue Light Theme) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-[2000] bg-slate-900/45 backdrop-blur-xs flex justify-start animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMobileMenuOpen(false);
            }
          }}
        >
          <aside
            aria-label="Sidebar navigation drawer"
            className="w-[86vw] max-w-[348px] h-[100dvh] max-h-[100dvh] bg-[#FDFBF7] text-slate-900 border-r border-sky-200/90 shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-left duration-200"
          >
            {/* 1. Fixed Drawer Top Header */}
            <div className="shrink-0 px-4 pt-4 pb-3 border-b border-sky-200/80 bg-gradient-to-r from-white via-[#FDFBF7] to-sky-50/90 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/logo-96.webp"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = '1';
                      img.src = 'https://safarindiacabs.com/assets/aistudio/logo-96.webp';
                    }
                  }}
                  alt="Safarindiacabs Logo"
                  width={36}
                  height={36}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-xl object-contain bg-white border border-sky-200 p-0.5 shrink-0"
                />
                <div>
                  <div className="font-black text-base leading-none">
                    <span className="text-slate-900">Safar</span>
                    <span className="text-amber-600">india</span>
                    <span className="text-sky-700">cabs</span>
                  </div>
                  <div className="text-[10px] font-bold text-sky-800/75 uppercase tracking-wider mt-0.5">
                    Customer Menu
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-xl bg-white hover:bg-rose-50 border border-sky-200 hover:border-rose-300 text-slate-700 hover:text-rose-600 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 2. Bounded Scrollable Drawer Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
              {/* Customer Account Strip */}
              <div>
                {currentUser ? (
                  <div className="p-3.5 bg-white border border-sky-200/80 rounded-2xl flex items-center justify-between gap-2 shadow-2xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-800 border border-sky-200 font-black flex items-center justify-center text-sm shrink-0">
                        {currentUser.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 truncate">
                          <span className="truncate">{currentUser.name}</span>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        </div>
                        <div className="text-[11px] font-mono text-slate-600">+91 {currentUser.phone}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onLogout();
                      }}
                      className="min-h-[38px] px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs rounded-xl transition cursor-pointer shrink-0"
                    >
                      Logout
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenLogin();
                    }}
                    className="w-full min-h-[46px] py-2.5 px-4 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs rounded-2xl flex items-center justify-center gap-2 shadow-xs cursor-pointer transition active:scale-98"
                  >
                    <User className="w-4 h-4 text-slate-950 shrink-0" />
                    <span>Customer Mobile OTP Login</span>
                  </button>
                )}
              </div>

              {/* All Main Customer Sections */}
              <div className="space-y-2">
                <div className="px-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-800/75">
                  Customer Navigation
                </div>
                <nav className="space-y-2" aria-label="Drawer sections">
                  {navItems.map((item) => {
                    const isActive = activeNavTab === item.id;
                    const IconComp = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavClick(item.id)}
                        className={`w-full min-h-[54px] p-3 rounded-2xl text-left transition flex items-center justify-between gap-3 cursor-pointer border ${
                          isActive
                            ? 'bg-sky-700 text-white border-sky-700 shadow-sm'
                            : 'bg-white hover:bg-sky-50/70 text-slate-900 border-sky-100'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isActive ? 'bg-amber-400 text-slate-950' : 'bg-sky-50 text-sky-700 border border-sky-100'
                            }`}
                          >
                            <IconComp className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold truncate">{item.mobileLabel}</div>
                            <div
                              className={`text-[11px] truncate mt-0.5 ${
                                isActive ? 'text-sky-100 font-medium' : 'text-slate-500'
                              }`}
                            >
                              {item.subText}
                            </div>
                          </div>
                        </div>
                        {isActive ? (
                          <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 shrink-0">
                            Active
                          </span>
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>

              {/* Direct Help, Email & Social Media */}
              <div className="pt-3 border-t border-sky-200/70 space-y-2.5">
                <div className="px-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-800/75">
                  24/7 Helpline &amp; Official Socials
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={SAFAR_CONTACT_INFO.telHref}
                    className="min-h-[42px] py-2 px-3 bg-white hover:bg-sky-50 border border-sky-200 text-slate-900 font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow-2xs"
                  >
                    <Phone className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                    <span>Call Helpline</span>
                  </a>

                  <a
                    href={whatsappHref}
                    onClick={(e) => triggerWhatsAppDeepLink(e, SAFAR_CONTACT_INFO.whatsappRaw)}
                    className="min-h-[42px] py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
                  >
                    <MessageSquare className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span>WhatsApp</span>
                  </a>

                  <a
                    href={SAFAR_CONTACT_INFO.mailtoHref}
                    className="col-span-2 min-h-[42px] py-2 px-3 bg-white hover:bg-sky-50 border border-sky-200 text-slate-800 font-bold text-xs rounded-xl flex items-center justify-center gap-2 truncate shadow-2xs"
                  >
                    <Mail className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    <span className="truncate">{SAFAR_CONTACT_INFO.email}</span>
                  </a>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={SAFAR_CONTACT_INFO.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] py-2 px-3 bg-pink-50/70 hover:bg-pink-100 border border-pink-200 text-pink-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5"
                  >
                    <span>Instagram</span>
                  </a>
                  <a
                    href={SAFAR_CONTACT_INFO.facebookUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] py-2 px-3 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5"
                  >
                    <span>Facebook</span>
                  </a>
                </div>
              </div>

              {/* Legal Policies & Play Store Data Safety Links */}
              {onOpenLegalPolicy && (
                <div className="pt-3 border-t border-sky-200/70 space-y-2">
                  <div className="px-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-800/75">
                    Legal Policies &amp; Data Safety
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenLegalPolicy('privacy');
                      }}
                      className="min-h-[40px] py-2 px-3 bg-white hover:bg-sky-50 border border-sky-200/80 text-slate-700 font-bold text-xs rounded-xl text-center cursor-pointer"
                    >
                      Privacy Policy
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenLegalPolicy('terms');
                      }}
                      className="min-h-[40px] py-2 px-3 bg-white hover:bg-sky-50 border border-sky-200/80 text-slate-700 font-bold text-xs rounded-xl text-center cursor-pointer"
                    >
                      Terms &amp; Conditions
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenLegalPolicy('refund');
                      }}
                      className="min-h-[40px] py-2 px-3 bg-white hover:bg-sky-50 border border-sky-200/80 text-slate-700 font-bold text-xs rounded-xl text-center cursor-pointer"
                    >
                      Refund Policy
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenLegalPolicy('contact');
                      }}
                      className="min-h-[40px] py-2 px-3 bg-white hover:bg-sky-50 border border-sky-200/80 text-slate-700 font-bold text-xs rounded-xl text-center cursor-pointer"
                    >
                      Contact &amp; Address
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenLegalPolicy('delete-account');
                      }}
                      className="col-span-2 min-h-[40px] py-2 px-3 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs rounded-xl text-center cursor-pointer"
                    >
                      Delete Account / Personal Data
                    </button>
                  </div>
                </div>
              )}

              {/* Optional Browser Install Prompt (Auto-hides inside Android App / Standalone PWA) */}
              <div className="flex justify-center">
                <PWAInstallButton className="w-full py-2.5" />
              </div>

              {/* Bottom Centered Logout Action Row */}
              <div className="pt-3 border-t border-sky-200/70 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onLogout();
                  }}
                  className="w-full min-h-[44px] py-2 px-4 text-xs text-rose-700 hover:text-white font-extrabold bg-rose-50 hover:bg-rose-600 rounded-xl border border-rose-200 flex items-center justify-center gap-2 cursor-pointer transition shadow-2xs"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>{currentUser ? `Logout (+91 ${currentUser.phone})` : 'Logout / Clear Session'}</span>
                </button>
              </div>
            </div>

            {/* 3. Anchored Drawer Bottom Footer */}
            <div className="shrink-0 px-4 py-3 border-t border-sky-200/80 bg-sky-50/80 flex items-center justify-between text-[11px] text-slate-600">
              <span className="font-bold text-slate-800">Safarindiacabs v1.1.0</span>
              <span className="font-mono font-bold text-sky-800">+91-9570571516</span>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
