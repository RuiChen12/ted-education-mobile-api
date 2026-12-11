/*
Types for lab scanning and parsing pipeline
*Bounding Boxes are in PDF coordinate space
*Tokens contain text, page numbers, and bounding boxes for document reconstruction and laboratory report parsing.
*structuredLabDocument contains all tokens and optional fallback text for parsing.
*Row for contructing table rows containing lab values and measurements.
*ExtractedLabDocument contains all tokens and the extracted text from the PDF.
 */

export type LabDocumentBoundingBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type LabDocumentToken = {
  text: string;
  page: number;
  bbox: LabDocumentBoundingBox;
  confidence?: number;
};

export type StructuredLabDocument = {
  tokens: LabDocumentToken[];
  fallbackText?: string;
};

export type ReconstructedLabRow = {
  page: number;
  y: number;
  columns: string[];
  text: string;
};

export type ExtractedLabDocument = {
  text: string;
  tokens: LabDocumentToken[];
};
