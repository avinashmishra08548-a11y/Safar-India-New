import React, { useEffect, useState } from 'react';
import { Cookie, ShieldCheck } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const CONSENT_STORAGE_KEY = 'safar_cookie_consent_v1';

interface CookieConsentBannerProps {
  onOpenPrivacyPolicy?: () => void;
}

function loadOptionalAnalyticsIfConsented() {
  const gaId = (import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim();
  if (!gaId || typeof document === 'undefined') return;
  if (document.getElementById('safar-ga-script')) return;

  const script = document.createElement('script');
  script.id = 'safar-ga-script';
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`;
  document.head.appendChild(script);

  const w = window as unknown as Record<string, any>;
  w.dataLayer = w.dataLayer || [];
  function gtag(...args: unknown[]) {
    w.dataLayer.push(args);
  }
  gtag('js', new Date());
  gtag('config', gaId, { anonymize_ip: true });
}

export const CookieConsentBanner: React.FC<CookieConsentBannerProps> = ({ onOpenPrivacyPolicy }) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(CONSENT_STORAGE_KEY);
      if (saved === 'all') {
        loadOptionalAnalyticsIfConsented();
      } else if (!saved) {
        const timer = setTimeout(() => setVisible(true), 1800);
        return () => clearTimeout(timer);
      }
    } catch {
      // Storage blocked in restricted WebView
    }
  }, []);

  const handleChoice = (choice: 'essential' | 'all') => {
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, choice);
    } catch {}
    if (choice === 'all') {
      loadOptionalAnalyticsIfConsented();
    }
    setVisible(false);
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
          role="dialog"
          aria-label="Cookie preferences"
          className="fixed left-3 right-3 sm:left-auto sm:right-5 bottom-[calc(76px+env(safe-area-inset-bottom,0px))] md:bottom-5 z-[9998] sm:max-w-md bg-[#0B0F19]/95 backdrop-blur-md text-white border border-slate-700/80 rounded-2xl p-4 shadow-2xl"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
              <Cookie className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-black text-white">
                <span>Privacy &amp; Cookie Notice</span>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed mt-1">
                We use essential cookies for secure cab booking &amp; GST invoices, plus optional
                analytics to improve routes.{' '}
                {onOpenPrivacyPolicy ? (
                  <button
                    type="button"
                    onClick={onOpenPrivacyPolicy}
                    className="text-amber-400 hover:text-amber-300 underline font-bold cursor-pointer"
                  >
                    Privacy Policy
                  </button>
                ) : (
                  <a
                    href="/privacy-policy.html"
                    className="text-amber-400 hover:text-amber-300 underline font-bold"
                  >
                    Privacy Policy
                  </a>
                )}
              </p>
              <div className="flex items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => handleChoice('essential')}
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
                >
                  Essential Only
                </button>
                <button
                  type="button"
                  onClick={() => handleChoice('all')}
                  className="flex-1 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition cursor-pointer"
                >
                  Accept All
                </button>
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
