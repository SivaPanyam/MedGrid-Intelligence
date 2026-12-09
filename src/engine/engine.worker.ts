import { runSupplyIntelligenceEngine, type EngineParams, type EngineResult } from './index';

interface WorkerRequestMessage {
  id: number;
  params: EngineParams;
}

interface WorkerResponseMessage {
  id: number;
  result?: EngineResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<WorkerRequestMessage>) => {
  const { id, params } = event.data;
  try {
    const result = runSupplyIntelligenceEngine(params);
    const response: WorkerResponseMessage = { id, result };
    self.postMessage(response);
  } catch (err) {
    const response: WorkerResponseMessage = {
      id,
      error: err instanceof Error ? err.message : 'Supply engine worker error',
    };
    self.postMessage(response);
  }
};
