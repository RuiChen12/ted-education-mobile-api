import {
  LAB_MEASUREMENT_DEFINITIONS,
  createEmptyParsedMeasurements,
  type MeasurementDefinition,
} from './parsing.definitions';
import { reconstructRowsFromTokens } from './parsing.reconstruction';
import { parseCollectedAt } from './parsing.date';
import {
  collectReferenceRangeCandidates,
  hasReliableTwoSidedRange,
  parseReferenceRange,
} from './parsing.reference-range';
import { parseMeasurementUnit } from './parsing.measurements';
import type { StructuredLabDocument } from '../types/types.documents';
import type {
  LabMeasurementId,
  ParsedLabReport,
  ParsedMeasurement,
} from '../types/types.measurements';
import type { ReferenceRangeCandidate } from './parsing.reference-range';

type ParsedLine = {
  text: string;
  normalized: string;
  page?: number;
};

type CandidateContext = {
  line: ParsedLine;
  combinedText: string;
  aliasMatch: AliasMatch;
};

type AliasMatch = {
  index: number;
  match: string;
};

type ParsedValue = {
  value: number;
  index: number;
};

type ParsedCandidate = {
  measurement: ParsedMeasurement;
  score: number;
};

const SCORE_WEIGHTS = {
  value: 5,
  unit: 3,
  range: 2,
  resultKeyword: 1,
} as const;

const ALL_MEASUREMENT_ALIASES = LAB_MEASUREMENT_DEFINITIONS.flatMap(
  (definition) => definition.aliases,
);

// Parses a structured lab document into a parsed lab report, extracting measurements, reference ranges, and collection date.
export function parseLabReportDocument(
  document: StructuredLabDocument,
): ParsedLabReport {
  const rows = reconstructRowsFromTokens(document.tokens);
  const lineSource = rows
    .map((row) => ({
      text: row.text,
      page: row.page,
    }))
    .filter((line) => line.text.length > 0);

  if (lineSource.length > 0) {
    return parseLabReportLines(lineSource);
  }

  return parseLabReportText(document.fallbackText ?? '');
}

export function parseLabReportText(text: string): ParsedLabReport {
  return parseLabReportLines(
    text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => ({ text: line })),
  );
}

// Main parsing workflow
function parseLabReportLines(
  lines: Array<{ text: string; page?: number }>,
): ParsedLabReport {
  const sanitizedLines = lines
    .map((line) => ({
      text: line.text.trim(),
      page: line.page,
    }))
    .filter((line) => line.text.length > 0);

  const parsedLines = sanitizedLines.map((line) => ({
    text: line.text,
    normalized: normalizeText(line.text),
    page: line.page,
  }));

  const measurements = createEmptyParsedMeasurements();

  for (const definition of LAB_MEASUREMENT_DEFINITIONS) {
    const candidates = findMeasurementCandidates(
      parsedLines,
      definition.aliases,
    )
      .map((context) => parseMeasurementCandidate(context, definition))
      .filter((candidate): candidate is ParsedCandidate => candidate !== null);

    if (candidates.length === 0) {
      continue;
    }

    candidates.sort((left, right) => right.score - left.score);
    measurements[definition.id] = candidates[0].measurement;
  }

  return {
    collectedAt: parseCollectedAt(sanitizedLines.map((line) => line.text)),
    measurements,
  };
}

// Candidate identification
function findMeasurementCandidates(
  parsedLines: ParsedLine[],
  aliases: RegExp[],
): CandidateContext[] {
  const candidates: CandidateContext[] = [];

  for (let index = 0; index < parsedLines.length; index++) {
    const line = parsedLines[index];
    const aliasMatch = findAliasMatch(line.text, aliases);
    if (!aliasMatch) {
      continue;
    }

    if (isExcludedNarrativeLine(line.normalized)) {
      continue;
    }

    const nextLine =
      index + 1 < parsedLines.length ? parsedLines[index + 1] : undefined;
    const previousLine = index > 0 ? parsedLines[index - 1] : undefined;
    const lineRangeCandidates = collectReferenceRangeCandidates(line.text);
    const hasAmbiguousLeadingValue = hasAmbiguousValue(line.text, aliasMatch);
    const parsedValue = hasAmbiguousLeadingValue
      ? null
      : parseMeasurementValue(line.text, aliasMatch, lineRangeCandidates);
    const hasValidValue = parsedValue !== null;

    const shouldCombineWithNext =
      nextLine !== undefined &&
      line.page === nextLine.page &&
      (isRangeContinuationLine(line, nextLine, {
        previousLine,
        hasValidValue,
        lineRangeCandidates,
      }) ||
        isValueContinuationLine(line, nextLine));

    candidates.push({
      line,
      combinedText: shouldCombineWithNext
        ? `${line.text} ${nextLine.text}`
        : line.text,
      aliasMatch,
    });
  }

  return candidates;
}

