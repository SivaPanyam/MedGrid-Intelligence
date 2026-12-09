import {
  BACKTEST_HORIZON_DAYS,
  DEFAULT_PREDICTION_INTERVAL_LEVEL,
  INTERMITTENT_ZERO_RATE_THRESHOLD,
  MIN_HISTORY_DAYS_FOR_MODEL,
  SEASONAL_STRENGTH_THRESHOLD,
  WAPE_IMPROVEMENT_MARGIN,
} from '../../config/constants';
import type { DailyConsumptionPoint } from '../../data/generateConsumption';
import type { ForecastMethodLevel, HistoricalDayPoint } from '../../types/supply';
import { predictionInterval, rollingOriginBacktest, type BacktestMetrics } from './backtest';
import { getCachedForecast, hashConsumptionSeries, setCachedForecast } from './cache';
import { runForecastMethod, type ForecastMethodId } from './methods';

export { clearForecastCache, getForecastCacheStats, hashConsumptionSeries } from './cache';
export {
  naive,
  seasonalNaive,
  movingAverage,
  simpleExponentialSmoothing,
  croston,
  crostonSBA,
  seasonalRegression,
  runForecastMethod,
  type ForecastMethodId,
} from './methods';
export {
  computeWape,
  computeBias,
  rollingOriginBacktest,
  predictionInterval,
  type BacktestMetrics,
  type PredictionIntervalResult,
} from './backtest';

export interface MethodSelection {
  level: ForecastMethodLevel;
  method: ForecastMethodId;
  label: string;
  zeroRate: number;
  seasonalStrength: number;
  cv: number;
}

export interface SeriesForecastResult {
  methodLevel: ForecastMethodLevel;
  selectedMethod: ForecastMethodId;
  activeMethod: ForecastMethodId;
  methodLabel: string;
  expectedDailyDemand: number;
  stdDevDaily: number;
  piLowDaily: number;
  piHighDaily: number;
  wapeBaselinePct: number;
  wapeModelPct: number;
  bias: number;
  modelDemoted: boolean;
  spikeDetected: boolean;
  zeroRate: number;
  historyChartPoints: HistoricalDayPoint[];
}

/** Estimate annual/seasonal wave strength directly from the raw numeric series (no metadata!). */
function computeSeasonalStrength(values: number[]): number {
  const n = values.length;
  if (n < 180) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  if (mean <= 1e-6) return 0;

  let sinDot = 0;
  let cosDot = 0;
  let totalVar = 0;
  for (let i = 0; i < n; i++) {
    const centered = values[i] - mean;
    totalVar += centered * centered;
    const angle = (2 * Math.PI * i) / 365;
    sinDot += centered * Math.sin(angle);
    cosDot += centered * Math.cos(angle);
  }
  if (totalVar <= 1e-6) return 0;
  const harmonicEnergy = (2 / n) * (sinDot * sinDot + cosDot * cosDot);
  return Math.min(1, Math.sqrt(Math.max(0, harmonicEnergy / totalVar)));
}

/** Detect an active recent demand spike purely from the tail vs. historical baseline. */
export function detectRecentSpike(values: number[]): boolean {
  if (values.length < 21) return false;
  const recent = values.slice(-7);
  const baseline = values.slice(0, -7);
  const baseMean = baseline.reduce((s, v) => s + v, 0) / baseline.length;
  const baseVar =
    baseline.reduce((s, v) => s + (v - baseMean) ** 2, 0) / Math.max(1, baseline.length - 1);
  const baseStd = Math.sqrt(baseVar);
  const recentMean = recent.reduce((s, v) => s + v, 0) / recent.length;
  return baseMean > 0 && recentMean > baseMean + Math.max(0.25 * baseMean, 1.5 * baseStd);
}

/**
 * Select the candidate forecasting method purely from empirical properties of the series
 * (length, zero-demand rate, seasonal strength, variance)—never from metadata labels.
 */
