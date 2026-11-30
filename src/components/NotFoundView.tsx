import React from 'react';
import { motion } from 'motion/react';
import { Car, ArrowRight, Compass, PhoneCall } from 'lucide-react';

interface NotFoundViewProps {
  missingPath: string;
  onGoHome: () => void;
}

export const NotFoundView: React.FC<NotFoundViewProps> = ({ missingPath, onGoHome }) => {
  return (
    <section className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        className="max-w-lg w-full bg-white border border-slate-200 rounded-3xl p-7 sm:p-9 shadow-xl text-center"
      >
        <motion.div
          initial={{ rotate: -8, scale: 0.85 }}
          animate={{ rotate: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 18, delay: 0.1 }}
          className="w-16 h-16 mx-auto rounded-2xl bg-[#0B0F19] text-amber-400 flex items-center justify-center shadow-lg mb-5"
        >
          <Compass className="w-8 h-8" />
        </motion.div>

        <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-600 mb-2">
          Error 404 · Route Not Found
        </p>
        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight mb-3">
          Looks like this highway exit doesn&apos;t exist
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">
          We couldn&apos;t find <span className="font-mono text-xs bg-slate-100 px-2 py-0.5 rounded text-slate-800">{missingPath}</span>.
          Let&apos;s get you back to instant intercity cab booking across North India.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={onGoHome}
            className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-md transition active:scale-95 cursor-pointer"
          >
            <Car className="w-4 h-4" />
            <span>Book Your Cab Now</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <a
            href="tel:+919570571516"
            className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center gap-2 transition"
          >
            <PhoneCall className="w-4 h-4 text-slate-600" />
            <span>24x7 Desk</span>
          </a>
        </div>
      </motion.div>
    </section>
  );
};