function isExcludedNarrativeLine(normalized: string): boolean {
  return /(interpretation|comment|clinical\s+correlation|impression|note\s*:)/.test(
    normalized,
  );
}

function isRangeContinuationLine(
  line: ParsedLine,
  nextLine: ParsedLine,
  context: {
    previousLine?: ParsedLine;
    hasValidValue: boolean;
    lineRangeCandidates: ReferenceRangeCandidate[];
  },
): boolean {
  const normalizedLine = line.normalized;
  const normalizedNext = nextLine.normalized;

  if (/^\d/.test(normalizedNext)) {
    return (
      /(?:ref|reference)\s*range/.test(normalizedLine) ||
      /-\s*$/.test(normalizedLine)
    );
  }

  if (
    !/^(?:ref|reference)(?:\s+range)?\s*:?\s*(?=[\d<>≤≥])/.test(
      normalizedNext,
    )
  ) {
    return false;
  }

  if (!context.hasValidValue) {
    return false;
  }

  if (context.lineRangeCandidates.length > 0) {
    return false;
  }

  if (hasAnyMeasurementAlias(nextLine.text)) {
    return false;
  }

  const nextRangeCandidates = collectReferenceRangeCandidates(nextLine.text);
  if (nextRangeCandidates.length !== 1) {
    return false;
  }

  if (hasPlausibleCompetingMeasurement(context.previousLine, line)) {
    return false;
  }

  return true;
}

function hasAnyMeasurementAlias(text: string): boolean {
  return ALL_MEASUREMENT_ALIASES.some((alias) => alias.test(text));
}

function hasPlausibleCompetingMeasurement(
  previousLine: ParsedLine | undefined,
  currentLine: ParsedLine,
): boolean {
  if (!previousLine) {
    return false;
  }

  if (
    typeof previousLine.page === 'number' &&
    typeof currentLine.page === 'number' &&
    previousLine.page !== currentLine.page
  ) {
    return false;
  }

  const previousAliasMatch = findAliasMatch(
    previousLine.text,
    ALL_MEASUREMENT_ALIASES,
  );

  if (!previousAliasMatch) {
    return false;
  }

  const previousRangeCandidates = collectReferenceRangeCandidates(
    previousLine.text,
  );
  if (previousRangeCandidates.length > 0) {
    return false;
  }

  if (hasAmbiguousValue(previousLine.text, previousAliasMatch)) {
    return false;
  }

  const previousValue = parseMeasurementValue(
    previousLine.text,
    previousAliasMatch,
    previousRangeCandidates,
  );

  return previousValue !== null;
}

function isValueContinuationLine(line: ParsedLine, nextLine: ParsedLine): boolean {
  return !/\d+\.\d+|\b\d{2,}\b/.test(line.text) && /^\d/.test(nextLine.normalized);
}

// Candidate interpretation
function parseMeasurementCandidate(
  context: CandidateContext,
  definition: MeasurementDefinition,
): ParsedCandidate | null {
  if (definition.id === 'tsh' && hasTrAbContext(context.combinedText)) {
    return null;
  }

  if (isTotalHormoneRow(context.combinedText, definition.id)) {
    return null;
  }

  const lineToParse = context.combinedText;
  const hasAmbiguousLeadingValue = hasAmbiguousValue(
    lineToParse,
    context.aliasMatch,
  );
  const rangeCandidates = collectReferenceRangeCandidates(lineToParse);

  const parsedValue = hasAmbiguousLeadingValue
    ? null
    : parseMeasurementValue(lineToParse, context.aliasMatch, rangeCandidates);
  const unit = parseMeasurementUnit(lineToParse, definition.unitPattern, {
    valueIndex: parsedValue?.index,
    rangeCandidates,
  });
  const range = parseReferenceRange(
    lineToParse,
    parsedValue?.index,
    rangeCandidates,
  );

  if (
    hasAmbiguousLeadingValue &&
    !hasReliableTwoSidedRange(lineToParse, rangeCandidates)
  ) {
    return null;
  }

  const value = parsedValue?.value ?? null;

  if (value === null && !unit && !range) {
    return null;
  }

  const measurement: ParsedMeasurement = {
    ...(value !== null ? { value } : {}),
    ...(unit ? { unit } : {}),
    ...(range ? { referenceRange: range } : {}),
  };

  const score =
    (value !== null ? SCORE_WEIGHTS.value : 0) +
    (unit ? SCORE_WEIGHTS.unit : 0) +
    (range ? SCORE_WEIGHTS.range : 0) +
    (context.line.normalized.includes('result')
      ? SCORE_WEIGHTS.resultKeyword
      : 0);

  return {
    measurement,
    score,
  };
}

