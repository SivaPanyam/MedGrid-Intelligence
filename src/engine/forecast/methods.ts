export type ForecastMethodId =
  | 'naive'
  | 'seasonal_naive'
  | 'moving_average'
  | 'ses'
  | 'croston'
  | 'croston_sba'
  | 'seasonal_regression';

export interface MethodFitResult {
  forecast: number;
  fitted: number[];
  alpha?: number;
}

/** Naive last-observation forecast (random walk baseline). */
export function naive(values: number[]): MethodFitResult {
  if (values.length === 0) return { forecast: 0, fitted: [] };
  const fitted = values.map((_, i) => (i === 0 ? values[0] : values[i - 1]));
  return { forecast: values[values.length - 1], fitted };
}

/** Seasonal naive forecast repeating the value from `seasonLength` steps ago (default 7 days). */
export function seasonalNaive(values: number[], seasonLength = 7): MethodFitResult {
  if (values.length === 0) return { forecast: 0, fitted: [] };
  const s = Math.max(1, seasonLength);
  const fitted = values.map((_, i) => (i >= s ? values[i - s] : values[0]));
  const idx = values.length >= s ? values.length - s : values.length - 1;
  return { forecast: values[idx], fitted };
}

/** Trailing moving average forecast over the last `window` observations. */
export function movingAverage(values: number[], window = 14): MethodFitResult {
  if (values.length === 0) return { forecast: 0, fitted: [] };
  const w = Math.max(1, window);
  const fitted: number[] = [];
  let runningSum = 0;

  for (let i = 0; i < values.length; i++) {
    if (i === 0) {
      fitted.push(values[0]);
    } else {
      const count = Math.min(i, w);
      fitted.push(runningSum / count);
    }
    runningSum += values[i];
    if (i >= w) {
      runningSum -= values[i - w];
    }
  }

  const tail = values.slice(-Math.min(w, values.length));
  const forecast = tail.reduce((acc, v) => acc + v, 0) / tail.length;
  return { forecast, fitted };
}

function runSesWithAlpha(values: number[], alpha: number): MethodFitResult {
  if (values.length === 0) return { forecast: 0, fitted: [], alpha };
  const initWindow = Math.min(7, values.length);
  let level = values.slice(0, initWindow).reduce((a, b) => a + b, 0) / initWindow;
  const fitted: number[] = [];

  for (let i = 0; i < values.length; i++) {
    fitted.push(level);
    level = alpha * values[i] + (1 - alpha) * level;
  }

  return { forecast: Math.max(0, level), fitted, alpha };
}

/** Simple Exponential Smoothing with automatic grid-search alpha fitting when alpha is omitted. */
export function simpleExponentialSmoothing(values: number[], alpha?: number): MethodFitResult {
  if (values.length === 0) return { forecast: 0, fitted: [], alpha: alpha ?? 0.25 };
  if (typeof alpha === 'number') {
    return runSesWithAlpha(values, Math.max(0.05, Math.min(0.95, alpha)));
  }

  const candidates = [0.08, 0.15, 0.25, 0.35, 0.5, 0.7];
  let best = runSesWithAlpha(values, candidates[0]);
  let bestSse = Infinity;

  for (const cand of candidates) {
    const res = runSesWithAlpha(values, cand);
    let sse = 0;
    const start = Math.min(5, values.length - 1);
    for (let i = start; i < values.length; i++) {
      const err = values[i] - res.fitted[i];
      sse += err * err;
    }
    if (sse < bestSse) {
      bestSse = sse;
      best = res;
    }
  }

  return best;
}

function runCrostonCore(values: number[], alpha: number, sbaCorrection: boolean): MethodFitResult {
  if (values.length === 0) return { forecast: 0, fitted: [], alpha };
  const firstNonZeroIdx = values.findIndex((v) => v > 0);
  if (firstNonZeroIdx === -1) {
    return { forecast: 0, fitted: values.map(() => 0), alpha };
  }

  const a = Math.max(0.05, Math.min(0.8, alpha));
  let demandSize = values[firstNonZeroIdx];
  let interval = Math.max(1, firstNonZeroIdx + 1);
  let sinceLast = 1;
  const factor = sbaCorrection ? 1 - a / 2 : 1;
  const fitted: number[] = [];

  for (let i = 0; i < values.length; i++) {
    const rate = factor * (demandSize / Math.max(1, interval));
    fitted.push(Math.max(0, rate));
    if (i <= firstNonZeroIdx) {
      sinceLast = 1;
      continue;
    }
    if (values[i] > 0) {
      demandSize = a * values[i] + (1 - a) * demandSize;
      interval = a * sinceLast + (1 - a) * interval;
      sinceLast = 1;
    } else {
      sinceLast += 1;
    }
  }

  const forecast = Math.max(0, factor * (demandSize / Math.max(1, interval)));
  return { forecast, fitted, alpha: a };
}

