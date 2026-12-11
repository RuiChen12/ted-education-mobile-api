import type { ParsedReferenceRange } from '../types/types.measurements';

export type ReferenceRangeCandidate = {
  low?: number;
  high?: number;
  index: number;
  end: number;
  kind: 'two-sided' | 'upper' | 'lower';
};

const REFERENCE_CUE_PATTERN =
  /(?:\bref\b|\breference\b|\brange\b|\binterval\b|\bnormal\b)/i;

export function parseReferenceRange(
  text: string,
  valueIndex?: number,
  candidates?: ReferenceRangeCandidate[],
): ParsedReferenceRange | undefined {
  const ranges = candidates ?? collectReferenceRangeCandidates(text);
  if (ranges.length === 0) {
    return undefined;
  }

  const rangesAfterValue =
    typeof valueIndex === 'number'
      ? ranges.filter((range) => range.index > valueIndex)
      : ranges;

  const pool = rangesAfterValue.length > 0 ? rangesAfterValue : ranges;
  const selected =
    pool.find((range) => range.low !== undefined && range.high !== undefined) ??
    pool[0];

  return {
    ...(selected.low !== undefined ? { low: selected.low } : {}),
    ...(selected.high !== undefined ? { high: selected.high } : {}),
  };
}

export function hasReliableTwoSidedRange(
  text: string,
  candidates?: ReferenceRangeCandidate[],
): boolean {
  const ranges = candidates ?? collectReferenceRangeCandidates(text);
  return ranges.some(
    (range) => range.low !== undefined && range.high !== undefined,
  );
}

export function collectReferenceRangeCandidates(
  text: string,
): ReferenceRangeCandidate[] {
  const candidates: ReferenceRangeCandidate[] = [];

  // Supports compact forms like "0.4-4.5", Unicode dash, and "to" phrasing.
  const twoSidedPattern = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/gi;
  for (const match of text.matchAll(twoSidedPattern)) {
    const index = match.index;

    const low = Number(match[1]);
    const high = Number(match[2]);
    if (!Number.isFinite(low) || !Number.isFinite(high)) {
      continue;
    }

    if (low > high) {
      continue;
    }

    candidates.push({
      low,
      high,
      index,
      end: index + match[0].length,
      kind: 'two-sided',
    });
  }

  const upperPattern = /(?:<=|<|≤)\s*(\d+(?:\.\d+)?)/gi;
  for (const match of text.matchAll(upperPattern)) {
    const index = match.index;

    if (!hasReferenceCueBefore(text, index)) {
      continue;
    }

    const high = Number(match[1]);
    if (!Number.isFinite(high)) {
      continue;
    }

    candidates.push({
      high,
      index,
      end: index + match[0].length,
      kind: 'upper',
    });
  }

  const lowerPattern = /(?:>=|>|≥)\s*(\d+(?:\.\d+)?)/gi;
  for (const match of text.matchAll(lowerPattern)) {
    const index = match.index;

    if (!hasReferenceCueBefore(text, index)) {
      continue;
    }

    const low = Number(match[1]);
    if (!Number.isFinite(low)) {
      continue;
    }

    candidates.push({
      low,
      index,
      end: index + match[0].length,
      kind: 'lower',
    });
  }

  return candidates.sort((left, right) => left.index - right.index);
}

function hasReferenceCueBefore(text: string, index: number): boolean {
  return REFERENCE_CUE_PATTERN.test(text.slice(0, index));
}