function hasTrAbContext(text: string): boolean {
  const normalized = normalizeText(text);
  return /(receptor\s+antibod|\btrab\b|\btshr\b|tsh-r)/.test(normalized);
}

function isTotalHormoneRow(
  text: string,
  measurementId: LabMeasurementId,
): boolean {
  const normalized = normalizeText(text);

  // This parser intentionally does not map Total T3/T4 rows into Free T3/T4
  // because they are clinically distinct measurements with different units
  // and reference intervals in many lab systems.
  if (measurementId === 'freeT3') {
    const hasFreeLabel = /\b(?:free\s*t3|t3\s*free)\b/.test(normalized);
    const hasTotalLabel = /\b(?:total\s*t3|t3\s*total)\b/.test(normalized);
    const hasContradictoryFreeTotalLabel =
      /\b(?:free\s*t3|t3\s*free)\s*total\b|\btotal\s*(?:free\s*t3|t3\s*free)\b/.test(
        normalized,
      );

    if (hasContradictoryFreeTotalLabel) {
      return true;
    }

    if (!hasFreeLabel && hasTotalLabel) {
      return true;
    }

    return false;
  }

  if (measurementId === 'freeT4') {
    const hasFreeLabel = /\b(?:free\s*t4|t4\s*free)\b/.test(normalized);
    const hasTotalLabel = /\b(?:total\s*t4|t4\s*total)\b/.test(normalized);
    const hasContradictoryFreeTotalLabel =
      /\b(?:free\s*t4|t4\s*free)\s*total\b|\btotal\s*(?:free\s*t4|t4\s*free)\b/.test(
        normalized,
      );

    if (hasContradictoryFreeTotalLabel) {
      return true;
    }

    if (!hasFreeLabel && hasTotalLabel) {
      return true;
    }

    return false;
  }

  return false;
}

// Measurement value parsing

function parseMeasurementValue(
  text: string,
  aliasMatch: AliasMatch,
  rangeCandidates: Array<{ index: number; end: number }>,
): ParsedValue | null {
  if (hasInequalityValue(text, aliasMatch)) {
    return null;
  }

  const afterAliasStart = aliasMatch.index + aliasMatch.match.length;
  const afterAlias = text.slice(afterAliasStart, afterAliasStart + 80);

  // Keep value extraction intentionally narrow to avoid consuming ages,
  // reference-range bounds, and other non-result numbers near aliases.
  const numberMatches = afterAlias.matchAll(/\b\d+(?:\.\d+)?\b/g);
  for (const match of numberMatches) {
    const raw = match[0];
    const value = Number(raw);
    const indexWithinAfterAlias = match.index;

    const index = afterAliasStart + indexWithinAfterAlias;

    const prefix = text.slice(Math.max(0, index - 1), index);
    if (prefix === '/' || prefix === '-') {
      continue;
    }

    const suffix = text.slice(index + raw.length, index + raw.length + 8);
    if (/\s*(?:yr|years?|months?)\b/i.test(suffix)) {
      continue;
    }

    if (isWithinReferenceRangeSpan(index, raw.length, rangeCandidates)) {
      continue;
    }

    return { value, index };
  }

  return null;
}

function isWithinReferenceRangeSpan(
  startIndex: number,
  tokenLength: number,
  rangeCandidates: Array<{ index: number; end: number }>,
): boolean {
  const endIndex = startIndex + tokenLength;
  return rangeCandidates.some(
    (candidate) => startIndex >= candidate.index && endIndex <= candidate.end,
  );
}

function hasInequalityValue(text: string, aliasMatch: AliasMatch): boolean {
  const after = text.slice(
    aliasMatch.index + aliasMatch.match.length,
    aliasMatch.index + aliasMatch.match.length + 24,
  );
  return /^\s*[:=]?\s*(?:<|>|≤|≥)/.test(after);
}

function hasAmbiguousValue(text: string, aliasMatch: AliasMatch): boolean {
  const afterAlias = text.slice(
    aliasMatch.index + aliasMatch.match.length,
    aliasMatch.index + aliasMatch.match.length + 32,
  );
  // OCR often confuses 0/8 with O/B in leading result positions.
  // We drop those candidate values unless a reliable range is still present.
  return /^\s*[:=]?\s*(?:[bBoO][.,]?\d|\d+[.,]?\d*[oObB]|\d+\.[oObB]\d+)/.test(
    afterAlias,
  );
}

// Finds the first match of any alias in the text and returns its index and matched string.
function findAliasMatch(text: string, aliases: RegExp[]): AliasMatch | null {
  for (const alias of aliases) {
    const match = alias.exec(text);
    if (match && typeof match.index === 'number') {
      return {
        index: match.index,
        match: match[0],
      };
    }
  }

  return null;
}

function normalizeText(text: string): string {
  return text
    .replace(/[–—]/g, '-')
    .replace(/[µμ]/g, 'u')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
