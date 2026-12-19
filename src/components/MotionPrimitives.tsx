import React from 'react';
import { motion, useScroll, useSpring } from 'motion/react';
import { ArrowRight, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { POPULAR_ROUTES, PopularRouteDeal } from '../data/indianCities';
import { formatINR } from '../utils/fareCalculator';
import { SAFAR_CONTACT_INFO } from '../constants/contactInfo';
import heroHighwayImg from '../assets/images/hero_indian_highway_cab.webp';

export const EDITORIAL_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 30,
  mass: 0.8
};

export const ScrollProgressBar: React.FC = React.memo(() => {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 280,
    damping: 34,
    restDelta: 0.002
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed top-[calc(54px+env(safe-area-inset-top,0px))] sm:top-[calc(58px+env(safe-area-inset-top,0px))] lg:top-[calc(90px+env(safe-area-inset-top,0px))] inset-x-0 h-[2.5px] bg-gradient-to-r from-sky-500 via-amber-400 to-amber-500 origin-left z-[1001] pointer-events-none will-change-transform"
    />
  );
});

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
      initial={{ opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.08 }}
      transition={{ duration: 0.34, delay: Math.min(delay, 0.08), ease: EDITORIAL_EASE }}
      className={`safar-below-fold ${className}`.trim()}
    >
      {children}
    </motion.div>
  );
};

interface HighwaySpotlightHeroProps {
  onFocusBooking: () => void;
  onSelectRoute: (route: PopularRouteDeal) => void;
}

export const HighwaySpotlightHero: React.FC<HighwaySpotlightHeroProps> = React.memo(({
  onFocusBooking,
  onSelectRoute
}) => {
  const tickerRoutes = POPULAR_ROUTES.slice(0, 8);

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: EDITORIAL_EASE }}
      aria-label="Safar India Cabs Intercity Chauffeur Service"
      className="relative overflow-hidden rounded-3xl bg-[#0F2942] text-white border border-sky-200/70 shadow-md"
    >
      {/* Authentic Full-Bleed Indian Highway Photography */}
      <div className="absolute inset-0">
        <img
          src={heroHighwayImg}
          alt="Safar India Cabs commercial SUV cruising on a golden-hour Indian expressway"
          width={1408}
          height={768}
          fetchPriority="high"
          loading="eager"
          decoding="async"
          className="w-full h-full object-cover object-[72%_center] sm:object-center"
        />
        {/* Balanced ocean-sky scrims: clear left copy, bright scenic highway right */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0C243D]/90 via-[#0F2D4A]/68 to-[#0F2D4A]/20"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#0C243D]/85 via-transparent to-[#0C243D]/18"
        />
      </div>

      {/* Main Editorial Content */}
      <div className="relative z-10 px-4 pt-5 pb-4 sm:px-8 sm:pt-8 sm:pb-6 lg:px-10 lg:pt-10 lg:pb-7">
        <div className="max-w-2xl space-y-3.5 sm:space-y-4">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] sm:text-xs font-semibold text-amber-300 tracking-wide">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>All-India Tourist Permit (AITP) Fleet</span>
            </span>
            <span aria-hidden="true" className="text-white/35">·</span>
            <span className="text-stone-200/90">Commercial Yellow-Plate Cabs</span>
          </div>

          <h1 className="font-display text-[28px] sm:text-4xl lg:text-[44px] font-semibold tracking-tight text-white leading-[1.08] [text-wrap:balance]">
            Comfortable AC Cabs for Every Indian Highway
          </h1>

          <p className="text-xs sm:text-[15px] text-stone-200/95 leading-relaxed max-w-xl">
            Pay strictly one-way with zero return fare, verified uniformed chauffeurs, and instant GST bills across 150+ cities.
          </p>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              onClick={onFocusBooking}
              className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer"
            >
              <span>Check Instant Fare</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </motion.button>

            <a
              href={SAFAR_CONTACT_INFO.telHref}
              className="w-full sm:w-auto min-h-[48px] px-5 py-3 rounded-xl bg-white/12 hover:bg-white/20 backdrop-blur-xs border border-white/20 text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <Phone className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="font-mono tabular-nums">{SAFAR_CONTACT_INFO.phoneDisplay}</span>
              <span className="text-stone-300 text-xs font-sans">· 24×7 Desk</span>
            </a>
          </div>
        </div>

        {/* Grounded Real-World Travel Credentials */}
        <div className="mt-6 sm:mt-8 pt-4 sm:pt-5 border-t border-white/15 grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-3">
          <div>
            <div className="text-sm sm:text-base font-extrabold text-white">Zero Return Fare</div>
            <div className="text-[11px] text-stone-300 mt-0.5">Pay strictly one-way</div>
          </div>
          <div>
            <div className="text-sm sm:text-base font-extrabold text-amber-300 font-mono tabular-nums">
              20% Advance
            </div>
            <div className="text-[11px] text-stone-300 mt-0.5">Balance 80% after ride</div>
          </div>
          <div>
            <div className="text-sm sm:text-base font-extrabold text-white">Free Cancellation</div>
            <div className="text-[11px] text-stone-300 mt-0.5">Up to 6 hrs before pickup</div>
          </div>
          <div>
            <div className="text-sm sm:text-base font-extrabold text-white">Instant GST Bill</div>
            <div className="text-[11px] text-stone-300 mt-0.5">Corporate &amp; family ready</div>
          </div>
        </div>
      </div>

      {/* Airy Warm Cream & Soft Sky Interactive Corridor Ticker */}
      <div className="relative z-10 border-t border-sky-200/80 bg-[#FDFBF7]/95 backdrop-blur-sm py-2.5 overflow-hidden">
        <div className="safar-marquee-track flex items-center gap-5 w-max px-4">
          {[...tickerRoutes, ...tickerRoutes].map((route, idx) => (
            <button
              key={`${route.from}-${route.to}-${idx}`}
              type="button"
              onClick={() => onSelectRoute(route)}
              className="inline-flex items-center gap-2 text-xs text-slate-800 hover:text-sky-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <MapPin className="w-3.5 h-3.5 text-sky-600 shrink-0" />
              <span className="font-semibold">
                {route.from} → {route.to}
              </span>
              <span className="font-mono text-amber-700 font-extrabold tabular-nums">
                {formatINR(route.startingPrice)}
              </span>
              <span aria-hidden="true" className="text-sky-300 pl-2">|</span>
            </button>
          ))}
        </div>
      </div>
    </motion.section>
  );
});
