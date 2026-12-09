import { describe, expect, it } from 'vitest';
import {
  escapeCsvCell,
  formatInr,
  formatInrExact,
  nowTimestamp,
  serializeCsv,
} from '../src/utils/format';

describe('Currency Formatting & CSV Formula Injection Protection', () => {
  it('formats INR across rupees, lakhs, crores, and negative values', () => {
    expect(formatInr(4400)).toBe('₹4,400');
    expect(formatInr(250000)).toBe('₹2.50 L');
    expect(formatInr(12500000)).toBe('₹1.25 Cr');
    expect(formatInr(-150000)).toBe('-₹1.50 L');
    expect(formatInrExact(18450.6)).toBe('₹18,451');
    expect(formatInrExact(-300)).toBe('-₹300');
    expect(nowTimestamp()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('neutralizes OWASP CSV formula injection payloads and quotes special characters', () => {
    expect(escapeCsvCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(escapeCsvCell('+2+3')).toBe(`'+2+3`);
    expect(escapeCsvCell('-10')).toBe(`'-10`);
    expect(escapeCsvCell('@SUM(A1:A10)')).toBe(`'@SUM(A1:A10)`);
    expect(escapeCsvCell('\t=1+1')).toBe(`'\t=1+1`);
    expect(escapeCsvCell('Mandya, Karnataka')).toBe('"Mandya, Karnataka"');
    expect(escapeCsvCell('Line1\nLine2')).toBe('"Line1\nLine2"');
    expect(escapeCsvCell('Normal Text')).toBe('Normal Text');
    expect(escapeCsvCell(42)).toBe('42');

    const csv = serializeCsv(
      ['Facility', 'Note'],
      [
        ['Fac A', '=HYPERLINK("http://evil.test","click")'],
        ['Fac B', 'Cold-chain, 2-8C'],
      ]
    );
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.test"",""click"")"`);
    expect(csv).toContain('"Cold-chain, 2-8C"');
  });
});
