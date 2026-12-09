import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets to enable live AI briefings.'
    ) as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapGeminiError(error: unknown): { status: number; message: string } {
  const errObj = error as { status?: number; code?: number; message?: string };
  const rawMessage = errObj?.message || 'Unexpected error communicating with Gemini API.';
  const status = errObj?.status || errObj?.code || 500;

  if (status === 401 || rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')) {
    return {
      status: 401,
      message:
        'Gemini API authentication failed. Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        'Gemini API quota limit reached. Please retry shortly or check billing/quota in Settings > Secrets.',
    };
  }
  return {
    status: typeof status === 'number' && status >= 400 && status < 600 ? status : 500,
    message: rawMessage,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, model: MODEL_NAME });
  });

  // 1. Plain-Language "Why" Briefing (Section 8.5: never alters deterministic numbers)
  app.post('/api/ai/why-briefing', async (req, res) => {
    try {
      const { proposal, roleLabel } = req.body ?? {};
      if (!proposal || typeof proposal !== 'object') {
        res.status(400).json({ error: 'Missing proposal payload for briefing.' });
        return;
      }

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `Generate a concise, clinically trustworthy plain-language briefing for a ${roleLabel || 'Hospital Pharmacist'} reviewing this medicine supply recommendation.

Deterministic input payload (JSON):
${JSON.stringify(proposal, null, 2)}`,
        config: {
          systemInstruction:
            'You are the clinical decision explainability layer for MedGrid Supply Intelligence in an Indian district hospital network. Convert structured deterministic reason codes and calculations into clear, plain-language clinical and operational guidance. STRICT RULE: Never alter, round differently, or invent any numeric quantity, days of cover, rupee value, SLA, or expiry figure—every number you mention must match the provided JSON payload verbatim. Keep each field concise (1-2 sentences max). Use ₹ for Indian Rupees.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: {
                type: Type.STRING,
                description: 'One crisp action headline summarizing the recommendation and urgency.',
              },
              clinicalSummary: {
                type: Type.STRING,
                description: 'Why this matters clinically right now, citing exact days of cover and demand.',
              },
              actionRationale: {
                type: Type.STRING,
                description: 'Why this specific transfer, verify-count, or purchase quantity was chosen.',
              },
              donorAssurance: {
                type: Type.STRING,
                description: 'Reassurance on donor safety stock, shelf life, or why procurement is needed instead.',
              },
              noActionConsequence: {
                type: Type.STRING,
                description: 'Concrete clinical and financial consequence if no action is taken.',
              },
              decisionChecklist: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Three short practical verification checks for the human approver before signing off.',
              },
            },
            required: [
              'headline',
              'clinicalSummary',
              'actionRationale',
              'donorAssurance',
              'noActionConsequence',
              'decisionChecklist',
            ],
          },
        },
      });

      const raw = (response.text ?? '{}').trim();
      const parsed = JSON.parse(raw);
      res.json({ briefing: parsed, model: MODEL_NAME });
    } catch (error) {
      const mapped = mapGeminiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2. Interactive What-If & Outbreak Scenario Advisor (Section 9.2 & 9.3)
  app.post('/api/ai/what-if-advisor', async (req, res) => {
    try {
      const { scenarioContext, question } = req.body ?? {};
      if (!scenarioContext || typeof scenarioContext !== 'object') {
        res.status(400).json({ error: 'Missing scenarioContext payload.' });
        return;
      }

      const ai = getAiClient();
      const userPrompt = question && String(question).trim()
        ? `Scenario snapshot:\n${JSON.stringify(scenarioContext, null, 2)}\n\nOperator question: ${String(question).trim()}`
        : `Scenario snapshot:\n${JSON.stringify(scenarioContext, null, 2)}\n\nProvide an operational What-If advisory comparing the current scenario against baseline constraints, highlighting fast-track SLA triggers, donor safety locks, consolidated procurement gaps, and clinician substitute actions if needed.`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: userPrompt,
        config: {
          systemInstruction:
            'You are the MedGrid What-If Supply Scenario Advisor supporting hospital pharmacists, procurement officers, and chief medical officers. Analyze the deterministic scenario calculations provided in JSON. STRICT RULE: Never invent or alter any stock, demand, MOQ, days-of-cover, or rupee figure—cite only numbers from the JSON snapshot. Be direct, practical, and clinically safe (never recommend automatic drug substitution; always state clinician approval is required). Keep responses crisp and scannable.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              scenarioAssessment: {
                type: Type.STRING,
                description: '2-sentence diagnosis of how the simulated demand/transit change impacts network stability.',
              },
              recommendedAdjustments: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 concrete operational adjustments ranked by urgency.',
              },
              clinicalSafetyNote: {
                type: Type.STRING,
                description: 'Guidance on Tier SLA escalation, fast-track approval, or clinician-approved therapeutic alternatives.',
              },
              procurementTrigger: {
                type: Type.STRING,
                description: 'Whether redistribution alone suffices or consolidated MOQ procurement is required.',
              },
              confidenceCaveat: {
                type: Type.STRING,
                description: 'How prediction intervals or data quality scores should temper the decision.',
              },
            },
            required: [
              'scenarioAssessment',
              'recommendedAdjustments',
              'clinicalSafetyNote',
              'procurementTrigger',
              'confidenceCaveat',
            ],
          },
        },
      });

      const raw = (response.text ?? '{}').trim();
      const parsed = JSON.parse(raw);
      res.json({ advisory: parsed, model: MODEL_NAME });
    } catch (error) {
      const mapped = mapGeminiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3. Monthly Pharmacy Committee & District Executive Summary (Section 7.7, 7.8, 13)
  app.post('/api/ai/monthly-report', async (req, res) => {
    try {
      const { reportSnapshot } = req.body ?? {};
      if (!reportSnapshot || typeof reportSnapshot !== 'object') {
        res.status(400).json({ error: 'Missing reportSnapshot payload.' });
        return;
      }

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `Draft the Monthly District Pharmacy Committee & Finance Review narrative from this deterministic performance snapshot:\n${JSON.stringify(reportSnapshot, null, 2)}`,
        config: {
          systemInstruction:
            'You are drafting an executive monthly supply-chain briefing for a District Health Officer and Finance Director in India. STRICT RULE: Cite only exact figures from the provided JSON snapshot (in ₹ Lakhs/Crores, days of cover, WAPE percentages, SLA compliance). Label simulated baseline assumptions transparently where noted. Concise, authoritative, zero marketing fluff.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: {
                type: Type.STRING,
                description: '2-3 sentence executive summary covering stockout prevention, expiry reduction, and rupee ROI.',
              },
              keyWins: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 quantified operational wins from the current period.',
              },
              persistentRisks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-3 remaining vulnerabilities (data quality, chronic deficits, or supplier lead-time exposure).',
              },
              committeeActions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 specific agenda actions for the next pharmacy committee meeting.',
              },
            },
            required: ['executiveSummary', 'keyWins', 'persistentRisks', 'committeeActions'],
          },
        },
      });

      const raw = (response.text ?? '{}').trim();
      const parsed = JSON.parse(raw);
      res.json({ report: parsed, model: MODEL_NAME });
    } catch (error) {
      const mapped = mapGeminiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MedGrid Supply Intelligence server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