export function selectMethod(series: number[]): MethodSelection {
  const n = series.length;
  const zeroCount = series.filter((v) => v <= 0).length;
  const zeroRate = n > 0 ? zeroCount / n : 0;
  const mean = n > 0 ? series.reduce((s, v) => s + v, 0) / n : 0;
  const variance = n > 1 ? series.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  const cv = mean > 1e-6 ? Math.sqrt(variance) / mean : 0;
  const seasonalStrength = computeSeasonalStrength(series);

  if (n < MIN_HISTORY_DAYS_FOR_MODEL) {
    return {
      level: 0,
      method: 'moving_average',
      label: 'Level 0 · Short-History Moving Avg',
      zeroRate,
      seasonalStrength,
      cv,
    };
  }
  if (zeroRate >= INTERMITTENT_ZERO_RATE_THRESHOLD) {
    return {
      level: 2,
      method: 'croston_sba',
      label: 'Level 2 · Croston SBA Intermittent',
      zeroRate,
      seasonalStrength,
      cv,
    };
  }
  if (n >= 180 && seasonalStrength >= SEASONAL_STRENGTH_THRESHOLD) {
    return {
      level: 3,
      method: 'seasonal_regression',
      label: 'Level 3 · Seasonal Regression',
      zeroRate,
      seasonalStrength,
      cv,
    };
  }
  return {
    level: 1,
    method: 'ses',
    label: 'Level 1 · Fitted Exp. Smoothing',
    zeroRate,
    seasonalStrength,
    cv,
  };
}

/**
 * Determine whether a candidate model should be demoted to naive baseline based on
 * computed rolling-origin backtest WAPE and required relative improvement margin.
 */
export function shouldDemoteToNaive(
  candidateBacktest: BacktestMetrics,
  naiveBacktest: BacktestMetrics,
  improvementMargin = WAPE_IMPROVEMENT_MARGIN
): boolean {
  if (naiveBacktest.wapePct <= 0) {
    return candidateBacktest.wapePct > 0;
  }
  const relativeImprovement =
    (naiveBacktest.wapePct - candidateBacktest.wapePct) / naiveBacktest.wapePct;
  return relativeImprovement < improvementMargin;
}

/**
 * Fit, backtest, demote-if-needed, and produce real chart history + out-of-sample forecast
 * directly from a DailyConsumptionPoint[] series.
 */
