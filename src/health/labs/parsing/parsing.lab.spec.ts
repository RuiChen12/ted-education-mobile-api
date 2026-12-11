import { describe, expect, it } from 'vitest';

import { parseLabReportDocument, parseLabReportText } from './parsing.lab';
import type { LabDocumentToken } from '../types/types.documents';

function makeToken(input: {
  text: string;
  page: number;
  x: number;
  y: number;
  width?: number;
  height?: number;
}): LabDocumentToken {
  return {
    text: input.text,
    page: input.page,
    bbox: {
      x: input.x,
      y: input.y,
      width: input.width ?? 12,
      height: input.height ?? 10,
    },
  };
}

describe('parsing.lab', () => {
  it('parses all seven measurements from representative report text', () => {
    const report = parseLabReportText(
      [
        'Specimen collection date: 2026-10-15',
        'TSH Result: 2.30 uIU/mL Reference Range 0.40-4.50',
        'FT4 1.10 ng/dL Ref range 0.80-1.80',
        'Free T3 3.20 pg/mL Ref range 2.00-4.40',
        'TRAb 1.40 IU/L normal <1.75',
        'TSI 120 % reference <= 140',
        'TPO Ab 20 IU/mL normal <35',
        'Selenium 115 ug/L range 70-150',
      ].join('\n'),
    );

    expect(report.collectedAt).toBe('2026-10-15');

    expect(report.measurements.tsh).toEqual({
      value: 2.3,
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });

    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });

    expect(report.measurements.freeT3).toEqual({
      value: 3.2,
      unit: 'pg/mL',
      referenceRange: { low: 2, high: 4.4 },
    });

    expect(report.measurements.trab).toEqual({
      value: 1.4,
      unit: 'IU/L',
      referenceRange: { high: 1.75 },
    });

    expect(report.measurements.tsi).toEqual({
      value: 120,
      unit: '%',
      referenceRange: { high: 140 },
    });

    expect(report.measurements.tpo).toEqual({
      value: 20,
      unit: 'IU/mL',
      referenceRange: { high: 35 },
    });

    expect(report.measurements.selenium).toEqual({
      value: 115,
      unit: 'mcg/L',
      referenceRange: { low: 70, high: 150 },
    });
  });

  it('supports zero values and equivalent unit forms', () => {
    const report = parseLabReportText(
      [
        'Collection date: 2026-11-01',
        'TSH 2.3 uIU/mL mIU/L reference range 0.4-4.5',
        'TSI 0 % reference <= 140',
      ].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.3,
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });

    expect(report.measurements.tsi).toEqual({
      value: 0,
      unit: '%',
      referenceRange: { high: 140 },
    });
  });

  it('keeps parsed value and range when a unit is unsupported or conflicting', () => {
    const report = parseLabReportText(
      [
        'Free T4 1.2 mg/L ref range 0.8-1.8',
        'Free T3 3.2 pg/mL pmol/L ref range 2.0-4.4',
      ].join('\n'),
    );

    expect(report.measurements.freeT4).toEqual({
      value: 1.2,
      referenceRange: { low: 0.8, high: 1.8 },
    });

    expect(report.measurements.freeT3).toEqual({
      value: 3.2,
      referenceRange: { low: 2, high: 4.4 },
    });
  });

  it('keeps TSH value but omits unsupported OCR-like unit spelling', () => {
    const report = parseLabReportText('TSH 2.10 ulU/mL');

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
    });
  });

  it('handles ambiguous OCR-like values when a reliable range exists', () => {
    const report = parseLabReportText('Free T4 O.8 ng/dL reference 0.8-1.8');

    expect(report.measurements.freeT4).toEqual({
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('rejects ambiguous values when no reliable two-sided range is present', () => {
    const report = parseLabReportText('Free T4 O.8 ng/dL normal <= 1.8');

    expect(report.measurements.freeT4).toBeNull();
  });

  it('treats inequality prefixes as non-numeric results while retaining metadata', () => {
    const report = parseLabReportText('TSH <0.1 uIU/mL ref range 0.4-4.5');

    expect(report.measurements.tsh).toEqual({
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('filters narrative-only lines and leaves the measurement null', () => {
    const report = parseLabReportText(
      'TSH interpretation: clinically correlated',
    );

    expect(report.measurements.tsh).toBeNull();
  });

  it('prefers the highest scoring candidate for the same measurement', () => {
    const report = parseLabReportText(
      ['TSH 2.1', 'TSH Result 2.5 uIU/mL reference range 0.4-4.5'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.5,
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('avoids mapping TRAb context into TSH measurements', () => {
    const report = parseLabReportText(
      'TSH receptor antibodies (TRAb) 2.1 IU/L reference <= 1.75',
    );

    expect(report.measurements.tsh).toBeNull();
    expect(report.measurements.trab).toEqual({
      value: 2.1,
      unit: 'IU/L',
      referenceRange: { high: 1.75 },
    });
  });

  it('does not map total hormone rows into free hormone measurements', () => {
    const report = parseLabReportText(
      [
        'Free T3 Total 130 pg/mL reference range 80-180',
        'Free T3 3.1 pg/mL reference range 2.0-4.4',
        'Free T4 Total 9.0 ng/dL reference range 4.5-12.0',
        'Free T4 1.0 ng/dL reference range 0.8-1.8',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toEqual({
      value: 3.1,
      unit: 'pg/mL',
      referenceRange: { low: 2, high: 4.4 },
    });

    expect(report.measurements.freeT4).toEqual({
      value: 1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('omits plain total T3/T4 rows regardless of label order', () => {
    const report = parseLabReportText(
      [
        'Total T3 130 pg/mL reference range 80-180',
        'T3 Total 135 pg/mL reference range 80-180',
        'Total T4 9.0 ng/dL reference range 4.5-12.0',
        'T4 Total 9.5 ng/dL reference range 4.5-12.0',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toBeNull();
    expect(report.measurements.freeT4).toBeNull();
  });

  it('parses valid free T3/T4 rows with both supported free label orderings', () => {
    const report = parseLabReportText(
      [
        'Free T3 3.1 pg/mL reference range 2.0-4.4',
        'T3 Free 3.0 pg/mL reference range 2.0-4.4',
        'Free T4 1.1 ng/dL reference range 0.8-1.8',
        'T4 Free 1.0 ng/dL reference range 0.8-1.8',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toEqual({
      value: 3.1,
      unit: 'pg/mL',
      referenceRange: { low: 2, high: 4.4 },
    });

    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('omits contradictory free/total hormone labels as ambiguous', () => {
    const report = parseLabReportText(
      [
        'Free T3 Total 130 pg/mL reference range 80-180',
        'Total Free T4 9.0 ng/dL reference range 4.5-12.0',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toBeNull();
    expect(report.measurements.freeT4).toBeNull();
  });

  it('keeps valid free measurements when separate total measurements appear elsewhere', () => {
    const report = parseLabReportText(
      [
        'Total T3 130 pg/mL reference range 80-180',
        'Free T3 3.1 pg/mL reference range 2.0-4.4',
        'Total T4 9.0 ng/dL reference range 4.5-12.0',
        'Free T4 1.0 ng/dL reference range 0.8-1.8',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toEqual({
      value: 3.1,
      unit: 'pg/mL',
      referenceRange: { low: 2, high: 4.4 },
    });
    expect(report.measurements.freeT4).toEqual({
      value: 1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('keeps a valid free candidate when a combined context also includes a separate total result', () => {
    const report = parseLabReportText(
      [
        'Free T3',
        '3.2 pg/mL Total T3 130 pg/mL reference range 2.0-4.4',
        'Free T4',
        '1.1 ng/dL Total T4 9.2 ng/dL reference range 0.8-1.8',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toEqual({
      value: 3.2,
      unit: 'pg/mL',
      referenceRange: { low: 2, high: 4.4 },
    });

    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('prefers a valid free candidate over ambiguous contradictory candidates', () => {
    const report = parseLabReportText(
      [
        'Free T3 Total 130 pg/mL reference range 80-180',
        'Free T3 Result 3.1 pg/mL reference range 2.0-4.4',
        'Free T4 Total 9.1 ng/dL reference range 4.5-12.0',
        'Free T4 Result 1.0 ng/dL reference range 0.8-1.8',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toEqual({
      value: 3.1,
      unit: 'pg/mL',
      referenceRange: { low: 2, high: 4.4 },
    });

    expect(report.measurements.freeT4).toEqual({
      value: 1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('preserves parsing of the other five measurements while free/total ambiguity is filtered', () => {
    const report = parseLabReportText(
      [
        'Specimen collection date: 2026-10-15',
        'TSH 2.2 uIU/mL reference range 0.4-4.5',
        'TRAb 1.4 IU/L normal <1.75',
        'TSI 122 % reference <= 140',
        'TPO Ab 21 IU/mL normal <35',
        'Selenium 116 ug/L range 70-150',
        'Free T3 Total 130 pg/mL reference range 80-180',
        'Free T4 Total 9.0 ng/dL reference range 4.5-12.0',
      ].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.2,
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });

    expect(report.measurements.trab).toEqual({
      value: 1.4,
      unit: 'IU/L',
      referenceRange: { high: 1.75 },
    });

    expect(report.measurements.tsi).toEqual({
      value: 122,
      unit: '%',
      referenceRange: { high: 140 },
    });

    expect(report.measurements.tpo).toEqual({
      value: 21,
      unit: 'IU/mL',
      referenceRange: { high: 35 },
    });

    expect(report.measurements.selenium).toEqual({
      value: 116,
      unit: 'mcg/L',
      referenceRange: { low: 70, high: 150 },
    });

    expect(report.measurements.freeT3).toBeNull();
    expect(report.measurements.freeT4).toBeNull();
  });

  it('combines continuation lines for separated values and ranges', () => {
    const report = parseLabReportText(
      [
        'Free T4',
        '1.1 ng/dL',
        'TSH 2.4 uIU/mL Reference Range',
        '0.4 - 4.5',
      ].join('\n'),
    );

    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
    });

    expect(report.measurements.tsh).toEqual({
      value: 2.4,
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('rejects numeric range continuation across page boundaries and preserves value/unit', () => {
    const report = parseLabReportDocument({
      tokens: [
        makeToken({ text: 'TSH', page: 1, x: 10, y: 10 }),
        makeToken({ text: '2.10', page: 1, x: 34, y: 10 }),
        makeToken({ text: 'uIU/mL', page: 1, x: 62, y: 10 }),
        makeToken({ text: 'Reference', page: 1, x: 104, y: 10 }),
        makeToken({ text: 'Range', page: 1, x: 150, y: 10 }),
        makeToken({ text: '0.40', page: 2, x: 10, y: 10 }),
        makeToken({ text: '-', page: 2, x: 30, y: 10, width: 4, height: 8 }),
        makeToken({ text: '4.50', page: 2, x: 38, y: 10 }),
      ],
      fallbackText: '',
    });

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'uIU/mL',
    });
  });

  it('rejects measurement value continuation across page boundaries', () => {
    const report = parseLabReportDocument({
      tokens: [
        makeToken({ text: 'Free', page: 1, x: 10, y: 10 }),
        makeToken({ text: 'T4', page: 1, x: 36, y: 10 }),
        makeToken({ text: '1.10', page: 2, x: 10, y: 10 }),
        makeToken({ text: 'ng/dL', page: 2, x: 40, y: 10 }),
      ],
      fallbackText: '',
    });

    expect(report.measurements.freeT4).toBeNull();
  });

  it('preserves alias-priority value extraction when continuation text is combined', () => {
    const report = parseLabReportText(
      ['Free Thyroxine 2026 (FT4) Reference Range', '1.2 ng/dL 0.8-1.8'].join(
        '\n',
      ),
    );

    expect(report.measurements.freeT4).toEqual({
      value: 1.2,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('associates explicit adjacent reference rows when alias and value are valid', () => {
    const report = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Ref 0.40 - 4.50'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('supports explicit reference continuation label variants', () => {
    const refInline = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Ref 0.40 - 4.50'].join('\n'),
    );
    const refColon = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Ref: 0.40 - 4.50'].join('\n'),
    );
    const referenceColon = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Reference: 0.40 - 4.50'].join('\n'),
    );
    const referenceRange = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Reference Range: 0.40 - 4.50'].join('\n'),
    );
    const refUpperBound = parseLabReportText(
      ['TRAb 1.10 IU/L', 'Ref < 1.75'].join('\n'),
    );

    expect(refInline.measurements.tsh?.referenceRange).toEqual({
      low: 0.4,
      high: 4.5,
    });
    expect(refColon.measurements.tsh?.referenceRange).toEqual({
      low: 0.4,
      high: 4.5,
    });
    expect(referenceColon.measurements.tsh?.referenceRange).toEqual({
      low: 0.4,
      high: 4.5,
    });
    expect(referenceRange.measurements.tsh?.referenceRange).toEqual({
      low: 0.4,
      high: 4.5,
    });
    expect(refUpperBound.measurements.trab?.referenceRange).toEqual({
      high: 1.75,
    });
  });

  it('rejects narrative and heading reference rows as explicit continuations', () => {
    const narrative = parseLabReportText(
      [
        'TSH 2.10 mIU/L',
        'For reference only, population interval 0.40 - 4.50',
      ].join('\n'),
    );
    const heading = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Reference Table', '0.40 - 4.50'].join('\n'),
    );

    expect(narrative.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
    expect(heading.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
  });

  it('associates multiple independent measurement/reference pairs', () => {
    const report = parseLabReportText(
      [
        'TSH 2.10 mIU/L',
        'Ref 0.40 - 4.50',
        'Free T4 1.10 ng/dL',
        'Ref 0.80 - 1.80',
      ].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
      referenceRange: { low: 0.4, high: 4.5 },
    });
    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('rejects explicit reference association when a plausible competing prior measurement exists', () => {
    const report = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Free T4 1.10 ng/dL', 'Ref 0.40 - 4.50'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
    });
  });

  it('rejects explicit reference association when next row has conflicting measurement alias', () => {
    const report = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Ref Free T4 0.40 - 4.50'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
  });

  it('rejects explicit reference association when the reference row is parseable but includes a measurement alias', () => {
    const report = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Ref: 0.40 - 4.50 TSH'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
  });

  it('rejects explicit reference association when continuation row contains multiple ranges', () => {
    const report = parseLabReportText(
      ['TSH 2.10 mIU/L', 'Ref 0.40 - 4.50 and 0.50 - 5.00'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
  });

  it('rejects explicit reference association when current line has no valid numeric value', () => {
    const report = parseLabReportText(
      ['TSH -2.1 mIU/L', 'Ref 0.40 - 4.50'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      unit: 'mIU/L',
    });
  });

  it('rejects explicit reference association across page boundaries', () => {
    const report = parseLabReportDocument({
      tokens: [
        makeToken({ text: 'TSH', page: 1, x: 10, y: 10 }),
        makeToken({ text: '2.10', page: 1, x: 36, y: 10 }),
        makeToken({ text: 'mIU/L', page: 1, x: 66, y: 10 }),
        makeToken({ text: 'Ref', page: 2, x: 10, y: 10 }),
        makeToken({ text: '0.40', page: 2, x: 30, y: 10 }),
        makeToken({ text: '-', page: 2, x: 48, y: 10, width: 4, height: 8 }),
        makeToken({ text: '4.50', page: 2, x: 56, y: 10 }),
      ],
      fallbackText: '',
    });

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
    });
  });

  it('allows explicit continuation when previous line is on a different page', () => {
    const report = parseLabReportDocument({
      tokens: [
        makeToken({ text: 'TSH', page: 1, x: 10, y: 10 }),
        makeToken({ text: '2.10', page: 1, x: 36, y: 10 }),
        makeToken({ text: 'mIU/L', page: 1, x: 66, y: 10 }),
        makeToken({ text: 'Free', page: 2, x: 10, y: 10 }),
        makeToken({ text: 'T4', page: 2, x: 34, y: 10 }),
        makeToken({ text: '1.10', page: 2, x: 56, y: 10 }),
        makeToken({ text: 'ng/dL', page: 2, x: 84, y: 10 }),
        makeToken({ text: 'Ref', page: 2, x: 10, y: 28 }),
        makeToken({ text: '0.80', page: 2, x: 30, y: 28 }),
        makeToken({ text: '-', page: 2, x: 48, y: 28, width: 4, height: 8 }),
        makeToken({ text: '1.80', page: 2, x: 56, y: 28 }),
      ],
      fallbackText: '',
    });

    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('allows explicit continuation when prior measurement already has its own range', () => {
    const report = parseLabReportText(
      [
        'TSH 2.10 mIU/L Ref 0.40 - 4.50',
        'Free T4 1.10 ng/dL',
        'Ref 0.80 - 1.80',
      ].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
      referenceRange: { low: 0.4, high: 4.5 },
    });
    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('rejects explicit continuation when current line already has a reference range', () => {
    const report = parseLabReportText(
      ['TSH 2.10 mIU/L Ref 0.40 - 4.50', 'Ref: 0.50 - 5.00'].join('\n'),
    );

    expect(report.measurements.tsh).toEqual({
      value: 2.1,
      unit: 'mIU/L',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('allows explicit continuation when prior measurement value is ambiguous', () => {
    const report = parseLabReportText(
      ['TSH O.8 mIU/L', 'Free T4 1.10 ng/dL', 'Ref 0.80 - 1.80'].join('\n'),
    );

    expect(report.measurements.tsh).toBeNull();
    expect(report.measurements.freeT4).toEqual({
      value: 1.1,
      unit: 'ng/dL',
      referenceRange: { low: 0.8, high: 1.8 },
    });
  });

  it('uses reconstructed token rows before fallback text when tokens are present', () => {
    const report = parseLabReportDocument({
      tokens: [
        makeToken({ text: 'TSH', page: 1, x: 10, y: 10 }),
        makeToken({ text: '2.0', page: 1, x: 28, y: 10 }),
        makeToken({ text: 'uIU/mL', page: 1, x: 48, y: 10 }),
      ],
      fallbackText: 'TSH 9.9 uIU/mL',
    });

    expect(report.measurements.tsh).toEqual({
      value: 2,
      unit: 'uIU/mL',
    });
  });

  it('falls back to plain text parsing when no tokens are reconstructed', () => {
    const report = parseLabReportDocument({
      tokens: [],
      fallbackText: 'Selenium 110 ug/L range 70-150',
    });

    expect(report.measurements.selenium).toEqual({
      value: 110,
      unit: 'mcg/L',
      referenceRange: { low: 70, high: 150 },
    });
  });

  it('handles documents without tokens and without fallback text', () => {
    const report = parseLabReportDocument({
      tokens: [],
    });

    expect(report.measurements).toEqual({
      tsh: null,
      freeT4: null,
      freeT3: null,
      trab: null,
      tsi: null,
      tpo: null,
      selenium: null,
    });
  });

  it('returns null measurements when no candidate data is present', () => {
    const report = parseLabReportText(
      'General note: no analyte values provided',
    );

    expect(report.measurements).toEqual({
      tsh: null,
      freeT4: null,
      freeT3: null,
      trab: null,
      tsi: null,
      tpo: null,
      selenium: null,
    });
  });

  it('omits free-measurement candidates that have no value, unit, or range data', () => {
    const report = parseLabReportText('Free T4');

    expect(report.measurements.freeT4).toBeNull();
  });

  it('rejects free T3/T4 candidates expressed as total rows via alternate free aliases', () => {
    const report = parseLabReportText(
      [
        'Free Triiodothyronine Total T3 130 pg/mL reference range 80-180',
        'Free Thyroxine Total T4 9.0 ng/dL reference range 4.5-12.0',
      ].join('\n'),
    );

    expect(report.measurements.freeT3).toBeNull();
    expect(report.measurements.freeT4).toBeNull();
  });

  it('parses very large finite numeric candidates within the alias extraction window', () => {
    const huge = '9'.repeat(500);
    const report = parseLabReportText(
      `TSH ${huge} uIU/mL reference range 0.4-4.5`,
    );

    expect(report.measurements.tsh).toEqual({
      value: 1e79,
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('skips numeric fragments prefixed by slash or hyphen in value parsing', () => {
    const slashPrefixed = parseLabReportText(
      'TSH /2.1 uIU/mL reference range 0.4-4.5',
    );
    const hyphenPrefixed = parseLabReportText(
      'TSH -2.1 uIU/mL reference range 0.4-4.5',
    );

    expect(slashPrefixed.measurements.tsh).toEqual({
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });

    expect(hyphenPrefixed.measurements.tsh).toEqual({
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });

  it('skips age-like numbers and avoids using reference-range bounds as result values', () => {
    const report = parseLabReportText(
      'TSH 30 years uIU/mL reference range 0.4-4.5',
    );

    expect(report.measurements.tsh).toEqual({
      unit: 'uIU/mL',
      referenceRange: { low: 0.4, high: 4.5 },
    });
  });
});
