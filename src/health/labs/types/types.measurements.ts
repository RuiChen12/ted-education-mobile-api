// Measurement types for laboratory reports.
export type LabMeasurementId =
  'tsh' | 'freeT4' | 'freeT3' | 'trab' | 'tsi' | 'tpo' | 'selenium';

export type ParsedReferenceRange = {
  low?: number;
  high?: number;
};

export type ParsedMeasurement = {
  value?: number;
  unit?: string;
  referenceRange?: ParsedReferenceRange;
};

export type ParsedLabReport = {
  collectedAt: string | null;
  measurements: Record<LabMeasurementId, ParsedMeasurement | null>;
};
