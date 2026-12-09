import type { DailyConsumptionPoint } from '../../data/generateConsumption';

const MAX_CACHE_ENTRIES = 512;

/**
 * Computes a fast deterministic 32-bit FNV-1a fingerprint of a daily consumption series
 * combined with forecast option parameters. Pure & side-effect free.
 */
export function hashConsumptionSeries(points: DailyConsumptionPoint[], optionsKey: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    // Fold date, dispensed value (fixed-point centi-units), and spike flag into hash
    const qtyInt = Math.round(p.dispensed * 100);
    hash ^= qtyInt & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (qtyInt >> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= p.isSpike ? 1 : 0;
    hash = Math.imul(hash, 0x01000193);
    const dateLen = p.date.length;
    for (let j = 0; j < dateLen; j++) {
      hash ^= p.date.charCodeAt(j);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return `${points.length}:${(hash >>> 0).toString(16)}:${optionsKey}`;
}

const forecastCache = new Map<string, unknown>();
let cacheHits = 0;
let cacheMisses = 0;

export function getCachedForecast<T>(key: string): T | undefined {
  if (!forecastCache.has(key)) {
    cacheMisses++;
    return undefined;
  }
  cacheHits++;
  const value = forecastCache.get(key) as T;
  // Refresh LRU recency
  forecastCache.delete(key);
  forecastCache.set(key, value);
  return value;
}

export function setCachedForecast<T>(key: string, value: T): void {
  if (forecastCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = forecastCache.keys().next().value;
    if (oldestKey !== undefined) {
      forecastCache.delete(oldestKey);
    }
  }
  forecastCache.set(key, value);
}

export function clearForecastCache(): void {
  forecastCache.clear();
  cacheHits = 0;
  cacheMisses = 0;
}

export function getForecastCacheStats(): {
  size: number;
  hits: number;
  misses: number;
} {
  return { size: forecastCache.size, hits: cacheHits, misses: cacheMisses };
}
