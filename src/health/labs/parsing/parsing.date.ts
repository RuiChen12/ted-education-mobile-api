type DateLabelKind = 'collection' | 'other';

type DateLabelMatch = {
  kind: DateLabelKind;
  start: number;
  end: number;
};

type ParsedDateEvidence = {
  uniqueDates: Set<string>;
  hasAmbiguousDate: boolean;
};

const MONTH_NAME_GROUPS: readonly (readonly string[])[] = [
  ['jan', 'january'],
  ['feb', 'february'],
  ['mar', 'march'],
  ['apr', 'april'],
  ['may'],
  ['jun', 'june'],
  ['jul', 'july'],
  ['aug', 'august'],
  ['sep', 'sept', 'september'],
  ['oct', 'october'],
  ['nov', 'november'],
  ['dec', 'december'],
];

const MONTH_NAMES =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';

const COLLECTION_LABEL_PATTERN = new RegExp(
  `\\b(?:specimen\\s+collection\\s+date|collection\\s+date|date\\s+collected|collected\\s*(?:on|om)|sample\\s+date|date\\s+drawn|drawn\\s+date|collected(?=\\s*(?::|=|-|$|\\d|(?:${MONTH_NAMES})\\b))|drawn(?=\\s*(?::|=|-|$|\\d|(?:${MONTH_NAMES})\\b)))\\b`,
  'gi',
);

const OTHER_DATE_LABEL_PATTERN =
  /\b(?:dob|date\s+of\s+birth|birth\s+date|received\s+date|date\s+received|report\s+date|reported\s+date|date\s+reported|printed\s+date|date\s+printed|order\s+date|ordered\s+date|date\s+ordered)\b/gi;

const ISO_DATE_PATTERN = /(\d{4})-(\d{2})-(\d{2})/gi;
const SLASH_DATE_PATTERN = /(\d{1,2})\/(\d{1,2})\/(\d{4})/gi;
const MONTH_FIRST_DATE_PATTERN = new RegExp(
  `\\b(${MONTH_NAMES})\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`,
  'gi',
);
const DAY_FIRST_DATE_PATTERN = new RegExp(
  `\\b(\\d{1,2})\\s+(${MONTH_NAMES})\\s+(\\d{4})\\b`,
  'gi',
);

const STANDALONE_DATE_WITH_OPTIONAL_TIME_PATTERN = new RegExp(
  `^(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{4}|(?:${MONTH_NAMES})\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+(?:${MONTH_NAMES})\\s+\\d{4})(?:\\s+[tT]?\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*(?:am|pm))?)?(?:\\s*[A-Z]{2,5})?$`,
  'i',
);

export function parseCollectedAt(lines: string[]): string | null {
  const foundCollectionDates = new Set<string>();
  let hasAmbiguousCollectionSegment = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const labels = findDateLabelMatches(line);
    const collectionLabels = labels.filter(
      (label) => label.kind === 'collection',
    );
    if (collectionLabels.length === 0) {
      continue;
    }

    for (const label of collectionLabels) {
      const nextLabelStart =
        labels.find((candidate) => candidate.start > label.end)?.start ??
        line.length;

      const inlineSegment = line.slice(label.end, nextLabelStart);
      const inlineEvidence = collectDateEvidence(inlineSegment);
      if (inlineEvidence.hasAmbiguousDate) {
        hasAmbiguousCollectionSegment = true;
        continue;
      }

      const inlineDate = getSingleDate(inlineEvidence.uniqueDates);
      if (inlineDate !== null) {
        foundCollectionDates.add(inlineDate);
        continue;
      }

      if (!isLabelOnlySegment(inlineSegment) || index + 1 >= lines.length) {
        continue;
      }

      const nextLine = lines[index + 1].trim();
      if (!isLikelyDateContinuation(nextLine)) {
        continue;
      }

      const nextLineEvidence = collectDateEvidence(nextLine);
      if (nextLineEvidence.hasAmbiguousDate) {
        hasAmbiguousCollectionSegment = true;
        continue;
      }

      const nextLineDate = getSingleDate(nextLineEvidence.uniqueDates);
      if (nextLineDate === null) {
        continue;
      }

      foundCollectionDates.add(nextLineDate);
    }
  }

  if (hasAmbiguousCollectionSegment) {
    return null;
  }

  if (foundCollectionDates.size === 0) {
    return null;
  }

  return foundCollectionDates.size === 1 ? [...foundCollectionDates][0] : null;
}

function findDateLabelMatches(line: string): DateLabelMatch[] {
  const matches: DateLabelMatch[] = [];

  for (const match of line.matchAll(COLLECTION_LABEL_PATTERN)) {
    const start = match.index;
    matches.push({
      kind: 'collection',
      start,
      end: start + match[0].length,
    });
  }

  for (const match of line.matchAll(OTHER_DATE_LABEL_PATTERN)) {
    const start = match.index;
    matches.push({
      kind: 'other',
      start,
      end: start + match[0].length,
    });
  }

  return matches.sort((left, right) => left.start - right.start);
}

function isLabelOnlySegment(segment: string): boolean {
  return /^[\s:;,.-]*$/.test(segment);
}

function isLikelyDateContinuation(line: string): boolean {
  if (!line) {
    return false;
  }

  return STANDALONE_DATE_WITH_OPTIONAL_TIME_PATTERN.test(line);
}

function collectDateEvidence(line: string): ParsedDateEvidence {
  const uniqueDates = new Set<string>();
  let hasAmbiguousDate = false;

  for (const match of line.matchAll(ISO_DATE_PATTERN)) {
    const normalized = normalizeDateParts(
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
    );
    if (normalized) {
      uniqueDates.add(normalized);
    }
  }

  for (const match of line.matchAll(SLASH_DATE_PATTERN)) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);

    if (first <= 12 && second <= 12) {
      hasAmbiguousDate = true;
      continue;
    }

    if (first > 12 && second <= 12) {
      const normalized = normalizeDateParts(year, second, first);
      if (normalized) {
        uniqueDates.add(normalized);
      }
      continue;
    }

    if (second > 12 && first <= 12) {
      const normalized = normalizeDateParts(year, first, second);
      if (normalized) {
        uniqueDates.add(normalized);
      }
    }
  }

  for (const match of line.matchAll(MONTH_FIRST_DATE_PATTERN)) {
    const month = monthNameToNumber(match[1]);
    const day = Number(match[2]);
    const year = Number(match[3]);

    const normalized = normalizeDateParts(year, month, day);
    if (normalized) {
      uniqueDates.add(normalized);
    }
  }

  for (const match of line.matchAll(DAY_FIRST_DATE_PATTERN)) {
    const day = Number(match[1]);
    const month = monthNameToNumber(match[2]);
    const year = Number(match[3]);

    const normalized = normalizeDateParts(year, month, day);
    if (normalized) {
      uniqueDates.add(normalized);
    }
  }

  if (uniqueDates.size > 1) {
    hasAmbiguousDate = true;
  }

  return {
    uniqueDates,
    hasAmbiguousDate,
  };
}

function getSingleDate(uniqueDates: Set<string>): string | null {
  if (uniqueDates.size !== 1) {
    return null;
  }

  let date: string | null = null;
  for (const singleDate of uniqueDates) {
    date = singleDate;
  }

  return date;
}

function monthNameToNumber(value: string): number {
  const normalized = value.toLowerCase();
  return (
    MONTH_NAME_GROUPS.findIndex((monthTokens) =>
      monthTokens.includes(normalized),
    ) + 1
  );
}

function normalizeDateParts(
  year: number,
  month: number,
  day: number,
): string | null {
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}
