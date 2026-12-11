import type {
  LabMeasurementId,
  ParsedMeasurement,
  ParsedReferenceRange,
} from '../types/types.measurements';

export type LabUploadReferenceRangeDto = ParsedReferenceRange;

export type LabUploadMeasurementDto = ParsedMeasurement;

export class LabUploadResponseDto {
  message: string;
  filename: string;
  size: number;
  collectedAt: string | null;
  measurements: Record<LabMeasurementId, LabUploadMeasurementDto | null>;
}
