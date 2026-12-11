import { describe, expect, it } from 'vitest';

import { parseCollectedAt } from './parsing.date';

describe('parsing.date', () => {
  it('extracts an inline ISO collection date', () => {
    const collectedAt = parseCollectedAt([
      'Specimen collection date: 2026-10-15',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBe('2026-10-15');
  });

  it('extracts a next-line continuation date with time and timezone', () => {
    const collectedAt = parseCollectedAt([
      'Date collected:',
      'Oct 7, 2026 09:31 AM UTC',
      'Free T4 1.1 ng/dL',
    ]);

    expect(collectedAt).toBe('2026-10-07');
  });

  it('does not use non-collection labels such as DOB', () => {
    const collectedAt = parseCollectedAt(['DOB: 1990-02-05', 'TSH 2.1 uIU/mL']);

    expect(collectedAt).toBeNull();
  });

  it('returns null for ambiguous slash dates in a collection segment', () => {
    const collectedAt = parseCollectedAt([
      'Collected on 01/02/2026',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('returns null when multiple different collection dates are found', () => {
    const collectedAt = parseCollectedAt([
      'Collection date: 2026-10-01',
      'Sample date: 2026-10-02',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('accepts day-first month-name dates', () => {
    const collectedAt = parseCollectedAt([
      'Date drawn: 7 October 2026',
      'TRAb 1.4 IU/L',
    ]);

    expect(collectedAt).toBe('2026-10-07');
  });

  it('ignores invalid calendar dates', () => {
    const collectedAt = parseCollectedAt([
      'Collection date: 2026-02-31',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it.each([
    ['Collected on 31/01/2026', '2026-01-31'],
    ['Collected on 01/31/2026', '2026-01-31'],
  ])('normalizes unambiguous slash date format: %s', (line, expected) => {
    const collectedAt = parseCollectedAt([line]);

    expect(collectedAt).toBe(expected);
  });

  it('returns null when the next line after a label is blank', () => {
    const collectedAt = parseCollectedAt([
      'Collection date:',
      '   ',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('returns null when a label-only line is followed by non-date text', () => {
    const collectedAt = parseCollectedAt([
      'Date drawn:',
      'pending lab processing',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('returns null when continuation line contains ambiguous slash date', () => {
    const collectedAt = parseCollectedAt([
      'Date collected:',
      '01/02/2026',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('returns null when continuation line is date-shaped but invalid', () => {
    const collectedAt = parseCollectedAt([
      'Collection date:',
      '2026-02-31',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('returns null when a collection segment includes multiple different inline dates', () => {
    const collectedAt = parseCollectedAt([
      'Collection date: 2026-01-01 2026-01-03',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it('supports valid historical collection dates', () => {
    const collectedAt = parseCollectedAt([
      'Collection date: 1850-01-01',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBe('1850-01-01');
  });

  it('rejects slash dates that normalize to invalid calendar values', () => {
    expect(parseCollectedAt(['Collected on 31/13/2026'])).toBeNull();
    expect(parseCollectedAt(['Collected on 02/31/2026'])).toBeNull();
    expect(parseCollectedAt(['Collected on 31/02/2026'])).toBeNull();
  });

  it('rejects invalid textual month/day combinations', () => {
    expect(parseCollectedAt(['Collection date: Feb 30 2026'])).toBeNull();
    expect(parseCollectedAt(['Date drawn: 31 Feb 2026'])).toBeNull();
  });

  it('extracts collection date when mixed with other labels on the same line', () => {
    const collectedAt = parseCollectedAt([
      'DOB: 1990-02-05 Collection date: 1851-03-09 Received date: 1851-03-11',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBe('1851-03-09');
  });

  it('returns null when one collection segment includes mixed-format conflicting dates', () => {
    const collectedAt = parseCollectedAt([
      'Collection date: Oct 7 2026 and 2026-10-08',
      'TSH 2.1 uIU/mL',
    ]);

    expect(collectedAt).toBeNull();
  });

  it.each([
    ['jan', 1],
    ['january', 1],
    ['feb', 2],
    ['february', 2],
    ['mar', 3],
    ['march', 3],
    ['apr', 4],
    ['april', 4],
    ['may', 5],
    ['jun', 6],
    ['june', 6],
    ['jul', 7],
    ['july', 7],
    ['aug', 8],
    ['august', 8],
    ['sep', 9],
    ['sept', 9],
    ['september', 9],
    ['oct', 10],
    ['october', 10],
    ['nov', 11],
    ['november', 11],
    ['dec', 12],
    ['december', 12],
  ])('supports month token "%s" for month-first and day-first date parsing', (token, month) => {
    const expected = `2026-${String(month).padStart(2, '0')}-07`;

    expect(parseCollectedAt([`Collection date: ${token} 7 2026`])).toBe(expected);
    expect(parseCollectedAt([`Date drawn: 7 ${token} 2026`])).toBe(expected);
  });
});
