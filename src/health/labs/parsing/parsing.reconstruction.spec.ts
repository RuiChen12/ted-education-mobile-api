import { describe, expect, it } from 'vitest';

import { reconstructRowsFromTokens } from './parsing.reconstruction';
import type { LabDocumentToken } from '../types/types.documents';

function token(input: {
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
      width: input.width ?? 10,
      height: input.height ?? 10,
    },
  };
}

describe('parsing.reconstruction', () => {
  it('returns an empty result for empty or whitespace-only tokens', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: '   ', page: 1, x: 10, y: 10 }),
    ]);

    expect(rows).toEqual([]);
  });

  it('groups tokens by page and nearby row centers, then sorts by x', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: '2.1', page: 2, x: 40, y: 20 }),
      token({ text: 'TSH', page: 2, x: 10, y: 20.2 }),
      token({ text: 'Free', page: 1, x: 10, y: 10 }),
      token({ text: 'T4', page: 1, x: 32, y: 10.1 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ page: 1, text: 'Free T4' });
    expect(rows[0].columns).toEqual(['Free T4']);
    expect(rows[1]).toMatchObject({ page: 2, text: 'TSH 2.1' });
  });

  it('splits columns when token gaps exceed threshold', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'TSH', page: 1, x: 10, y: 10, width: 10 }),
      token({ text: '2.4', page: 1, x: 24, y: 10, width: 10 }),
      token({ text: 'uIU/mL', page: 1, x: 70, y: 10, width: 10 }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].columns).toEqual(['TSH 2.4', 'uIU/mL']);
    expect(rows[0].text).toBe('TSH 2.4 uIU/mL');
  });

  it('keeps tokens in a single column when gaps are below threshold', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Free', page: 1, x: 10, y: 10, width: 20 }),
      token({ text: 'T3', page: 1, x: 31, y: 10, width: 8 }),
      token({ text: '3.2', page: 1, x: 42, y: 10, width: 8 }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].columns).toEqual(['Free T3 3.2']);
  });

  it('orders multiple rows within the same page by row center y', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'rowB', page: 1, x: 12, y: 40, height: 8 }),
      token({ text: 'rowA', page: 1, x: 12, y: 10, height: 14 }),
      token({ text: 'valueB', page: 1, x: 42, y: 40, height: 8 }),
      token({ text: 'valueA', page: 1, x: 42, y: 10, height: 14 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ page: 1, text: 'rowA valueA' });
    expect(rows[1]).toMatchObject({ page: 1, text: 'rowB valueB' });
  });

  it('reconstructs actual OCR hyphen geometry as Ref 0.40 - 4.50', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'TSH', page: 1, x: 183, y: 540, width: 318, height: 120 }),
      token({ text: '2.10', page: 1, x: 567, y: 540, width: 315, height: 120 }),
      token({
        text: 'mIU/L',
        page: 1,
        x: 948,
        y: 537,
        width: 525,
        height: 126,
      }),
      token({ text: 'Ref', page: 1, x: 195, y: 870, width: 252, height: 120 }),
      token({ text: '0.40', page: 1, x: 495, y: 870, width: 312, height: 120 }),
      token({ text: '-', page: 1, x: 867, y: 939, width: 45, height: 15 }),
      token({ text: '4.50', page: 1, x: 966, y: 870, width: 318, height: 120 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[1].text).toBe('Ref 0.40 - 4.50');
    expect(rows[1].columns).toEqual(['Ref 0.40 -', '4.50']);
  });

  it('keeps punctuation unassigned when no reliable overlapping row exists', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Ref', page: 1, x: 100, y: 300, width: 60, height: 48 }),
      token({ text: '0.40', page: 1, x: 180, y: 300, width: 70, height: 48 }),
      token({ text: '4.50', page: 1, x: 280, y: 300, width: 70, height: 48 }),
      token({ text: '-', page: 1, x: 235, y: 520, width: 12, height: 8 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0].text).toBe('Ref 0.40 4.50');
    expect(rows[1].text).toBe('-');
  });

  it('keeps punctuation unassigned when two rows are similarly plausible', () => {
    const rows = reconstructRowsFromTokens([
      token({
        text: 'Alpha',
        page: 1,
        x: 100,
        y: 140,
        width: 100,
        height: 140,
      }),
      token({
        text: 'Value',
        page: 1,
        x: 220,
        y: 140,
        width: 100,
        height: 140,
      }),
      token({ text: 'Beta', page: 1, x: 257, y: 250, width: 40, height: 20 }),
      token({ text: 'Value', page: 1, x: 317, y: 250, width: 40, height: 20 }),
      token({ text: '-', page: 1, x: 210, y: 263, width: 14, height: 6 }),
    ]);

    expect(rows).toHaveLength(3);
    expect(rows.some((row) => row.text === '-')).toBe(true);
  });

  it('preserves closely spaced independent rows', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'TSH', page: 1, x: 10, y: 100, width: 25, height: 16 }),
      token({ text: '2.10', page: 1, x: 42, y: 100, width: 25, height: 16 }),
      token({ text: 'Free', page: 1, x: 10, y: 118, width: 25, height: 16 }),
      token({ text: 'T4', page: 1, x: 42, y: 118, width: 20, height: 16 }),
      token({ text: '1.10', page: 1, x: 70, y: 118, width: 25, height: 16 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0].text).toBe('TSH 2.10');
    expect(rows[1].text).toBe('Free T4 1.10');
  });

  it('handles different font sizes and scaled resolutions with consistent punctuation placement', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Ref', page: 1, x: 390, y: 1740, width: 504, height: 240 }),
      token({
        text: '0.40',
        page: 1,
        x: 990,
        y: 1740,
        width: 624,
        height: 240,
      }),
      token({ text: '-', page: 1, x: 1734, y: 1878, width: 90, height: 30 }),
      token({
        text: '4.50',
        page: 1,
        x: 1932,
        y: 1740,
        width: 636,
        height: 240,
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe('Ref 0.40 - 4.50');
  });

  it('preserves page boundaries when punctuation appears on another page', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Ref', page: 1, x: 10, y: 100, width: 30, height: 40 }),
      token({ text: '0.40', page: 1, x: 50, y: 100, width: 40, height: 40 }),
      token({ text: '4.50', page: 1, x: 100, y: 100, width: 40, height: 40 }),
      token({ text: '-', page: 2, x: 80, y: 115, width: 10, height: 8 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0].page).toBe(1);
    expect(rows[1].page).toBe(2);
    expect(rows[1].text).toBe('-');
  });

  it('preserves multi-column structure when punctuation is placed between numeric bounds', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'TSH', page: 1, x: 10, y: 100, width: 20, height: 10 }),
      token({ text: '2.10', page: 1, x: 36, y: 100, width: 24, height: 10 }),
      token({ text: 'mIU/L', page: 1, x: 160, y: 100, width: 35, height: 10 }),
      token({ text: 'Ref', page: 1, x: 220, y: 100, width: 20, height: 10 }),
      token({ text: '0.40', page: 1, x: 246, y: 100, width: 24, height: 10 }),
      token({ text: '-', page: 1, x: 276, y: 103, width: 8, height: 4 }),
      token({ text: '4.50', page: 1, x: 288, y: 100, width: 24, height: 10 }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].columns).toEqual(['TSH 2.10', 'mIU/L Ref 0.40 - 4.50']);
    expect(rows[0].text).toBe('TSH 2.10 mIU/L Ref 0.40 - 4.50');
  });

  it('does not reassign punctuation that is too tall for the small-token fallback', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Ref', page: 1, x: 100, y: 200, width: 40, height: 20 }),
      token({ text: '0.40', page: 1, x: 150, y: 200, width: 40, height: 20 }),
      token({ text: '4.50', page: 1, x: 210, y: 200, width: 40, height: 20 }),
      token({ text: '-', page: 1, x: 180, y: 260, width: 12, height: 10 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0].text).toBe('Ref 0.40 4.50');
    expect(rows[1].text).toBe('-');
  });

  it('keeps punctuation unassigned when overlap evidence is too weak to reach score threshold', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Ref', page: 1, x: 100, y: 100, width: 40, height: 40 }),
      token({ text: '0.40', page: 1, x: 150, y: 100, width: 40, height: 40 }),
      token({ text: '-', page: 1, x: 180, y: 137, width: 8, height: 6 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0].text).toBe('Ref 0.40');
    expect(rows[1].text).toBe('-');
  });

  it('reuses per-page median height for multiple unmatched punctuation tokens', () => {
    const rows = reconstructRowsFromTokens([
      token({ text: 'Ref', page: 1, x: 100, y: 200, width: 40, height: 20 }),
      token({ text: '0.40', page: 1, x: 150, y: 200, width: 40, height: 20 }),
      token({ text: '-', page: 1, x: 180, y: 260, width: 12, height: 6 }),
      token({ text: ':', page: 1, x: 210, y: 280, width: 8, height: 6 }),
    ]);

    expect(rows).toHaveLength(3);
    expect(rows[0].text).toBe('Ref 0.40');
    expect(rows[1].text).toBe('-');
    expect(rows[2].text).toBe(':');
  });
});
