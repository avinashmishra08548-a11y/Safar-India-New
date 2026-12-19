import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  X
} from 'lucide-react';
import {
  loadTollDatabaseAudit,
  loadTollPlazaDatabase,
  getTollAdminOverrides,
  resetTollAdminOverride,
  saveTollAdminOverride,
  TOLL_DATABASE_FULL_JSON_URL,
  TOLL_DATABASE_REFERENCE_PDF_URL,
  type TollAdminOverride,
  type TollDatabaseAuditResult,
  type TollVehicleCategory
} from '../utils/tollGuruService';
import {
  detectTollsAlongRoute,
  VEHICLE_CATEGORY_LABELS,
  type AnalyzedTollRecord,
  type RouteTollDetectionResult
} from '../../lib/toll/tollEngine.js';
import { calculateExactRoadDistance } from '../utils/googleMapsService';

const PAGE_SIZE = 25;

const QUICK_TEST_ROUTES = [
  { label: 'Delhi → Jaipur (NH-48)', pickup: 'New Delhi', drop: 'Jaipur' },
  { label: 'Delhi → Chandigarh (NH-44)', pickup: 'New Delhi', drop: 'Chandigarh' },
  { label: 'Delhi → Agra (NH-19 / Expwy)', pickup: 'New Delhi', drop: 'Agra' },
  { label: 'Mumbai → Pune', pickup: 'Mumbai', drop: 'Pune' },
  { label: 'Bangalore → Mysore', pickup: 'Bengaluru', drop: 'Mysuru' },
  { label: 'Ahmedabad → Udaipur', pickup: 'Ahmedabad', drop: 'Udaipur' }
];

type StatusFilter =
  | 'all'
  | 'verified'
  | 'missing_gps'
  | 'missing_car_rate'
  | 'missing_commercial'
  | 'closed_loop'
  | 'partial'
  | 'duplicates'
  | 'inactive'
  | 'overridden';

function formatRateCell(single: number | null, ret24h: number | null, status: 'VERIFIED' | 'UNVERIFIED') {
  if (status !== 'VERIFIED' || single === null) {
    return (
      <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold tracking-wide">
        UNVERIFIED
      </span>
    );
  }
  return (
    <div className="font-mono text-[11px] leading-tight">
      <div className="font-bold text-slate-900">₹{single.toLocaleString('en-IN')}</div>
      <div className="text-[10px] text-slate-500">
        RT: {ret24h !== null ? `₹${ret24h.toLocaleString('en-IN')}` : '—'}
      </div>
    </div>
  );
}

