import type { DailyConsumptionPoint } from '../types/supply';

export type { DailyConsumptionPoint };

/**
 * Generator parameters for synthetic historical consumption.
 * Clearly separated from forecast inputs: the forecast module NEVER reads these parameters;
 * it receives only the resulting DailyConsumptionPoint[] array.
 */
export interface ConsumptionGeneratorSpec {
  facilityId: string;
  medicineId: string;
  /** Target mean daily consumption level (units/day). */
  level: number;
  /** Linear daily trend slope (units/day per day). */
  trendPerDay: number;
  /** 7-element weekly seasonality multipliers (Mon..Sun, mean ~1.0). */
  weeklyPattern: [number, number, number, number, number, number, number];
  /** Annual seasonal amplitude (0 = flat, 0.35 = ±35% monsoon/summer wave). */
  seasonalAmplitude: number;
  /** Relative Gaussian-like noise scale (fraction of level). */
  noiseScale: number;
  /** Fraction of days with zero demand (for intermittent items like Antivenom). */
  zeroRate: number;
  /** Number of daily observations generated (default 365; <56 for new medicines). */
  historyDays: number;
  /** Optional outbreak/campaign spike windows (day index offsets from end). */
  spikeWindows?: Array<{ startDaysAgo: number; durationDays: number; multiplier: number }>;
  /** Optional regime shift near end to create genuine model degradation for backtest demotion. */
  erraticVarianceBoost?: number;
}

/** Pure, deterministic Mulberry32 PRNG (no Math.random()). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic 32-bit FNV-1a string hash for PRNG seeding. */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Format UTC date offset days ago from a fixed reference date (default 2026-12-08) without Date.now(). */
function formatOffsetDate(referenceIso: string, daysAgo: number): string {
  const [y, m, d] = referenceIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() - daysAgo);
  return dt.toISOString().slice(0, 10);
}

const DEFAULT_WEEKLY: [number, number, number, number, number, number, number] = [
  1.06, 1.04, 1.02, 1.0, 1.02, 0.98, 0.88,
];

/**
 * Generate a deterministic daily consumption time series from generator parameters.
 * No Date.now() or Math.random(); identical spec + seed always yields identical output.
 */
export function generateSeriesFromSpec(
  spec: ConsumptionGeneratorSpec,
  referenceDate = '2026-12-08',
  seedOverride?: number
): DailyConsumptionPoint[] {
  const seed = seedOverride ?? hashSeed(`${spec.facilityId}::${spec.medicineId}::v2`);
  const rng = mulberry32(seed);
  const n = Math.max(7, spec.historyDays);
  const points: DailyConsumptionPoint[] = [];

  for (let i = 0; i < n; i++) {
    const daysAgo = n - 1 - i;
    const dayOfWeek = i % 7;
    const seasonal = 1 + spec.seasonalAmplitude * Math.sin((2 * Math.PI * i) / 365 - Math.PI / 3);
    const weekly = spec.weeklyPattern[dayOfWeek] ?? 1.0;
    const trend = spec.trendPerDay * (i - n / 2);

    // Check if inside an outbreak/campaign spike window
    let spikeMult = 1.0;
    let isSpike = false;
    if (spec.spikeWindows) {
      for (const win of spec.spikeWindows) {
        if (daysAgo <= win.startDaysAgo && daysAgo > win.startDaysAgo - win.durationDays) {
          spikeMult = win.multiplier;
          isSpike = true;
        }
      }
    }

    // Approximate zero-mean normal noise via Box-Muller-like sum of 3 uniforms
    const u = rng() + rng() + rng() - 1.5;
    const noiseFactor =
      spec.erraticVarianceBoost && daysAgo < 45
        ? spec.noiseScale * spec.erraticVarianceBoost
        : spec.noiseScale;

    let dispensed: number;
    if (spec.zeroRate > 0 && rng() < spec.zeroRate) {
      dispensed = 0;
    } else {
      // Scale non-zero days up by 1/(1 - zeroRate) so the overall mean equals spec.level
      const nonZeroBase =
        spec.zeroRate > 0 && spec.zeroRate < 0.95 ? spec.level / (1 - spec.zeroRate) : spec.level;
      const raw =
        (nonZeroBase + trend) * seasonal * weekly * spikeMult + u * nonZeroBase * noiseFactor;
      dispensed = Math.max(0, Number(raw.toFixed(2)));
    }

    points.push({
      dayIndex: i,
      date: formatOffsetDate(referenceDate, daysAgo),
      dispensed,
      isSpike,
    });
  }

  return points;
}

