import React from 'react';
import { motion, useScroll, useSpring } from 'motion/react';
import { ArrowRight, MapPin, ShieldCheck, Sparkles } from 'lucide-react';
import { POPULAR_ROUTES, PopularRouteDeal } from '../data/indianCities';
import { formatINR } from '../utils/fareCalculator';

export const EDITORIAL_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 30,
  mass: 0.8
};

export const ScrollProgressBar: React.FC = () => {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 240,
    damping: 32,
    restDelta: 0.001
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed top-[calc(64px+env(safe-area-inset-top,0px))] sm:top-[calc(68px+env(safe-area-inset-top,0px))] lg:top-[calc(106px+env(safe-area-inset-top,0px))] inset-x-0 h-[2.5px] bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 origin-left z-[1001] pointer-events-none"
    />
  );
};

interface RevealSectionProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}

export const RevealSection: React.FC<RevealSectionProps> = ({
  children,
  className = '',
  delay = 0
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.5, delay, ease: EDITORIAL_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
};

interface HighwaySpotlightHeroProps {
  onFocusBooking: () => void;
  onSelectRoute: (route: PopularRouteDeal) => void;
}

export const HighwaySpotlightHero: React.FC<HighwaySpotlightHeroProps> = ({
  onFocusBooking,
  onSelectRoute
}) => {
  const tickerRoutes = POPULAR_ROUTES.slice(0, 8);

  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease: EDITORIAL_EASE }}
      aria-label="SafarIndiaCabs Highway Spotlight"
      className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#070D1A] via-[#0E1930] to-[#081020] text-white border border-slate-800/90 shadow-xl"
    >
      {/* Subtle ambient golden horizon glow (pure CSS compositor layer) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full bg-amber-400/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-16 w-64 h-64 rounded-full bg-sky-500/10 blur-3xl"
      />

      {/* Animated Golden Highway Spline SVG */}
      <svg
        aria-hidden="true"
        viewBox="0 0 600 180"
        fill="none"
        className="pointer-events-none absolute inset-y-0 right-0 w-[75%] sm:w-[58%] h-full opacity-40"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="safarHighwayGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.05" />
            <stop offset="50%" stopColor="#FBBF24" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#FDE68A" stopOpacity="0.2" />
          </linearGradient>
        </defs>
        <motion.path
          d="M 10 155 C 145 140, 220 42, 360 66 C 460 84, 520 26, 595 22"
          stroke="url(#safarHighwayGrad)"
          strokeWidth="2.5"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0.2 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 1.4, ease: EDITORIAL_EASE }}
        />
        <motion.path
          d="M 10 165 C 145 150, 220 52, 360 76 C 460 94, 520 36, 595 32"
          stroke="rgba(251, 191, 36, 0.22)"
          strokeWidth="1.2"
          strokeDasharray="6 8"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.6, delay: 0.15, ease: EDITORIAL_EASE }}
        />
        <motion.circle
          r="4.5"
          fill="#FBBF24"
          initial={{ cx: 10, cy: 155, opacity: 0 }}
          animate={{
            cx: [10, 180, 360, 595],
            cy: [155, 86, 66, 22],
            opacity: [0, 1, 1, 0]
          }}
          transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut', repeatDelay: 0.8 }}
        />
      </svg>

      {/* Main Content */}
      <div className="relative z-10 px-5 pt-5 pb-4 sm:px-7 sm:pt-7 sm:pb-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="max-w-xl space-y-2.5">
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.45, delay: 0.08, ease: EDITORIAL_EASE }}
              className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-amber-400"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>North India Intercity Highway Fleet</span>
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.14, ease: EDITORIAL_EASE }}
              className="text-2xl sm:text-3xl font-black tracking-tight text-white leading-[1.12] [text-wrap:balance]"
            >
              Assured AC Cabs.{' '}
              <span className="bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 bg-clip-text text-transparent">
                Zero Return Fare.
              </span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2, ease: EDITORIAL_EASE }}
              className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-lg"
            >
              Verified commercial chauffeurs, instant GST bills, and transparent highway fares across
              150+ cities. Lock your cab with just 20% advance.
            </motion.p>
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.45, delay: 0.25, ease: EDITORIAL_EASE }}
            className="shrink-0"
          >
            <motion.button
              type="button"
              whileHover={{ scale: 1.03, y: -1 }}
              whileTap={{ scale: 0.97 }}
              onClick={onFocusBooking}
              className="safar-sheen-btn w-full sm:w-auto min-h-[46px] px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_10px_28px_rgba(251,191,36,0.28)] cursor-pointer"
            >
              <span>Check Instant Fare</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </motion.button>
          </motion.div>
        </div>

        {/* Metrics Row */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.3, ease: EDITORIAL_EASE }}
          className="mt-4 pt-3.5 border-t border-white/10 grid grid-cols-3 gap-3 text-left"
        >
          <div>
            <div className="text-sm sm:text-base font-black text-amber-400 font-mono tabular-nums">
              150+
            </div>
            <div className="text-[11px] text-slate-300 font-medium">Highway Corridors</div>
          </div>
          <div>
            <div className="text-sm sm:text-base font-black text-white font-mono tabular-nums">
              20%
            </div>
            <div className="text-[11px] text-slate-300 font-medium">Advance Booking Lock</div>
          </div>
          <div className="flex items-start gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 hidden sm:block" />
            <div>
              <div className="text-sm sm:text-base font-black text-emerald-400 font-mono tabular-nums">
                24×7
              </div>
              <div className="text-[11px] text-slate-300 font-medium">Verified Dispatch</div>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Smooth Continuous Interactive Corridor Ticker */}
      <div className="relative z-10 border-t border-white/10 bg-black/30 py-2 overflow-hidden">
        <div className="safar-marquee-track flex items-center gap-3 w-max px-3">
          {[...tickerRoutes, ...tickerRoutes].map((route, idx) => (
            <button
              key={`${route.from}-${route.to}-${idx}`}
              type="button"
              onClick={() => onSelectRoute(route)}
              className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-white/[0.06] hover:bg-amber-400/20 border border-white/10 hover:border-amber-400/50 text-[11px] text-slate-200 hover:text-white transition cursor-pointer whitespace-nowrap"
            >
              <MapPin className="w-3 h-3 text-amber-400 shrink-0" />
              <span className="font-bold">
                {route.from} → {route.to}
              </span>
              <span className="font-mono text-amber-300 font-extrabold tabular-nums">
                {formatINR(route.startingPrice)}
              </span>
            </button>
          ))}
        </div>
      </div>
    </motion.section>
  );
};
