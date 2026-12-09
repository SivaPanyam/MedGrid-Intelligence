/**
 * Server-side numeric fidelity verifier for AI-generated clinical supply narratives (WP5).
 * Extracts every numeric token from generated text and verifies that it matches a number
 * present in the server-computed structured payload (preventing hallucinated quantities,
 * rupee savings, cover days, or confidence percentages).
 */

const NUMBER_TOKEN_REGEX =
  /(?:₹\s*)?(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s*(lakh|lakhs|cr|crore|crores|L|%|h|d|mg|mL|IU))?/gi;

// Small contextual ordinals/units that appear in clinical prose (e.g. "Tier 1", "80% PI", "2-minute", "100 IU")
const ALLOWED_CLINICAL_CONSTANTS = new Set<number>([
  0, 1, 2, 3, 4, 5, 7, 14, 17, 24, 30, 50, 70, 72, 80, 90, 100,
]);

/** Collect all numeric values recursively from a server-computed JSON payload. */
export function extractAllowedNumbers(payload: unknown): Set<number> {
  const allowed = new Set<number>(ALLOWED_CLINICAL_CONSTANTS);

  const visit = (val: unknown): void => {
    if (typeof val === 'number' && Number.isFinite(val)) {
      const abs = Math.abs(val);
      allowed.add(abs);
      allowed.add(Math.round(abs));
      allowed.add(Number(abs.toFixed(1)));
      allowed.add(Number(abs.toFixed(2)));
      // Also allow Lakh / Crore formatted equivalents (e.g. 125000 -> 1.25 Lakh)
      if (abs >= 10000) {
        allowed.add(Number((abs / 100000).toFixed(1)));
        allowed.add(Number((abs / 100000).toFixed(2)));
        allowed.add(Number((abs / 10000000).toFixed(2)));
      }
      return;
    }
    if (typeof val === 'string') {
      // Extract numbers already embedded in server-computed payload strings (e.g. "100 IU/mL", "625mg", "80% PI: 0.9-1.6")
      for (const m of val.matchAll(NUMBER_TOKEN_REGEX)) {
        const parsed = parseFloat(m[1].replace(/,/g, ''));
        if (Number.isFinite(parsed)) {
          allowed.add(Math.abs(parsed));
          allowed.add(Math.round(Math.abs(parsed)));
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) visit(item);
      return;
    }
    if (val && typeof val === 'object') {
      for (const v of Object.values(val as Record<string, unknown>)) {
        visit(v);
      }
    }
  };

  visit(payload);
  return allowed;
}

/** Extract all numeric tokens from an AI-generated object or string. */
export function extractGeneratedNumbers(output: unknown): Array<{ raw: string; value: number }> {
  const texts: string[] = [];
  const collectText = (val: unknown): void => {
    if (typeof val === 'string') {
      texts.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) collectText(item);
    } else if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (k === 'source' || k === 'model') continue;
        collectText(v);
      }
    }
  };
  collectText(output);

  const found: Array<{ raw: string; value: number }> = [];
  for (const text of texts) {
    for (const match of text.matchAll(NUMBER_TOKEN_REGEX)) {
      const numStr = match[1].replace(/,/g, '');
      const unit = (match[2] || '').toLowerCase();
      const base = parseFloat(numStr);
      if (!Number.isFinite(base)) continue;

      const value = base;
      if (unit === 'lakh' || unit === 'lakhs' || unit === 'l') {
        // Check both the base lakh number (e.g. 1.25) and expanded rupee value (125000)
        found.push({ raw: match[0], value: base });
        continue;
      }
      if (unit === 'cr' || unit === 'crore' || unit === 'crores') {
        found.push({ raw: match[0], value: base });
        continue;
      }
      found.push({ raw: match[0], value });
    }
  }
  return found;
}

export interface NumericVerificationResult {
  passed: boolean;
  unverifiedNumbers: Array<{ raw: string; value: number }>;
}

/**
 * Verifies every number in the AI output appears in the server-computed payload
 * (within small rounding tolerance for decimal figures).
 */
export function verifyOutputNumbers(
  output: unknown,
  serverPayload: unknown
): NumericVerificationResult {
  const allowed = extractAllowedNumbers(serverPayload);
  const allowedArr = Array.from(allowed);
  const generated = extractGeneratedNumbers(output);
  const unverified: Array<{ raw: string; value: number }> = [];

  for (const token of generated) {
    const exact = allowed.has(token.value) || allowed.has(Math.round(token.value));
    const closeMatch =
      exact ||
      allowedArr.some((a) => {
        if (a === 0) return token.value === 0;
        const absDiff = Math.abs(a - token.value);
        return absDiff <= 0.11 || absDiff / Math.max(1, a) <= 0.005;
      });
    if (!closeMatch) {
      unverified.push(token);
    }
  }

  return {
    passed: unverified.length === 0,
    unverifiedNumbers: unverified,
  };
}