export const AdminTollManagementPanel: React.FC = () => {
  const [audit, setAudit] = useState<TollDatabaseAuditResult | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Search & filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'nhai' | 'state'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);

  // Selected plaza detail / override editor
  const [editingPlaza, setEditingPlaza] = useState<AnalyzedTollRecord | null>(null);
  const [overrideForm, setOverrideForm] = useState({
    lat: '',
    lng: '',
    carSingle: '',
    carReturn: '',
    lcvSingle: '',
    lcvReturn: '',
    busSingle: '',
    busReturn: '',
    maSingle: '',
    maReturn: '',
    active: true,
    notes: ''
  });
  const [overrideSavedNotice, setOverrideSavedNotice] = useState('');

  // Live Route Toll Tester state
  const [showTester, setShowTester] = useState(true);
  const [testPickup, setTestPickup] = useState('New Delhi');
  const [testDrop, setTestDrop] = useState('Jaipur');
  const [testTripType, setTestTripType] = useState<'oneway' | 'roundtrip_24h' | 'roundtrip_multiday'>('oneway');
  const [testCategory, setTestCategory] = useState<TollVehicleCategory>('car');
  const [isTestingRoute, setIsTestingRoute] = useState(false);
  const [testRouteMeta, setTestRouteMeta] = useState<{
    distanceKm: number;
    durationText: string;
    provider: string;
    summary: string;
  } | null>(null);
  const [testResult, setTestResult] = useState<RouteTollDetectionResult | null>(null);
  const [testError, setTestError] = useState('');

  const refreshAudit = useCallback(async () => {
    setIsLoading(true);
    setLoadError('');
    try {
      const data = await loadTollDatabaseAudit();
      setAudit(data);
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load 1,674-plaza toll database.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAudit();
  }, [refreshAudit]);

  const filteredRecords = useMemo(() => {
    if (!audit) return [];
    const q = searchQuery.trim().toLowerCase();
    return audit.records.filter((r) => {
      if (stateFilter !== 'ALL' && r.state !== stateFilter) return false;
      if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;

      switch (statusFilter) {
        case 'verified':
          if (r.gpsStatus !== 'VERIFIED' || r.rates.car.status !== 'VERIFIED') return false;
          break;
        case 'missing_gps':
          if (r.gpsStatus === 'VERIFIED') return false;
          break;
        case 'missing_car_rate':
          if (r.rates.car.status === 'VERIFIED') return false;
          break;
        case 'missing_commercial':
          if (
            r.rates.lcv.status === 'VERIFIED' &&
            r.rates.bus.status === 'VERIFIED' &&
            r.rates.multiaxle.status === 'VERIFIED'
          ) {
            return false;
          }
          break;
        case 'closed_loop':
          if (!r.isClosedLoop) return false;
          break;
        case 'partial':
          if (r.confidence !== 'partial') return false;
          break;
        case 'duplicates':
          if (!r.isNearDuplicate) return false;
          break;
        case 'inactive':
          if (r.active) return false;
          break;
        case 'overridden':
          if (!r.hasOverride) return false;
          break;
        default:
          break;
      }

      if (!q) return true;
      return (
        String(r.id).includes(q) ||
        r.name.toLowerCase().includes(q) ||
        (r.code && r.code.toLowerCase().includes(q)) ||
        (r.nhNo && r.nhNo.toLowerCase().includes(q)) ||
        r.state.toLowerCase().includes(q) ||
        (r.location && r.location.toLowerCase().includes(q))
      );
    });
  }, [audit, searchQuery, stateFilter, sourceFilter, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, stateFilter, sourceFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const paginatedRecords = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredRecords.slice(start, start + PAGE_SIZE);
  }, [filteredRecords, page]);

  const openEditor = (rec: AnalyzedTollRecord) => {
    setEditingPlaza(rec);
    setOverrideSavedNotice('');
    setOverrideForm({
      lat: rec.lat !== null ? String(rec.lat) : rec.rawLat ? String(rec.rawLat) : '',
      lng: rec.lng !== null ? String(rec.lng) : rec.rawLng ? String(rec.rawLng) : '',
      carSingle: rec.rates.car.single !== null ? String(rec.rates.car.single) : '',
      carReturn: rec.rates.car.return24h !== null ? String(rec.rates.car.return24h) : '',
      lcvSingle: rec.rates.lcv.single !== null ? String(rec.rates.lcv.single) : '',
      lcvReturn: rec.rates.lcv.return24h !== null ? String(rec.rates.lcv.return24h) : '',
      busSingle: rec.rates.bus.single !== null ? String(rec.rates.bus.single) : '',
      busReturn: rec.rates.bus.return24h !== null ? String(rec.rates.bus.return24h) : '',
      maSingle: rec.rates.multiaxle.single !== null ? String(rec.rates.multiaxle.single) : '',
      maReturn: rec.rates.multiaxle.return24h !== null ? String(rec.rates.multiaxle.return24h) : '',
      active: rec.active,
      notes: ''
    });
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlaza) return;

    const toNumOrNull = (val: string) => {
      const t = val.trim();
      if (!t) return null;
      const n = Number(t);
      return Number.isFinite(n) ? n : null;
    };

    const overridePayload: TollAdminOverride = {
      lat: toNumOrNull(overrideForm.lat),
      lng: toNumOrNull(overrideForm.lng),
      active: overrideForm.active,
      notes: overrideForm.notes.trim() || undefined,
      rates: {
        car: [toNumOrNull(overrideForm.carSingle), toNumOrNull(overrideForm.carReturn)],
        lcv: [toNumOrNull(overrideForm.lcvSingle), toNumOrNull(overrideForm.lcvReturn)],
        bus: [toNumOrNull(overrideForm.busSingle), toNumOrNull(overrideForm.busReturn)],
        multiaxle: [toNumOrNull(overrideForm.maSingle), toNumOrNull(overrideForm.maReturn)]
      }
    };

    saveTollAdminOverride(editingPlaza.id, overridePayload);
    setOverrideSavedNotice('Override saved & applied live to route calculations.');
    await refreshAudit();
  };

  const handleResetOverride = async (plazaId: number) => {
    resetTollAdminOverride(plazaId);
    setOverrideSavedNotice('Reset to original 1,674 JSON database values.');
    await refreshAudit();
    setEditingPlaza(null);
  };

  const handleRunRouteTest = async (pickupArg?: string, dropArg?: string) => {
    const pCity = (pickupArg ?? testPickup).trim();
    const dCity = (dropArg ?? testDrop).trim();
    if (!pCity || !dCity) return;
    if (pickupArg) setTestPickup(pickupArg);
    if (dropArg) setTestDrop(dropArg);

    setIsTestingRoute(true);
    setTestError('');
    try {
      const [db, routeRes] = await Promise.all([
        loadTollPlazaDatabase(),
        calculateExactRoadDistance(pCity, dCity, null, null, [])
      ]);

      setTestRouteMeta({
        distanceKm: routeRes.distanceKm,
        durationText: routeRes.durationText,
        provider: routeRes.provider || 'google_maps',
        summary: routeRes.routeSummary || `${pCity} → ${dCity}`
      });

      const overrides = getTollAdminOverrides();
      const detected = detectTollsAlongRoute(db, {
        routeGeometry: routeRes.geometry,
        encodedPolyline: routeRes.encodedPolyline,
        routeProvider: routeRes.provider,
        tripType: testTripType === 'oneway' ? 'oneway' : 'roundtrip',
        vehicleCategory: testCategory,
        isWithin24Hours: testTripType === 'roundtrip_24h',
        tripDays: testTripType === 'roundtrip_multiday' ? 3 : 1,
        adminOverrides: overrides
      });
      setTestResult(detected);
    } catch (err: any) {
      setTestError(err?.message || 'Unable to fetch road route for toll testing.');
      setTestResult(null);
    } finally {
      setIsTestingRoute(false);
    }
  };

  if (isLoading && !audit) {
    return (
      <div className="p-8 bg-white rounded-2xl border border-slate-200 flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
        <div className="text-sm font-extrabold text-slate-900">
          Analyzing 1,674 India Toll Plazas...
        </div>
        <p className="text-xs text-slate-500">
          Auditing GPS validity, NHAI vs State rates, closed-loop expressways &amp; duplicate clusters
        </p>
      </div>
    );
  }

  if (loadError || !audit) {
    return (
      <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl text-rose-900 space-y-2">
        <div className="text-sm font-extrabold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>Could not load Toll Database</span>
        </div>
        <p className="text-xs">{loadError}</p>
        <button
          type="button"
          onClick={refreshAudit}
          className="px-3 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-bold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const s = audit.summary;

  return (
    <div className="space-y-5">
      {/* Header Banner + Reference Downloads */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-amber-300 bg-amber-400/15 border border-amber-400/30 px-2.5 py-0.5 rounded-full">
            <Database className="w-3 h-3" />
            <span>SafarIndiaCabs Primary Toll Engine · {s.totalRecords.toLocaleString('en-IN')} Records</span>
          </div>
          <h4 className="text-base sm:text-lg font-black text-white">
            India Toll Plaza Management &amp; Route Verification Console
          </h4>
          <p className="text-xs text-slate-300">
            Zero TollGuru API dependency · All-inclusive customer pricing · Strict UNVERIFIED handling for missing rates or GPS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={TOLL_DATABASE_REFERENCE_PDF_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
          >
            <FileText className="w-3.5 h-3.5 text-amber-300" />
            <span>Reference PDF</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <a
            href={TOLL_DATABASE_FULL_JSON_URL}
            download="safarindiacabs_india_toll_database_1674.json"
            className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Primary JSON (1,674)</span>
          </a>
          <button
            type="button"
            onClick={refreshAudit}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Re-Audit</span>
          </button>
        </div>
      </div>

      {/* 6 Database Health KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-slate-400 transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Plazas</div>
          <div className="text-xl font-black font-mono text-slate-950 mt-0.5">
            {s.totalRecords.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] font-semibold text-slate-600 mt-1">
            NHAI {s.nhaiCount} · State {s.stateSourceCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('missing_gps')}
          className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-amber-400 transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">GPS Coordinates</div>
          <div className="text-xl font-black font-mono text-emerald-700 mt-0.5">
            {s.verifiedGpsCount.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] font-bold text-amber-800 mt-1">
            {s.unverifiedGpsTotal} UNVERIFIED ({s.missingGpsCount} missing, {s.invalidGpsCount} invalid)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('missing_car_rate')}
          className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-amber-400 transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Car Rates</div>
          <div className="text-xl font-black font-mono text-emerald-700 mt-0.5">
            {s.verifiedCarCount.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] font-bold text-amber-800 mt-1">
            {s.unverifiedCarCount} UNVERIFIED / Missing
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('missing_commercial')}
          className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-amber-400 transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">LCV / Bus / MA</div>
          <div className="text-xl font-black font-mono text-sky-800 mt-0.5">
            {s.verifiedLcvCount.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] font-semibold text-slate-600 mt-1">
            Bus {s.verifiedBusCount} · MA {s.verifiedMultiAxleCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('closed_loop')}
          className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-amber-400 transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Closed-Loop Expwy</div>
          <div className="text-xl font-black font-mono text-amber-700 mt-0.5">
            {s.closedLoopCount}
          </div>
          <div className="text-[10px] font-semibold text-slate-600 mt-1">
            Marked UNVERIFIED (not ₹0)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('duplicates')}
          className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-sky-400 transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Nearby Clusters</div>
          <div className="text-xl font-black font-mono text-slate-900 mt-0.5">
            {s.duplicateClusterPairs}
          </div>
          <div className="text-[10px] font-semibold text-emerald-700 mt-1">
            Auto-deduplicated on route
          </div>
        </button>
      </div>

      {/* Live Route & Vehicle Toll Tester */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
        <button
          type="button"
          onClick={() => setShowTester((v) => !v)}
          className="w-full px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <Navigation className="w-4 h-4 text-sky-700" />
            <span className="text-xs sm:text-sm font-extrabold text-slate-900">
              Live Route &amp; Vehicle Category Toll Tester
            </span>
          </div>
          <span className="text-xs font-bold text-sky-700">{showTester ? 'Hide Tester' : 'Open Tester'}</span>
        </button>

        {showTester && (
          <div className="p-4 space-y-4">
            {/* Quick Indian Corridor Presets */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TEST_ROUTES.map((rt) => (
                <button
                  key={rt.label}
                  type="button"
                  onClick={() => handleRunRouteTest(rt.pickup, rt.drop)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-800 text-[11px] font-bold transition cursor-pointer"
                >
                  {rt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <input
                type="text"
                value={testPickup}
                onChange={(e) => setTestPickup(e.target.value)}
                placeholder="Pickup City"
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900"
              />
              <input
                type="text"
                value={testDrop}
                onChange={(e) => setTestDrop(e.target.value)}
                placeholder="Drop City"
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900"
              />
              <select
                value={testCategory}
                onChange={(e) => setTestCategory(e.target.value as TollVehicleCategory)}
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 bg-white"
              >
                {Object.entries(VEHICLE_CATEGORY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <select
                value={testTripType}
                onChange={(e) => setTestTripType(e.target.value as any)}
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 bg-white"
              >
                <option value="oneway">One-Way (Single)</option>
                <option value="roundtrip_24h">Round Trip (Within 24h Return)</option>
                <option value="roundtrip_multiday">Round Trip (Multi-Day 2×)</option>
              </select>
              <button
                type="button"
                disabled={isTestingRoute}
                onClick={() => handleRunRouteTest()}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-amber-400 text-white hover:text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-60"
              >
                {isTestingRoute ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Scanning...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Analyze Route Tolls</span>
                  </>
                )}
              </button>
            </div>

            {testError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
                {testError}
              </div>
            )}

            {testResult && testRouteMeta && (
              <div className="space-y-3 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-bold text-slate-900">
                    {testRouteMeta.summary} ·{' '}
                    <span className="font-mono">{testRouteMeta.distanceKm} KM</span> ·{' '}
                    <span className="text-slate-500">Provider: {testRouteMeta.provider}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-extrabold ${
                        testResult.verificationStatus === 'VERIFIED'
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {testResult.verificationStatus}
                    </span>
                    <span className="text-[11px] font-bold text-slate-600">
                      {testResult.plazaCount} Plazas · {testResult.duplicatesRemoved} Duplicates Suppressed
                    </span>
                  </div>
                </div>

                {/* Cross-Vehicle Comparison Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['car', 'lcv', 'bus', 'multiaxle'] as const).map((cat) => {
                    const summary = testResult.totalsByCategory?.[cat];
                    const isSelectedCat = cat === testCategory;
                    return (
                      <div
                        key={cat}
                        className={`p-2.5 rounded-xl border ${
                          isSelectedCat
                            ? 'bg-sky-50 border-sky-300'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="text-[10px] font-bold uppercase text-slate-500">
                          {cat === 'car'
                            ? 'Car / SUV'
                            : cat === 'lcv'
                            ? 'LCV / Tempo'
                            : cat === 'bus'
                            ? 'Bus / 2-Axle'
                            : 'Multi-Axle'}
                        </div>
                        <div className="text-base font-black font-mono text-slate-950 mt-0.5">
                          {summary?.status === 'UNVERIFIED'
                            ? 'UNVERIFIED'
                            : `₹${(summary?.verifiedTotal || 0).toLocaleString('en-IN')}`}
                        </div>
                        {summary && summary.unverifiedCount > 0 && (
                          <div className="text-[10px] font-bold text-amber-800">
                            +{summary.unverifiedCount} plaza(s) UNVERIFIED
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {testResult.unverifiedReason && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
                    {testResult.unverifiedReason}
                  </div>
                )}

                {testResult.plazas.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-3 py-2"># / KM</th>
                          <th className="px-3 py-2">Toll Plaza</th>
                          <th className="px-3 py-2">NH / State</th>
                          <th className="px-3 py-2">Road Offset</th>
                          <th className="px-3 py-2 text-right">Applied Rate</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {testResult.plazas.map((p, idx) => (
                          <tr key={p.id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                              {idx + 1} · {p.kmFromStart} km
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-bold text-slate-900">{p.name}</div>
                              <div className="text-[10px] text-slate-500">
                                ID #{p.id} · {p.dataSource.toUpperCase()} ({p.dataConfidence})
                              </div>
                            </td>
                            <td className="px-3 py-2 text-[11px] text-slate-700">
                              {p.road} · {p.state}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                              {Math.round(p.distanceToRouteKm * 1000)}m
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {p.status === 'VERIFIED' && p.rateApplied !== null ? (
                                <span className="font-extrabold text-emerald-700">
                                  ₹{p.rateApplied.toLocaleString('en-IN')}
                                  <span className="text-[10px] text-slate-500 ml-1">({p.rateType})</span>
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                                  UNVERIFIED ({p.unverifiedReason || 'missing'})
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Directory Search & Filter Controls */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search plaza name, ID, code, NH, location..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900"
            />
          </div>

          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 bg-white"
          >
            <option value="ALL">All States ({s.totalRecords})</option>
            {audit.states.map((st) => (
              <option key={st.state} value={st.state}>
                {st.state} ({st.count})
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 bg-white"
          >
            <option value="all">All Sources (NHAI + State)</option>
            <option value="nhai">NHAI Only ({s.nhaiCount})</option>
            <option value="state">State Highway Only ({s.stateSourceCount})</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 bg-white"
          >
            <option value="all">All Data Statuses ({s.totalRecords})</option>
            <option value="verified">Verified GPS + Car Rate</option>
            <option value="missing_gps">Missing / Invalid GPS ({s.unverifiedGpsTotal})</option>
            <option value="missing_car_rate">Missing / Unverified Car Rate ({s.unverifiedCarCount})</option>
            <option value="missing_commercial">Missing LCV / Bus / MA Rates ({s.unverifiedLcvCount})</option>
            <option value="closed_loop">Closed-Loop Expressways ({s.closedLoopCount})</option>
            <option value="duplicates">Duplicate Proximity &lt;500m ({s.duplicateAffectedPlazas})</option>
            <option value="partial">Partial Confidence Records</option>
            <option value="inactive">Inactive Plazas ({s.inactiveCount})</option>
            <option value="overridden">Admin Overridden ({s.overrideCount})</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            Showing <strong className="text-slate-900">{filteredRecords.length.toLocaleString('en-IN')}</strong> of{' '}
            <strong className="text-slate-900">{s.totalRecords.toLocaleString('en-IN')}</strong> toll plazas
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setStateFilter('ALL');
                  setSourceFilter('all');
                  setSearchQuery('');
                }}
                className="ml-2 text-sky-700 font-bold underline cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono font-bold text-slate-800">
              Page {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Paginated Toll Records Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs min-w-[820px]">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5">ID / Toll Plaza</th>
                <th className="px-3 py-2.5">State &amp; NH</th>
                <th className="px-3 py-2.5">GPS Location</th>
                <th className="px-3 py-2.5">Car / SUV</th>
                <th className="px-3 py-2.5">LCV / Tempo</th>
                <th className="px-3 py-2.5">Bus</th>
                <th className="px-3 py-2.5">Multi-Axle</th>
                <th className="px-3 py-2.5 text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedRecords.map((rec) => (
                <tr key={rec.id} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 max-w-[230px]">
                    <div className="font-extrabold text-slate-900 truncate" title={rec.name}>
                      {rec.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px]">
                      <span className="font-mono text-slate-500">#{rec.id}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded font-bold uppercase ${
                          rec.source === 'nhai'
                            ? 'bg-sky-50 text-sky-800 border border-sky-200'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {rec.source}
                      </span>
                      {rec.isClosedLoop && (
                        <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 font-bold">
                          Closed-Loop
                        </span>
                      )}
                      {rec.isNearDuplicate && (
                        <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-900 font-bold">
                          Dup &lt;500m
                        </span>
                      )}
                      {rec.hasOverride && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-900 font-bold">
                          Overridden
                        </span>
                      )}
                      {!rec.active && (
                        <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 font-bold">
                          Inactive
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-800">{rec.state}</div>
                    <div className="text-[10px] text-slate-500">
                      {rec.nhNo ? `NH-${String(rec.nhNo).replace(/^NH[-\s]*/i, '')}` : rec.projectType || 'State Hwy'}
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    {rec.gpsStatus === 'VERIFIED' && rec.lat !== null && rec.lng !== null ? (
                      <a
                        href={`https://www.google.com/maps?q=${rec.lat},${rec.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-700 hover:underline"
                      >
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>
                          {rec.lat.toFixed(4)}, {rec.lng.toFixed(4)}
                        </span>
                      </a>
                    ) : (
                      <div>
                        <span className="inline-block px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-extrabold">
                          UNVERIFIED GPS
                        </span>
                        <div className="text-[10px] text-rose-700 mt-0.5">{rec.gpsReason}</div>
                      </div>
                    )}
                  </td>

                  <td className="px-3 py-2.5">
                    {formatRateCell(rec.rates.car.single, rec.rates.car.return24h, rec.rates.car.status)}
                  </td>
                  <td className="px-3 py-2.5">
                    {formatRateCell(rec.rates.lcv.single, rec.rates.lcv.return24h, rec.rates.lcv.status)}
                  </td>
                  <td className="px-3 py-2.5">
                    {formatRateCell(rec.rates.bus.single, rec.rates.bus.return24h, rec.rates.bus.status)}
                  </td>
                  <td className="px-3 py-2.5">
                    {formatRateCell(
                      rec.rates.multiaxle.single,
                      rec.rates.multiaxle.return24h,
                      rec.rates.multiaxle.status
                    )}
                  </td>

                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => openEditor(rec)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-amber-400 text-slate-800 hover:text-slate-950 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Inspect</span>
                    </button>
                  </td>
                </tr>
              ))}
              {paginatedRecords.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                    No toll plazas match your current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Detail & Admin Override Modal/Drawer */}
      {editingPlaza && (
        <div className="fixed inset-0 z-[1000010] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-amber-300 uppercase">
                  Toll Plaza #{editingPlaza.id} · {editingPlaza.source.toUpperCase()} ({editingPlaza.confidence})
                </div>
                <h5 className="text-sm font-black truncate">{editingPlaza.name}</h5>
              </div>
              <button
                type="button"
                onClick={() => setEditingPlaza(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOverride} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200 text-[11px]">
                <div>
                  <span className="text-slate-500 block">State / Highway</span>
                  <strong className="text-slate-900">
                    {editingPlaza.state} · {editingPlaza.nhNo ? `NH-${editingPlaza.nhNo}` : 'State'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Code / Lanes</span>
                  <strong className="text-slate-900">
                    {editingPlaza.code || '—'} · {editingPlaza.tollLanes || '—'}
                  </strong>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500 block">Location / Chainage</span>
                  <strong className="text-slate-800">
                    {editingPlaza.location || '—'} {editingPlaza.chainage ? `(${editingPlaza.chainage})` : ''}
                  </strong>
                </div>
              </div>

              {overrideSavedNotice && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{overrideSavedNotice}</span>
                </div>
              )}

              <div className="space-y-2">
                <div className="font-extrabold text-slate-800 uppercase tracking-wider text-[11px]">
                  GPS Coordinates (India Verified Bounds: Lat 6–38, Lng 67–98)
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Latitude</label>
                    <input
                      type="text"
                      value={overrideForm.lat}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, lat: e.target.value }))}
                      placeholder="e.g. 28.4012"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Longitude</label>
                    <input
                      type="text"
                      value={overrideForm.lng}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, lng: e.target.value }))}
                      placeholder="e.g. 77.0112"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-extrabold text-slate-800 uppercase tracking-wider text-[11px]">
                  Verified Toll Rates (INR · Leave blank if UNVERIFIED)
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Car Single (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.carSingle}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, carSingle: e.target.value }))}
                      placeholder="UNVERIFIED"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Car 24h Return (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.carReturn}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, carReturn: e.target.value }))}
                      placeholder="24h Return"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">LCV / Tempo Single (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.lcvSingle}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, lcvSingle: e.target.value }))}
                      placeholder="UNVERIFIED"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">LCV 24h Return (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.lcvReturn}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, lcvReturn: e.target.value }))}
                      placeholder="24h Return"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Bus Single (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.busSingle}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, busSingle: e.target.value }))}
                      placeholder="UNVERIFIED"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Bus 24h Return (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.busReturn}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, busReturn: e.target.value }))}
                      placeholder="24h Return"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Multi-Axle Single (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.maSingle}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, maSingle: e.target.value }))}
                      placeholder="UNVERIFIED"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Multi-Axle 24h Return (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={overrideForm.maReturn}
                      onChange={(e) => setOverrideForm((f) => ({ ...f, maReturn: e.target.value }))}
                      placeholder="24h Return"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideForm.active}
                  onChange={(e) => setOverrideForm((f) => ({ ...f, active: e.target.checked }))}
                  className="accent-emerald-600"
                />
                <span>Plaza Active in Route Detection</span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                {editingPlaza.hasOverride ? (
                  <button
                    type="button"
                    onClick={() => handleResetOverride(editingPlaza.id)}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-rose-100 text-rose-700 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset to DB Default</span>
                  </button>
                ) : (
                  <span className="text-[10px] text-slate-500">
                    Overrides apply immediately to live fares in this browser.
                  </span>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPlaza(null)}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-amber-400 text-white hover:text-slate-950 font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Verified Override</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
