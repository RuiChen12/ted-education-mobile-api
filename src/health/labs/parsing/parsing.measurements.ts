import type { ReferenceRangeCandidate } from './parsing.reference-range.js';

type ParsedUnitMatch = {
  unit: string;
  index: number;
};

export function parseMeasurementUnit(
  text: string,
  unitPattern: RegExp,
  options?: {
    valueIndex?: number;
    rangeCandidates?: ReferenceRangeCandidate[];
  },
): string | undefined {
  const pattern = new RegExp(
    unitPattern.source,
    unitPattern.global ? unitPattern.flags : `${unitPattern.flags}g`,
  );

  const matches: ParsedUnitMatch[] = Array.from(
    text.matchAll(pattern),
    (match) => ({
      unit: normalizeDetectedUnit(match[0]),
      index: match.index,
    }),
  );

  const valueIndex = options?.valueIndex;

  if (valueIndex === undefined) {
    return resolveUnitMatch(matches);
  }

  const firstRangeStart = Math.min(
    ...(options?.rangeCandidates ?? []).map((candidate) => candidate.index),
  );

  const beforeRange = matches.filter((match) => match.index < firstRangeStart);

  const afterValue = beforeRange.filter((match) => match.index >= valueIndex);

  return resolveUnitMatch(afterValue.length > 0 ? afterValue : beforeRange);
}

function resolveUnitMatch(matches: ParsedUnitMatch[]): string | undefined {
  const distinctUnits = new Set(
    matches.map((match) => getUnitEquivalenceKey(match.unit)),
  );

  return distinctUnits.size === 1 ? matches[0]?.unit : undefined;
}

function normalizeDetectedUnit(raw: string): string {
  return raw
    .replace(/[µμ]/g, 'u')
    .replace(/\s+/g, '')
    .replace(/(?:mcg|ug)\/l/i, 'mcg/L')
    .replace(/uiu\/ml/i, 'uIU/mL')
    .replace(/miu\/l/i, 'mIU/L')
    .replace(/iu\/ml/i, 'IU/mL')
    .replace(/iu\/l/i, 'IU/L')
    .replace(/pg\/ml/i, 'pg/mL')
    .replace(/ng\/dl/i, 'ng/dL');
}

function getUnitEquivalenceKey(unit: string): string {
  switch (unit.toLowerCase()) {
    case 'miu/l':
    case 'uiu/ml':
      return 'miu/l';

    default:
      return unit.toLowerCase();
  }
}
