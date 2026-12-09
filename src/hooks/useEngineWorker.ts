import { useEffect, useRef, useState } from 'react';
import { runSupplyIntelligenceEngine, type EngineParams, type EngineResult } from '../engine';

/**
 * Runs the supply intelligence engine inside a dedicated Web Worker in browser environments,
 * keeping the initial render synchronous (zero empty flash) and offloading subsequent updates
 * off the main thread. Falls back cleanly to synchronous cached execution when Worker is unavailable.
 */
export function useEngineWorker(params: EngineParams): EngineResult {
  const [result, setResult] = useState<EngineResult>(() => runSupplyIntelligenceEngine(params));
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const isFirstMountRef = useRef(true);

  useEffect(() => {
    if (typeof Worker === 'undefined') return undefined;
    try {
      const worker = new Worker(new URL('../engine/engine.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<{ id: number; result?: EngineResult }>) => {
        if (event.data.id === requestIdRef.current && event.data.result) {
          setResult(event.data.result);
        }
      };
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    const nextId = ++requestIdRef.current;
    if (workerRef.current) {
      workerRef.current.postMessage({ id: nextId, params });
    } else {
      setResult(runSupplyIntelligenceEngine(params));
    }
  }, [params]);

  return result;
}
