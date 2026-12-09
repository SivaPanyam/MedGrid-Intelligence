import { describe, expect, it } from 'vitest';
import type { DailyConsumptionPoint } from '../src/data/generateConsumption';
import {
  computeBias,
  computeWape,
  croston,
  crostonSBA,
  forecastSeries,
  movingAverage,
  naive,
  predictionInterval,
  rollingOriginBacktest,
  seasonalNaive,
  seasonalRegression,
  selectMethod,
  shouldDemoteToNaive,
  simpleExponentialSmoothing,
} from '../src/engine/forecast';

function makePoints(values: number[]): DailyConsumptionPoint[] {
  const start = Date.parse('2026-01-01');
  return values.map((v, idx) => ({
    dayIndex: idx,
    date: new Date(start + idx * 86_400_000).toISOString().slice(0, 10),
    dispensed: v,
    isSpike: false,
  }));
}

describe('WP4 Statistical Forecasting & Rolling-Origin Backtest Suite', () => {
  it('computes hand-verified WAPE and Bias accurately', () => {
    const actual = [10, 20, 30, 40]; // sum = 100
    const predicted = [12, 18, 33, 37]; // abs errors: 2+2+3+3 = 10 -> 10%; signed: +2-2+3-3 = 0
    expect(computeWape(actual, predicted)).toBe(10);
    expect(computeBias(actual, predicted)).toBe(0);

    const biasedPred = [15, 25, 35, 45]; // +5 mean signed error per period
    expect(computeBias(actual, biasedPred)).toBeCloseTo(5, 4);
  });

  it('runs naive, seasonalNaive, movingAverage, and SES estimators accurately', () => {
    const flat = Array.from({ length: 40 }, () => 10);
    expect(naive(flat).forecast).toBe(10);
    expect(seasonalNaive(flat, 7).forecast).toBe(10);
    expect(movingAverage(flat, 7).forecast).toBe(10);
    expect(simpleExponentialSmoothing(flat).forecast).toBeCloseTo(10, 2);

    const step = [...Array.from({ length: 25 }, () => 10), ...Array.from({ length: 15 }, () => 20)];
    const ses = simpleExponentialSmoothing(step);
    expect(ses.forecast).toBeGreaterThan(15);
    expect(ses.forecast).toBeLessThanOrEqual(20.1);
  });

  it('runs Croston and Croston-SBA for intermittent zero-heavy series', () => {
    const intermittent: number[] = [];
    for (let i = 0; i < 90; i++) {
      intermittent.push(i % 5 === 0 ? 5 : 0);
    }
    const c = croston(intermittent);
    const sba = crostonSBA(intermittent);
    // True mean rate is ~1.0/day; SBA applies (1 - alpha/2) bias correction <= classic Croston
    expect(c.forecast).toBeGreaterThan(0.5);
    expect(c.forecast).toBeLessThan(1.6);
    expect(sba.forecast).toBeLessThanOrEqual(c.forecast + 0.001);
  });

  it('fits seasonalRegression to a strong annual sine wave and selects level 3 automatically', () => {
    const values: number[] = [];
    for (let d = 0; d < 365; d++) {
      const wave = 10 + 5 * Math.sin((2 * Math.PI * d) / 365);
      values.push(Number(wave.toFixed(2)));
    }
    const sel = selectMethod(values);
    expect(sel.level).toBe(3);
    expect(sel.method).toBe('seasonal_regression');

    const reg = seasonalRegression(values);
    expect(reg.forecast).toBeGreaterThan(8.5);
    expect(reg.forecast).toBeLessThan(11.5);
  });

  it('selects short-history moving average (level 0) and intermittent Croston SBA (level 2) from data alone', () => {
    const shortSeries = [2, 3, 2, 4, 3, 2, 3, 4, 2, 3];
    expect(selectMethod(shortSeries).level).toBe(0);

    const sparse = Array.from({ length: 120 }, (_, i) => (i % 4 === 0 ? 4 : 0));
    const selSparse = selectMethod(sparse);
    expect(selSparse.level).toBe(2);
    expect(selSparse.method).toBe('croston_sba');
  });

  it('demotes a deliberately underperforming candidate method to naive when backtest WAPE fails margin', () => {
    const naiveBt = {
      method: 'naive' as const,
      wapePct: 12.0,
      bias: 0.01,
      mae: 1.0,
      residualStdDev: 1.0,
      residuals: [0.5, -0.5],
      evaluatedCount: 8,
      outOfSamplePoints: [],
    };
    const worseCandidateBt = {
      method: 'ses' as const,
      wapePct: 18.5,
      bias: 0.15,
      mae: 1.8,
      residualStdDev: 2.0,
      residuals: [1.5, -1.5],
      evaluatedCount: 8,
      outOfSamplePoints: [],
    };
    const betterCandidateBt = {
      method: 'ses' as const,
      wapePct: 9.0,
      bias: 0.0,
      mae: 0.7,
      residualStdDev: 0.8,
      residuals: [0.3, -0.3],
      evaluatedCount: 8,
      outOfSamplePoints: [],
    };

    expect(shouldDemoteToNaive(worseCandidateBt, naiveBt, 0.05)).toBe(true);
    expect(shouldDemoteToNaive(betterCandidateBt, naiveBt, 0.05)).toBe(false);

    // Real rolling-origin backtest on a random walk / constant series where SES cannot beat naive by >= 5%
    const constant = makePoints(Array.from({ length: 100 }, () => 5));
    const fcConst = forecastSeries(constant);
    expect(fcConst.expectedDailyDemand).toBeCloseTo(5, 1);
    expect(fcConst.historyChartPoints.length).toBeGreaterThan(0);

    // Random walk with strong step change: naive matches immediately so SES gets demoted
    const walk: number[] = [];
    let level = 10;
    for (let i = 0; i < 120; i++) {
      if (i % 15 === 0) level += 4;
      walk.push(level);
    }
    const btNaive = rollingOriginBacktest(walk, 'naive', 7);
    const btSes = rollingOriginBacktest(walk, 'ses', 7);
    expect(btNaive.outOfSamplePoints.length).toBeGreaterThan(0);
    expect(btSes.outOfSamplePoints.length).toBeGreaterThan(0);
    expect(shouldDemoteToNaive(btSes, btNaive, 0.05)).toBe(true);

    const fcWalk = forecastSeries(makePoints(walk));
    expect(fcWalk.modelDemoted).toBe(true);
    expect(fcWalk.activeMethod).toBe('naive');
  });

  it('produces valid 80% prediction intervals widening under active spikes', () => {
    const noisy = Array.from({ length: 90 }, (_, i) => 10 + ((i % 3) - 1) * 1.5);
    const normalPi = predictionInterval(noisy, 'ses', 0.8, false);
    const spikePi = predictionInterval(noisy, 'ses', 0.8, true);

    expect(normalPi.low).toBeLessThanOrEqual(normalPi.pointForecast);
    expect(normalPi.high).toBeGreaterThanOrEqual(normalPi.pointForecast);
    expect(spikePi.halfWidth).toBeGreaterThan(normalPi.halfWidth);

    // Multi-level z-score branches (95%, 90%, 70%)
    const pi95 = predictionInterval(noisy, 'ses', 0.95, false);
    const pi90 = predictionInterval(noisy, 'ses', 0.9, false);
    const pi70 = predictionInterval(noisy, 'ses', 0.7, false);
    expect(pi95.halfWidth).toBeGreaterThanOrEqual(pi90.halfWidth);
    expect(pi90.halfWidth).toBeGreaterThanOrEqual(pi70.halfWidth);
  });

  it('handles empty, short, all-zero, and spiked series edge cases across all forecasting methods', () => {
    // Empty inputs
    expect(computeWape([], [])).toBe(0);
    expect(computeWape([0, 0], [0, 0])).toBe(0);
    expect(computeWape([0, 0], [2, 2])).toBe(100);
    expect(computeBias([], [])).toBe(0);
    expect(naive([]).forecast).toBe(0);
    expect(seasonalNaive([]).forecast).toBe(0);
    expect(movingAverage([]).forecast).toBe(0);
    expect(simpleExponentialSmoothing([]).forecast).toBe(0);
    expect(croston([]).forecast).toBe(0);
    expect(croston([0, 0, 0, 0, 0]).forecast).toBe(0);
    expect(crostonSBA([0, 0, 0, 0, 0]).forecast).toBe(0);
    expect(seasonalRegression([]).forecast).toBe(0);
    expect(seasonalRegression([4, 5, 6]).forecast).toBeGreaterThan(0);

    // Short series backtest fallback (< 10 observations)
    const shortBt = rollingOriginBacktest([2, 3, 2, 4, 3], 'naive', 7);
    expect(shortBt.evaluatedCount).toBe(0);
    expect(shortBt.wapePct).toBe(0);

    // Empty DailyConsumptionPoint[] fallback
    const emptyFc = forecastSeries([]);
    expect(emptyFc.methodLevel).toBe(0);
    expect(emptyFc.historyChartPoints).toHaveLength(0);

    // Spike flags handled cleanly in seasonalRegression
    const spiked = Array.from({ length: 120 }, (_, i) => (i === 100 ? 60 : 5 + Math.sin(i / 20)));
    const spikeFlags = spiked.map((_, i) => i === 100);
    const regWithSpikes = seasonalRegression(spiked, spikeFlags);
    expect(regWithSpikes.forecast).toBeGreaterThan(0);
    expect(regWithSpikes.forecast).toBeLessThan(20);
  });
});