/** Standard Croston method for intermittent demand series. */
export function croston(values: number[], alpha = 0.2): MethodFitResult {
  return runCrostonCore(values, alpha, false);
}

/** Syntetos-Boylan Approximation (Croston SBA) reducing positive bias on intermittent demand. */
export function crostonSBA(values: number[], alpha = 0.2): MethodFitResult {
  return runCrostonCore(values, alpha, true);
}

/** Solve small k x k linear system A * x = b via Gaussian elimination with partial pivoting. */
function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const k = rhs.length;
  const a = matrix.map((row, idx) => [...row, rhs[idx]]);

  for (let col = 0; col < k; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < k; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivotRow][col])) pivotRow = r;
    }
    if (Math.abs(a[pivotRow][col]) < 1e-10) return null;
    [a[col], a[pivotRow]] = [a[pivotRow], a[col]];

    const pivot = a[col][col];
    for (let c = col; c <= k; c++) a[col][c] /= pivot;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      for (let c = col; c <= k; c++) a[r][c] -= factor * a[col][c];
    }
  }

  return a.map((row) => row[k]);
}

function designRow(t: number, isSpike: boolean): number[] {
  const annual = (2 * Math.PI * t) / 365;
  const weekly = (2 * Math.PI * t) / 7;
  return [
    1,
    Math.sin(annual),
    Math.cos(annual),
    Math.sin(weekly),
    Math.cos(weekly),
    isSpike ? 1 : 0,
  ];
}

/**
 * Level 3 Seasonal + Covariate Ridge-Stabilized OLS Regression.
 * Fits annual Fourier harmonics + weekly harmonics + outbreak/spike covariate.
 */
export function seasonalRegression(values: number[], spikeFlags?: boolean[]): MethodFitResult {
  const n = values.length;
  if (n < 28) return simpleExponentialSmoothing(values);

  const k = 6;
  const xtx = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);

  for (let t = 0; t < n; t++) {
    const row = designRow(t, Boolean(spikeFlags?.[t]));
    for (let i = 0; i < k; i++) {
      xty[i] += row[i] * values[t];
      for (let j = 0; j < k; j++) {
        xtx[i][j] += row[i] * row[j];
      }
    }
  }

  // Light L2 ridge penalty on non-intercept weights to prevent singular matrix when no spikes occurred
  for (let i = 1; i < k; i++) {
    xtx[i][i] += 1e-3;
  }

  const beta = solveLinearSystem(xtx, xty);
  if (!beta) return simpleExponentialSmoothing(values);

  const dot = (row: number[]) =>
    Math.max(
      0,
      row.reduce((sum, x, idx) => sum + x * beta[idx], 0)
    );

  const fitted = values.map((_, t) => dot(designRow(t, Boolean(spikeFlags?.[t]))));
  const nextSpike = Boolean(spikeFlags?.[n - 1]);
  const forecast = dot(designRow(n, nextSpike));

  return { forecast, fitted };
}

/** Run any forecast method by ID. */
export function runForecastMethod(
  values: number[],
  method: ForecastMethodId,
  spikeFlags?: boolean[]
): MethodFitResult {
  switch (method) {
    case 'naive':
      return naive(values);
    case 'seasonal_naive':
      return seasonalNaive(values);
    case 'moving_average':
      return movingAverage(values, 14);
    case 'ses':
      return simpleExponentialSmoothing(values);
    case 'croston':
      return croston(values);
    case 'croston_sba':
      return crostonSBA(values);
    case 'seasonal_regression':
      return seasonalRegression(values, spikeFlags);
  }
}
