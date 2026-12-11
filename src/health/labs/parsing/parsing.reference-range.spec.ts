import { describe, expect, it } from 'vitest';

import {
  collectReferenceRangeCandidates,
  hasReliableTwoSidedRange,
  parseReferenceRange,
} from './parsing.reference-range';

describe('parsing.reference-range', () => {
  it('collects two-sided ranges using dash, unicode dash, and "to" syntax', () => {
    const text = 'Ranges: 0.4-4.5 and 2.0 – 4.0 and 5 to 9';
    const candidates = collectReferenceRangeCandidates(text);

    expect(candidates.filter((entry) => entry.kind === 'two-sided')).toEqual([
      expect.objectContaining({ low: 0.4, high: 4.5 }),
      expect.objectContaining({ low: 2, high: 4 }),
      expect.objectContaining({ low: 5, high: 9 }),
    ]);
  });

  it('ignores reversed two-sided ranges', () => {
    const candidates = collectReferenceRangeCandidates('Reference 5-2');

    expect(candidates).toEqual([]);
  });

  it('collects upper and lower bounds only when a reference cue appears before the symbol', () => {
    const withCue = collectReferenceRangeCandidates(
      'Reference range <= 2.5 and normal > 0.2',
    );
    const withoutCue = collectReferenceRangeCandidates(
      'Value <= 2.5 and > 0.2',
    );

    expect(withCue).toEqual([
      expect.objectContaining({ kind: 'upper', high: 2.5 }),
      expect.objectContaining({ kind: 'lower', low: 0.2 }),
    ]);
    expect(withoutCue).toEqual([]);
  });

  it('prefers a two-sided range after the parsed value index', () => {
    const text = 'TSH 2.1 range <= 5.0 reference 0.4 - 4.5';
    const range = parseReferenceRange(text, 4);

    expect(range).toEqual({ low: 0.4, high: 4.5 });
  });

  it('falls back to available ranges when none are positioned after the value index', () => {
    const text = 'Reference 0.4 - 4.5 then result 2.1';
    const range = parseReferenceRange(text, 40);

    expect(range).toEqual({ low: 0.4, high: 4.5 });
  });

  it('returns undefined when no candidate ranges exist', () => {
    expect(parseReferenceRange('TSH result 2.1')).toBeUndefined();
  });

  it('detects whether a reliable two-sided range exists', () => {
    expect(hasReliableTwoSidedRange('Reference 0.4 - 4.5')).toBe(true);
    expect(hasReliableTwoSidedRange('Reference <= 4.5')).toBe(false);
  });

  it('ignores non-finite numeric bounds in two-sided, upper, and lower patterns', () => {
    const huge = '9'.repeat(500);
    const candidates = collectReferenceRangeCandidates(
      `Reference ${huge}-4.5 and range <= ${huge} and normal > ${huge}`,
    );

    expect(candidates).toEqual([]);
  });

  it('returns a one-sided range when no two-sided candidate exists', () => {
    const range = parseReferenceRange('Reference <= 4.5');

    expect(range).toEqual({ high: 4.5 });
  });

  it('returns a lower-bound-only range when only lower reference evidence exists', () => {
    const range = parseReferenceRange('Normal > 0.2');

    expect(range).toEqual({ low: 0.2 });
  });
});