const FLAT_WEEKLY: [number, number, number, number, number, number, number] = [
  1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0,
];

function makeSpec(
  facilityId: string,
  medicineId: string,
  level: number,
  opts: Partial<Omit<ConsumptionGeneratorSpec, 'facilityId' | 'medicineId' | 'level'>> = {}
): ConsumptionGeneratorSpec {
  return {
    facilityId,
    medicineId,
    level,
    trendPerDay: opts.trendPerDay ?? 0,
    weeklyPattern: opts.weeklyPattern ?? DEFAULT_WEEKLY,
    seasonalAmplitude: opts.seasonalAmplitude ?? 0.04,
    noiseScale: opts.noiseScale ?? 0.12,
    zeroRate: opts.zeroRate ?? 0,
    historyDays: opts.historyDays ?? 365,
    spikeWindows: opts.spikeWindows,
    erraticVarianceBoost: opts.erraticVarianceBoost,
  };
}

/**
 * Generator specs for the 5-facility × 16-medicine seed network.
 * Tuned so real fitted forecasts naturally reproduce the Section 9 worked examples
 * (Medicine X: A≈1.25/d, B≈2.0/d, C≈1.0/d; Medicine Y: A≈2.0/d, B≈1.0/d, C≈1.5/d;
 * Medicine Z: C≈2.0/d) while exhibiting genuine Croston intermittency, Level 0 new items,
 * Level 3 seasonal cycles, and backtest-driven model demotion.
 */
