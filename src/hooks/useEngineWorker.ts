import { useEffect, useRef, useState } from 'react';
import { runSupplyIntelligenceEngine, type EngineParams, type EngineResult } from '../engine';

/**
 * Runs a fast synchronous initial pass (skipping multi-scenario sensitivity sweep) for zero empty
 * flash on first paint, then immediately offloads the full pass (including sensitivity) and all
 * subsequent updates to a dedicated Web Worker off the main thread.
 */
export function useEngineWorker(params: EngineParams): EngineResult {
  const [result, setResult] = useState<EngineResult>(() =>
    runSupplyIntelligenceEngine({ ...params, skipSensitivity: true })
  );
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  useEffect(() => {
    if (typeof Worker === 'undefined') {
      // Non-worker environments (e.g., SSR/jsdom): compute full pass asynchronously
      const timer = setTimeout(() => {
        setResult(runSupplyIntelligenceEngine(paramsRef.current));
      }, 0);
      return () => clearTimeout(timer);
    }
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
      const initialId = ++requestIdRef.current;
      worker.postMessage({ id: initialId, params: paramsRef.current });
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    const nextId = ++requestIdRef.current;
    if (workerRef.current) {
      workerRef.current.postMessage({ id: nextId, params });
    } else {
      setResult(runSupplyIntelligenceEngine(params));
    }
  }, [params]);

  return result;
}