export function forecastSeries(
  points: DailyConsumptionPoint[],
  options: {
    horizon?: number;
    improvementMargin?: number;
    level?: number;
    demandMultiplier?: number;
    forceSpike?: boolean;
  } = {}
): SeriesForecastResult {
  const horizon = options.horizon ?? BACKTEST_HORIZON_DAYS;
  const margin = options.improvementMargin ?? WAPE_IMPROVEMENT_MARGIN;
  const piLevel = options.level ?? DEFAULT_PREDICTION_INTERVAL_LEVEL;
  const multiplier = options.demandMultiplier ?? 1.0;
  const forceSpike = Boolean(options.forceSpike);

  if (points.length === 0) {
    return {
      methodLevel: 0,
      selectedMethod: 'moving_average',
      activeMethod: 'naive',
      methodLabel: 'Level 0 · Peer/Fallback (No History)',
      expectedDailyDemand: Number((1.0 * multiplier).toFixed(2)),
      stdDevDaily: 0.25,
      piLowDaily: Number(Math.max(0.1, 0.7 * multiplier).toFixed(2)),
      piHighDaily: Number((1.3 * multiplier).toFixed(2)),
      wapeBaselinePct: 0,
      wapeModelPct: 0,
      bias: 0,
      modelDemoted: false,
      spikeDetected: forceSpike,
      zeroRate: 0,
      historyChartPoints: [],
    };
  }

  const cacheKey = hashConsumptionSeries(
    points,
    `${horizon}|${margin}|${piLevel}|${multiplier}|${forceSpike ? 1 : 0}`
  );
  const cached = getCachedForecast<SeriesForecastResult>(cacheKey);
  if (cached) {
    return cached;
  }

  const values = points.map((p) => p.dispensed);
  const spikeFlags = points.map((p) => p.isSpike);

  const selection = selectMethod(values);
  const baselineBt = rollingOriginBacktest(values, 'naive', horizon, spikeFlags);
  const candidateBt = rollingOriginBacktest(values, selection.method, horizon, spikeFlags);

  // Level 0 (short history) keeps moving average; Levels 1-3 must beat naive baseline by >= margin
  const demoted = selection.level > 0 && shouldDemoteToNaive(candidateBt, baselineBt, margin);

  const activeMethod: ForecastMethodId = demoted ? 'naive' : selection.method;
  const activeBt = demoted ? baselineBt : candidateBt;

  const spikeDetected =
    Boolean(options.forceSpike) || detectRecentSpike(values) || multiplier >= 1.25;
  const pi = predictionInterval(values, activeMethod, piLevel, spikeDetected, spikeFlags);

  const scaledDemand = Number(Math.max(0.1, pi.pointForecast * multiplier).toFixed(2));
  const scaledLow = Number(Math.max(0.05, pi.low * multiplier).toFixed(2));
  const scaledHigh = Number(Math.max(scaledDemand + 0.05, pi.high * multiplier).toFixed(2));

  // Build real 180-day (or full available) weekly/6-day aggregated chart points from actuals + fitted + out-of-sample
  const activeFit = runForecastMethod(values, activeMethod, spikeFlags);
  const baselineFit = runForecastMethod(values, 'naive', spikeFlags);
  const oosMap = new Map<number, number>();
  for (const pt of activeBt.outOfSamplePoints) {
    oosMap.set(pt.index, pt.predicted);
  }

  const recentSliceStart = Math.max(0, values.length - 180);
  const windowSize = values.length - recentSliceStart > 60 ? 6 : 1;
  const historyChartPoints: HistoricalDayPoint[] = [];

  for (let start = recentSliceStart; start < values.length; start += windowSize) {
    const end = Math.min(values.length, start + windowSize);
    const len = end - start;
    let dispSum = 0;
    let baseSum = 0;
    let modSum = 0;
    let anySpike = false;
    let anyOos = false;

    for (let i = start; i < end; i++) {
      dispSum += values[i];
      baseSum += baselineFit.fitted[i] ?? values[i];
      const oosPred = oosMap.get(i);
      if (typeof oosPred === 'number') {
        modSum += oosPred;
        anyOos = true;
      } else {
        modSum += activeFit.fitted[i] ?? values[i];
      }
      if (spikeFlags[i]) anySpike = true;
    }

    const avgMod = modSum / len;
    historyChartPoints.push({
      dayIndex: historyChartPoints.length,
      dateLabel: points[end - 1].date.slice(5), // MM-DD real date label
      dispensed: Number((dispSum / len).toFixed(2)),
      forecastBaseline: Number((baseSum / len).toFixed(2)),
      forecastModel: Number(avgMod.toFixed(2)),
      piLow: anyOos ? Number(Math.max(0, avgMod - pi.halfWidth).toFixed(2)) : undefined,
      piHigh: anyOos ? Number((avgMod + pi.halfWidth).toFixed(2)) : undefined,
      isSpike: anySpike,
      isOutOfSample: anyOos,
    });
  }

  const result: SeriesForecastResult = {
    methodLevel: selection.level,
    selectedMethod: selection.method,
    activeMethod,
    methodLabel: demoted ? `${selection.label} (Demoted → Naive)` : selection.label,
    expectedDailyDemand: scaledDemand,
    stdDevDaily: Number((activeBt.residualStdDev * multiplier).toFixed(3)),
    piLowDaily: scaledLow,
    piHighDaily: scaledHigh,
    wapeBaselinePct: baselineBt.wapePct,
    wapeModelPct: candidateBt.wapePct,
    bias: activeBt.bias,
    modelDemoted: demoted,
    spikeDetected,
    zeroRate: Number(selection.zeroRate.toFixed(3)),
    historyChartPoints,
  };

  setCachedForecast(cacheKey, result);
  return result;
}
