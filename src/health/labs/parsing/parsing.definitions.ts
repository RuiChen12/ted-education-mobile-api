/*
Defines the lab measurement definitions
by their IDs, aliases, and unit patterns
*aliases are regex patterns to match possible lab measurement names in lab reports
*unitPattern is a regex pattern to match the expected unit for the lab measurement
*/
import type {
  LabMeasurementId,
  ParsedMeasurement,
} from '../types/types.measurements';

export type MeasurementDefinition = {
  id: LabMeasurementId;
  aliases: RegExp[];
  unitPattern: RegExp;
};
//
export const LAB_MEASUREMENT_DEFINITIONS: MeasurementDefinition[] = [
  {
    id: 'tsh',
    aliases: [
      /\btsh\b/i,
      /thyroid\s+stimulating\s+hormone/i,
      /\bthyrotropin\b/i,
    ],
    unitPattern: /(?:[µμu]\s*i\s*u\s*\/\s*m\s*l|m\s*i\s*u\s*\/\s*l)/i,
  },
  {
    id: 'freeT4',
    aliases: [
      /\bfree\s*t4\b/i,
      /\bft4\b/i,
      /free\s+thyroxine/i,
      /\bt4\s*free\b/i,
    ],
    unitPattern: /(?:ng\/?d?l|pmol\/?l)/i,
  },
  {
    id: 'freeT3',
    aliases: [
      /\bfree\s*t3\b/i,
      /\bft3\b/i,
      /free\s+triiodothyronine/i,
      /\bt3\s*free\b/i,
    ],
    unitPattern: /(?:pg\/?m?l|pmol\/?l)/i,
  },
  {
    id: 'trab',
    aliases: [
      /\btrab\b/i,
      /tsh\s*receptor\s*(?:antibod(?:y|ies)|ab)/i,
      /\btshr\s*(?:ab|antibod(?:y|ies))\b/i,
      /\btsh-r\s*(?:ab|antibod(?:y|ies))\b/i,
    ],
    unitPattern: /(?:iu\/?l|u\/?l)/i,
  },
  {
    id: 'tsi',
    aliases: [/\btsi\b/i, /thyroid\s+stimulating\s+immunoglobulin/i],
    unitPattern: /(?:%|index|iu\/?l)/i,
  },
  {
    id: 'tpo',
    aliases: [
      /\btpo\b/i,
      /\btpo\s*ab\b/i,
      /\banti-?tpo\b/i,
      /thyroid\s+peroxidase(?:\s*antibod(?:y|ies))?/i,
    ],
    unitPattern: /(?:iu\/?m?l|ku\/?l)/i,
  },
  {
    id: 'selenium',
    aliases: [/\bselenium\b/i, /\bse\s*\(selenium\)\b/i],
    unitPattern:
      /(?:mcg\/?l|ug\/?l|μg\/?l|µg\/?l|ng\/?m?l|umol\/?l|μmol\/?l|µmol\/?l)/i,
  },
];
// Returns a new object with all lab measurement IDs initialized to null.
export function createEmptyParsedMeasurements(): Record<
  LabMeasurementId,
  ParsedMeasurement | null
> {
  return {
    tsh: null,
    freeT4: null,
    freeT3: null,
    trab: null,
    tsi: null,
    tpo: null,
    selenium: null,
  };
}
