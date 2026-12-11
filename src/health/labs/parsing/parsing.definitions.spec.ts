import { describe, expect, it } from 'vitest';

import {
  LAB_MEASUREMENT_DEFINITIONS,
  createEmptyParsedMeasurements,
} from './parsing.definitions';

describe('parsing.definitions', () => {
  it('defines all seven supported measurement IDs', () => {
    expect(LAB_MEASUREMENT_DEFINITIONS.map((entry) => entry.id)).toEqual([
      'tsh',
      'freeT4',
      'freeT3',
      'trab',
      'tsi',
      'tpo',
      'selenium',
    ]);
  });

  it('matches representative aliases and units for each measurement', () => {
    const checks: Array<{
      id: string;
      aliasSample: string;
      unitSample: string;
    }> = [
      { id: 'tsh', aliasSample: 'Thyrotropin', unitSample: 'uIU/mL' },
      { id: 'freeT4', aliasSample: 'FT4', unitSample: 'ng/dL' },
      { id: 'freeT3', aliasSample: 'T3 Free', unitSample: 'pg/mL' },
      { id: 'trab', aliasSample: 'TSHR antibodies', unitSample: 'IU/L' },
      {
        id: 'tsi',
        aliasSample: 'Thyroid stimulating immunoglobulin',
        unitSample: '%',
      },
      { id: 'tpo', aliasSample: 'Anti-TPO', unitSample: 'IU/mL' },
      { id: 'selenium', aliasSample: 'Selenium', unitSample: 'ug/L' },
    ];

    for (const check of checks) {
      const definition = LAB_MEASUREMENT_DEFINITIONS.find(
        (entry) => entry.id === check.id,
      );

      expect(definition).toBeDefined();
      expect(
        definition?.aliases.some((pattern) => pattern.test(check.aliasSample)),
      ).toBe(true);
      expect(definition?.unitPattern.test(check.unitSample)).toBe(true);
    }
  });

  it('returns a fresh empty parsed measurement map', () => {
    const first = createEmptyParsedMeasurements();
    const second = createEmptyParsedMeasurements();

    expect(first).toEqual({
      tsh: null,
      freeT4: null,
      freeT3: null,
      trab: null,
      tsi: null,
      tpo: null,
      selenium: null,
    });

    first.tsh = { value: 1.2 };

    expect(second.tsh).toBeNull();
  });
});