export const SEED_CONSUMPTION_SPECS: ConsumptionGeneratorSpec[] = [
  // Medicine X (Insulin Glargine 100 IU — steady chronic demand; low noise so SES fits near exact worked-example levels)
  makeSpec('fac-a', 'med-x', 1.25, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.01,
    noiseScale: 0.06,
  }),
  makeSpec('fac-b', 'med-x', 2.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.01,
    noiseScale: 0.06,
  }),
  makeSpec('fac-c', 'med-x', 1.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.01,
    noiseScale: 0.06,
  }),
  makeSpec('fac-d', 'med-x', 1.5, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.01,
    noiseScale: 0.06,
  }),
  makeSpec('fac-e', 'med-x', 0.5, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.01,
    noiseScale: 0.08,
  }),

  // Medicine Y (Co-Amoxiclav 625mg — steady baseline + mild seasonal)
  makeSpec('fac-a', 'med-y', 2.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.03,
    noiseScale: 0.08,
  }),
  makeSpec('fac-b', 'med-y', 1.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.03,
    noiseScale: 0.08,
  }),
  makeSpec('fac-c', 'med-y', 1.5, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.03,
    noiseScale: 0.08,
  }),
  makeSpec('fac-d', 'med-y', 1.8, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.03,
    noiseScale: 0.08,
  }),
  makeSpec('fac-e', 'med-y', 1.2, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.03,
    noiseScale: 0.08,
  }),

  // Medicine Z (Metformin SR 500mg — chronic NCD steady dispensing)
  makeSpec('fac-a', 'med-z', 1.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.02,
    noiseScale: 0.07,
  }),
  makeSpec('fac-b', 'med-z', 1.5, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.02,
    noiseScale: 0.07,
  }),
  makeSpec('fac-c', 'med-z', 2.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.02,
    noiseScale: 0.07,
  }),
  makeSpec('fac-d', 'med-z', 1.2, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.02,
    noiseScale: 0.07,
  }),
  makeSpec('fac-e', 'med-z', 1.0, {
    weeklyPattern: FLAT_WEEKLY,
    seasonalAmplitude: 0.02,
    noiseScale: 0.07,
  }),

  // Snake Antivenom (Genuine >60% zero-demand days -> Level 2 Croston SBA selected from data!)
  makeSpec('fac-a', 'med-antivenom', 0.8, {
    zeroRate: 0.65,
    seasonalAmplitude: 0.25,
    noiseScale: 0.22,
  }),
  makeSpec('fac-b', 'med-antivenom', 0.6, {
    zeroRate: 0.68,
    seasonalAmplitude: 0.25,
    noiseScale: 0.22,
  }),
  makeSpec('fac-c', 'med-antivenom', 1.0, {
    zeroRate: 0.62,
    seasonalAmplitude: 0.28,
    noiseScale: 0.24,
  }),
  makeSpec('fac-d', 'med-antivenom', 0.5, {
    zeroRate: 0.7,
    seasonalAmplitude: 0.22,
    noiseScale: 0.22,
  }),
  makeSpec('fac-e', 'med-antivenom', 0.4, {
    zeroRate: 0.72,
    seasonalAmplitude: 0.22,
    noiseScale: 0.22,
  }),

  // Adrenaline (Emergency ICU — steady + occasional spikes)
  makeSpec('fac-a', 'med-adrenaline', 3.0, {
    noiseScale: 0.18,
    spikeWindows: [{ startDaysAgo: 40, durationDays: 4, multiplier: 1.5 }],
  }),
  makeSpec('fac-b', 'med-adrenaline', 3.5, { noiseScale: 0.18 }),
  makeSpec('fac-c', 'med-adrenaline', 0.8, { noiseScale: 0.2 }),
  makeSpec('fac-d', 'med-adrenaline', 1.5, { noiseScale: 0.18 }),
  makeSpec('fac-e', 'med-adrenaline', 0.7, { noiseScale: 0.2 }),

  // Anti-TB 4FDC (Steady DOTS vertical programme)
  makeSpec('fac-a', 'med-tb', 2.5, { noiseScale: 0.1 }),
  makeSpec('fac-b', 'med-tb', 2.0, { noiseScale: 0.1 }),
  makeSpec('fac-c', 'med-tb', 1.5, { noiseScale: 0.12 }),
  makeSpec('fac-d', 'med-tb', 1.2, { noiseScale: 0.12 }),
  makeSpec('fac-e', 'med-tb', 1.0, { noiseScale: 0.12 }),

  // Ceftriaxone (Fac D has erratic variance regime shift so backtest naturally demotes model!)
  makeSpec('fac-a', 'med-ceftriaxone', 4.0, { noiseScale: 0.14 }),
  makeSpec('fac-b', 'med-ceftriaxone', 5.0, { noiseScale: 0.14 }),
  makeSpec('fac-c', 'med-ceftriaxone', 1.5, { noiseScale: 0.16 }),
  makeSpec('fac-d', 'med-ceftriaxone', 2.5, { noiseScale: 0.28, erraticVarianceBoost: 3.2 }),
  makeSpec('fac-e', 'med-ceftriaxone', 1.8, { noiseScale: 0.16 }),

  // Oxytocin (Maternal cold-chain)
  makeSpec('fac-a', 'med-oxytocin', 2.5, { noiseScale: 0.14 }),
  makeSpec('fac-b', 'med-oxytocin', 1.8, { noiseScale: 0.14 }),
  makeSpec('fac-c', 'med-oxytocin', 1.0, { noiseScale: 0.16 }),
  makeSpec('fac-d', 'med-oxytocin', 1.4, { noiseScale: 0.15 }),
  makeSpec('fac-e', 'med-oxytocin', 0.8, { noiseScale: 0.16 }),

  // Morphine (Controlled analgesic — moderate zero rate)
  makeSpec('fac-a', 'med-morphine', 1.0, { noiseScale: 0.18, zeroRate: 0.15 }),
  makeSpec('fac-b', 'med-morphine', 1.2, { noiseScale: 0.18, zeroRate: 0.12 }),
  makeSpec('fac-c', 'med-morphine', 0.2, { noiseScale: 0.2, zeroRate: 0.55 }),
  makeSpec('fac-d', 'med-morphine', 0.4, { noiseScale: 0.2, zeroRate: 0.45 }),
  makeSpec('fac-e', 'med-morphine', 0.2, { noiseScale: 0.2, zeroRate: 0.55 }),

  // Enoxaparin (New medicine: only 28 days history -> Level 0 Peer/Moving Average selected from length!)
  makeSpec('fac-a', 'med-enoxaparin', 1.6, { historyDays: 28, noiseScale: 0.2 }),
  makeSpec('fac-b', 'med-enoxaparin', 2.0, { historyDays: 28, noiseScale: 0.2 }),
  makeSpec('fac-c', 'med-enoxaparin', 0.4, { historyDays: 28, noiseScale: 0.22 }),
  makeSpec('fac-d', 'med-enoxaparin', 0.8, { historyDays: 28, noiseScale: 0.22 }),
  makeSpec('fac-e', 'med-enoxaparin', 0.4, { historyDays: 28, noiseScale: 0.22 }),

  // ORS (Strong monsoon seasonal wave -> Level 3 Seasonal Regression evaluated on backtest!)
  makeSpec('fac-a', 'med-ors', 5.0, {
    seasonalAmplitude: 0.42,
    noiseScale: 0.12,
    spikeWindows: [{ startDaysAgo: 70, durationDays: 10, multiplier: 1.45 }],
  }),
  makeSpec('fac-b', 'med-ors', 4.5, { seasonalAmplitude: 0.4, noiseScale: 0.12 }),
  makeSpec('fac-c', 'med-ors', 3.5, { seasonalAmplitude: 0.44, noiseScale: 0.14 }),
  makeSpec('fac-d', 'med-ors', 3.0, { seasonalAmplitude: 0.4, noiseScale: 0.14 }),
  makeSpec('fac-e', 'med-ors', 2.5, { seasonalAmplitude: 0.38, noiseScale: 0.14 }),

  // Amlodipine
  makeSpec('fac-a', 'med-amlodipine', 6.0, { noiseScale: 0.1 }),
  makeSpec('fac-b', 'med-amlodipine', 5.5, { noiseScale: 0.1 }),
  makeSpec('fac-c', 'med-amlodipine', 2.5, { noiseScale: 0.12 }),
  makeSpec('fac-d', 'med-amlodipine', 3.0, { noiseScale: 0.12 }),
  makeSpec('fac-e', 'med-amlodipine', 2.0, { noiseScale: 0.12 }),

  // Paracetamol (Low-cost high-volume; E triggers generic transfer-cost-exceeds-buy-cost!)
  makeSpec('fac-a', 'med-paracetamol', 8.0, { noiseScale: 0.14 }),
  makeSpec('fac-b', 'med-paracetamol', 7.0, { noiseScale: 0.14 }),
  makeSpec('fac-c', 'med-paracetamol', 4.0, { noiseScale: 0.15 }),
  makeSpec('fac-d', 'med-paracetamol', 4.5, { noiseScale: 0.15 }),
  makeSpec('fac-e', 'med-paracetamol', 3.5, { noiseScale: 0.15 }),

  // Vitamin B-Complex
  makeSpec('fac-a', 'med-vitb', 3.0, { noiseScale: 0.12 }),
  makeSpec('fac-b', 'med-vitb', 2.5, { noiseScale: 0.12 }),
  makeSpec('fac-c', 'med-vitb', 1.5, { noiseScale: 0.14 }),
  makeSpec('fac-d', 'med-vitb', 1.8, { noiseScale: 0.14 }),
  makeSpec('fac-e', 'med-vitb', 1.0, { noiseScale: 0.14 }),

  // Salbutamol
  makeSpec('fac-a', 'med-salbutamol', 2.4, { seasonalAmplitude: 0.25, noiseScale: 0.14 }),
  makeSpec('fac-b', 'med-salbutamol', 2.8, { seasonalAmplitude: 0.25, noiseScale: 0.14 }),
  makeSpec('fac-c', 'med-salbutamol', 1.2, { seasonalAmplitude: 0.28, noiseScale: 0.16 }),
  makeSpec('fac-d', 'med-salbutamol', 1.5, { seasonalAmplitude: 0.25, noiseScale: 0.15 }),
  makeSpec('fac-e', 'med-salbutamol', 1.0, { seasonalAmplitude: 0.25, noiseScale: 0.16 }),

  // Azithromycin
  makeSpec('fac-a', 'med-azithro', 3.2, { seasonalAmplitude: 0.16, noiseScale: 0.14 }),
  makeSpec('fac-b', 'med-azithro', 3.0, { seasonalAmplitude: 0.16, noiseScale: 0.14 }),
  makeSpec('fac-c', 'med-azithro', 1.6, { seasonalAmplitude: 0.16, noiseScale: 0.15 }),
  makeSpec('fac-d', 'med-azithro', 2.0, { seasonalAmplitude: 0.16, noiseScale: 0.15 }),
  makeSpec('fac-e', 'med-azithro', 1.4, { seasonalAmplitude: 0.16, noiseScale: 0.15 }),
];

let cachedSeedSeries: Record<string, DailyConsumptionPoint[]> | null = null;

/** Generate (and memoize) the full synthetic 365-day seed consumption dataset. */
export function getSeedConsumptionSeries(
  referenceDate = '2026-12-08'
): Record<string, DailyConsumptionPoint[]> {
  if (cachedSeedSeries && referenceDate === '2026-12-08') {
    return cachedSeedSeries;
  }
  const map: Record<string, DailyConsumptionPoint[]> = {};
  for (const spec of SEED_CONSUMPTION_SPECS) {
    map[`${spec.facilityId}:${spec.medicineId}`] = generateSeriesFromSpec(spec, referenceDate);
  }
  if (referenceDate === '2026-12-08') {
    cachedSeedSeries = map;
  }
  return map;
}
