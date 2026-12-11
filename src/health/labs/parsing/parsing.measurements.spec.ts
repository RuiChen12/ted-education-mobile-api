import { describe, expect, it } from 'vitest';

import { parseMeasurementUnit } from './parsing.measurements';

describe('parsing.measurements', () => {
  it('returns undefined when no matching unit exists', () => {
    expect(parseMeasurementUnit('TSH 2.3', /(?:iu\/l)/i)).toBeUndefined();
  });

  it('normalizes units containing micro symbols and spacing', () => {
    const unit = parseMeasurementUnit(
      'TSH 2.3 μ i u / m l',
      /(?:[µμu]\s*i\s*u\s*\/\s*m\s*l|m\s*i\s*u\s*\/\s*l)/i,
    );

    expect(unit).toBe('uIU/mL');
  });

  it('treats equivalent TSH units as a single unit family', () => {
    const unit = parseMeasurementUnit(
      'TSH 2.3 uIU/mL mIU/L',
      /(?:[µμu]\s*i\s*u\s*\/\s*m\s*l|m\s*i\s*u\s*\/\s*l)/i,
    );

    expect(unit).toBe('uIU/mL');
  });

  it('returns undefined when conflicting non-equivalent units are present', () => {
    const unit = parseMeasurementUnit(
      'Free T4 1.1 ng/dL pmol/L',
      /(?:ng\/?d?l|pmol\/?l)/i,
    );

    expect(unit).toBeUndefined();
  });

  it('prefers units after the parsed value and before reference ranges', () => {
    const unit = parseMeasurementUnit(
      'Free T4 unit ng/dL result 1.1 pmol/L reference range 9 - 19',
      /(?:ng\/?d?l|pmol\/?l)/i,
      {
        valueIndex: 'Free T4 unit ng/dL result '.length,
        rangeCandidates: [
          { index: 42, end: 49, kind: 'two-sided', low: 9, high: 19 },
        ],
      },
    );

    expect(unit).toBe('pmol/L');
  });

  it('falls back to pre-range units when none appear after the value index', () => {
    const unit = parseMeasurementUnit(
      'Free T4 pmol/L result 1.1 reference range 9 - 19',
      /(?:ng\/?d?l|pmol\/?l)/i,
      {
        valueIndex: 24,
        rangeCandidates: [
          { index: 36, end: 43, kind: 'two-sided', low: 9, high: 19 },
        ],
      },
    );

    expect(unit).toBe('pmol/L');
  });

  it('supports already-global unit patterns without re-appending flags', () => {
    const unit = parseMeasurementUnit(
      'Free T4 1.1 ng/dL',
      /(?:ng\/?d?l|pmol\/?l)/gi,
    );

    expect(unit).toBe('ng/dL');
  });

  it('resolves units when valueIndex is provided without range candidates', () => {
    const unit = parseMeasurementUnit(
      'Free T4 ng/dL result 1.1 pmol/L',
      /(?:ng\/?d?l|pmol\/?l)/i,
      {
        valueIndex: 'Free T4 ng/dL result '.length,
      },
    );

    expect(unit).toBe('pmol/L');
  });
});
