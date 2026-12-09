import { BACKTEST_HORIZON_DAYS, DEFAULT_PREDICTION_INTERVAL_LEVEL } from '../../config/constants';
import { runForecastMethod, type ForecastMethodId } from './methods';

export interface BacktestMetrics {
  method: ForecastMethodId;
  wapePct: number;
  bias: number;
  mae: number;
  residualStdDev: number;
  residuals: number[];
  evaluatedCount: number;
  outOfSamplePoints: Array<{
    index: number;
    actual: number;
    predicted: number;
  }>;
}

export interface PredictionIntervalResult {
  pointForecast: number;
  low: number;
  high: number;
  halfWidth: number;
  residualStdDev: number;
  level: number;
  spikeWidened: boolean;
}

/** Weighted Absolute Percentage Error (WAPE = sum(|a - p|) / sum(|a|) * 100). */
export function computeWape(actuals: number[], predicted: number[]): number {
  const n = Math.min(actuals.length, predicted.length);
  if (n === 0) return 0;
  let absErrorSum = 0;
  let actualSum = 0;
  for (let i = 0; i < n; i++) {
    absErrorSum += Math.abs(actuals[i] - predicted[i]);
    actualSum += Math.abs(actuals[i]);
  }
  if (actualSum <= 1e-9) {
    return absErrorSum <= 1e-9 ? 0 : 100;
  }
  return Number(((absErrorSum / actualSum) * 100).toFixed(1));
}

/** Mean signed forecast bias (mean(predicted - actual)). Positive = over-forecasting. */
export function computeBias(actuals: number[], predicted: number[]): number {
  const n = Math.min(actuals.length, predicted.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += predicted[i] - actuals[i];
  }
  return Number((sum / n).toFixed(3));
}

/**
 * Rolling-origin out-of-sample backtest.
 * Steps an expanding training window forward in `horizon`-day folds over the tail of the series
 * and computes true out-of-sample WAPE, bias, MAE, and residual standard deviation.
 */
export function rollingOriginBacktest(
  series: number[],
  method: ForecastMethodId,
  horizon = BACKTEST_HORIZON_DAYS,
  spikeFlags?: boolean[]
): BacktestMetrics {
  const n = series.length;
  const h = Math.max(1, horizon);

  if (n < 10) {
    return {
      method,
      wapePct: 0,
      bias: 0,
      mae: 0,
      residualStdDev: 0.15,
      residuals: [],
      evaluatedCount: 0,
      outOfSamplePoints: [],
    };
  }

  // Evaluate over up to the last 56 observations (at least 14 observations held for initial training)
  const minTrain = Math.max(7, Math.min(n - h, Math.floor(n * 0.6)));
  const testStart = Math.max(minTrain, n - 56);
  const actuals: number[] = [];
  const predicted: number[] = [];
  const residuals: number[] = [];
  const outOfSamplePoints: Array<{ index: number; actual: number; predicted: number }> = [];

  for (let origin = testStart; origin < n; origin += h) {
    const trainSlice = series.slice(0, origin);
    const trainSpikes = spikeFlags ? spikeFlags.slice(0, origin) : undefined;
    const fit = runForecastMethod(trainSlice, method, trainSpikes);
    const endIdx = Math.min(n, origin + h);

    // For aggregate horizon evaluation (and daily residuals), compare point forecast over the horizon
    const horizonActuals = series.slice(origin, endIdx);
    const horizonMeanActual =
      horizonActuals.reduce((acc, v) => acc + v, 0) / Math.max(1, horizonActuals.length);
    const pred = Math.max(0, fit.forecast);

    actuals.push(horizonMeanActual);
    predicted.push(pred);
    residuals.push(horizonMeanActual - pred);

    for (let idx = origin; idx < endIdx; idx++) {
      outOfSamplePoints.push({
        index: idx,
        actual: series[idx],
        predicted: Number(pred.toFixed(2)),
      });
    }
  }

  const wapePct = computeWape(actuals, predicted);
  const bias = computeBias(actuals, predicted);
  const mae =
    residuals.length > 0
      ? Number((residuals.reduce((s, r) => s + Math.abs(r), 0) / residuals.length).toFixed(3))
      : 0;

  const meanRes =
    residuals.length > 0 ? residuals.reduce((s, r) => s + r, 0) / residuals.length : 0;
  const variance =
    residuals.length > 1
      ? residuals.reduce((s, r) => s + (r - meanRes) ** 2, 0) / (residuals.length - 1)
      : mae * mae;
  const residualStdDev = Number(Math.max(0.08, Math.sqrt(variance)).toFixed(3));

  return {
    method,
    wapePct,
    bias,
    mae,
    residualStdDev,
    residuals,
    evaluatedCount: actuals.length,
    outOfSamplePoints,
  };
}

/** Approximate two-sided normal z-multiplier for common confidence levels. */
function zForLevel(level: number): number {
  if (level >= 0.95) return 1.96;
  if (level >= 0.9) return 1.645;
  if (level >= 0.8) return 1.282;
  return 1.036;
}

/**
 * Compute out-of-sample prediction interval from rolling-origin backtest residuals,
 * widened automatically when the spike detector flags an active surge.
 */
export function predictionInterval(
  series: number[],
  method: ForecastMethodId,
  level = DEFAULT_PREDICTION_INTERVAL_LEVEL,
  spikeActive = false,
  spikeFlags?: boolean[]
): PredictionIntervalResult {
  const fit = runForecastMethod(series, method, spikeFlags);
  const bt = rollingOriginBacktest(series, method, BACKTEST_HORIZON_DAYS, spikeFlags);
  const point = Math.max(0.1, Number(fit.forecast.toFixed(2)));
  const spikeFactor = spikeActive ? 1.3 : 1.0;
  const halfWidth = Number(
    Math.max(0.12, zForLevel(level) * bt.residualStdDev * spikeFactor).toFixed(2)
  );

  return {
    pointForecast: point,
    low: Number(Math.max(0.05, point - halfWidth).toFixed(2)),
    high: Number((point + halfWidth).toFixed(2)),
    halfWidth,
    residualStdDev: bt.residualStdDev,
    level,
    spikeWidened: spikeActive,
  };
}
