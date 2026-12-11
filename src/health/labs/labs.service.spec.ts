import {
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidPDFException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { LABS_MAX_PDF_BYTES, LABS_UPLOAD_MIME_TYPE } from './labs.constants';

const {
  extractPdfDocumentDigitalMock,
  extractPdfDocumentWithOcrMock,
  parseLabReportDocumentMock,
} = vi.hoisted(() => ({
  extractPdfDocumentDigitalMock: vi.fn(),
  extractPdfDocumentWithOcrMock: vi.fn(),
  parseLabReportDocumentMock: vi.fn(),
}));

vi.mock('./extraction/extraction.digital', () => ({
  extractPdfDocumentDigital: extractPdfDocumentDigitalMock,
}));

vi.mock('./extraction/extraction.ocr', () => ({
  extractPdfDocumentWithOcr: extractPdfDocumentWithOcrMock,
}));

vi.mock('./parsing/parsing.lab', () => ({
  parseLabReportDocument: parseLabReportDocumentMock,
}));

import { LabsService } from './labs.service';

function makeFile(
  overrides: Partial<Express.Multer.File> = {},
): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'labs.pdf',
    encoding: '7bit',
    mimetype: LABS_UPLOAD_MIME_TYPE,
    size: 1024,
    destination: '',
    filename: 'labs.pdf',
    path: '/tmp/labs.pdf',
    stream: undefined as never,
    buffer: Buffer.from('fake-pdf-bytes'),
    ...overrides,
  } as Express.Multer.File;
}

describe('LabsService (unit)', () => {
  let service: LabsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new LabsService();
  });

  it('processes a PDF successfully with sufficient digital text and skips OCR', async () => {
    const file = makeFile({ size: 4096, originalname: 'thyroid-panel.pdf' });
    const digital = {
      text: 'TSH 2.1 uIU/mL\nFT4 1.2 ng/dL\nCollected 2026-03-10',
      tokens: [
        { text: 'TSH', page: 1, bbox: { x: 1, y: 1, width: 1, height: 1 } },
      ],
    };
    const parsed = {
      collectedAt: '2026-03-10T00:00:00.000Z',
      measurements: [{ name: 'TSH', value: 2.1 }],
    };

    extractPdfDocumentDigitalMock.mockResolvedValue(digital);
    parseLabReportDocumentMock.mockReturnValue(parsed);

    const logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    const result = await service.uploadLabPdf(file);

    expect(extractPdfDocumentDigitalMock).toHaveBeenCalledWith(file.buffer);
    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).toHaveBeenCalledWith({
      tokens: digital.tokens,
      fallbackText: digital.text,
    });
    expect(result).toEqual({
      message: 'Lab PDF processed successfully',
      filename: 'thyroid-panel.pdf',
      size: 4096,
      collectedAt: '2026-03-10T00:00:00.000Z',
      measurements: [{ name: 'TSH', value: 2.1 }],
    });

    expect(logSpy).toHaveBeenNthCalledWith(1, 'Lab PDF received (4096 bytes)');
    expect(logSpy).toHaveBeenNthCalledWith(2, 'Lab PDF processed successfully');
  });

  it('uses digital extraction when embedded text length equals sufficiency threshold', async () => {
    const file = makeFile();
    const thresholdText = 'x'.repeat(30);

    extractPdfDocumentDigitalMock.mockResolvedValue({
      text: thresholdText,
      tokens: [],
    });
    parseLabReportDocumentMock.mockReturnValue({
      collectedAt: null,
      measurements: [],
    });

    await service.uploadLabPdf(file);

    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).toHaveBeenCalledWith({
      tokens: [],
      fallbackText: thresholdText,
    });
  });

  it('falls back to OCR when digital extraction text is insufficient', async () => {
    const file = makeFile();
    const digital = { text: 'too short', tokens: [] };
    const ocr = {
      text: 'OCR recovered meaningful thyroid panel text',
      tokens: [
        { text: 'Free T4', page: 1, bbox: { x: 1, y: 2, width: 3, height: 4 } },
      ],
    };

    extractPdfDocumentDigitalMock.mockResolvedValue(digital);
    extractPdfDocumentWithOcrMock.mockResolvedValue(ocr);
    parseLabReportDocumentMock.mockReturnValue({
      collectedAt: null,
      measurements: [{ name: 'Free T4', value: 1.2 }],
    });

    await service.uploadLabPdf(file);

    expect(extractPdfDocumentDigitalMock).toHaveBeenCalledWith(file.buffer);
    expect(extractPdfDocumentWithOcrMock).toHaveBeenCalledTimes(1);
    expect(extractPdfDocumentWithOcrMock.mock.calls[0][0]).toBe(file.buffer);
    expect(extractPdfDocumentWithOcrMock.mock.calls[0][1]).toBeInstanceOf(
      Logger,
    );
    expect(parseLabReportDocumentMock).toHaveBeenCalledWith({
      tokens: ocr.tokens,
      fallbackText: ocr.text,
    });
  });

  it('falls back to OCR when digital text is whitespace-only after trimming', async () => {
    const file = makeFile();
    const ocr = {
      text: 'Recovered text via OCR',
      tokens: [],
    };

    extractPdfDocumentDigitalMock.mockResolvedValue({
      text: '                                  ',
      tokens: [],
    });
    extractPdfDocumentWithOcrMock.mockResolvedValue(ocr);
    parseLabReportDocumentMock.mockReturnValue({
      collectedAt: null,
      measurements: [],
    });

    await service.uploadLabPdf(file);

    expect(extractPdfDocumentWithOcrMock).toHaveBeenCalledTimes(1);
    expect(parseLabReportDocumentMock).toHaveBeenCalledWith({
      tokens: ocr.tokens,
      fallbackText: ocr.text,
    });
  });

  it('returns a successful response for empty parsed results', async () => {
    const file = makeFile();

    extractPdfDocumentDigitalMock.mockResolvedValue({
      text: 'TSH panel source text with enough characters for digital path',
      tokens: [],
    });
    parseLabReportDocumentMock.mockReturnValue({
      collectedAt: null,
      measurements: [],
    });

    const result = await service.uploadLabPdf(file);

    expect(result).toEqual({
      message: 'Lab PDF processed successfully',
      filename: 'labs.pdf',
      size: 1024,
      collectedAt: null,
      measurements: [],
    });
  });

  it('returns a successful response for partial parsed results', async () => {
    const file = makeFile();

    extractPdfDocumentDigitalMock.mockResolvedValue({
      text: 'Sufficient digital text describing collection date only',
      tokens: [],
    });
    parseLabReportDocumentMock.mockReturnValue({
      collectedAt: '2026-04-15T00:00:00.000Z',
      measurements: [],
    });

    const result = await service.uploadLabPdf(file);

    expect(result.collectedAt).toBe('2026-04-15T00:00:00.000Z');
    expect(result.measurements).toEqual([]);
  });

  it('rejects when file is missing and does not trigger extraction or parsing', async () => {
    await expect(
      service.uploadLabPdf(undefined as unknown as Express.Multer.File),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.uploadLabPdf(undefined as unknown as Express.Multer.File),
    ).rejects.toThrow('No file buffer received');

    expect(extractPdfDocumentDigitalMock).not.toHaveBeenCalled();
    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('rejects when file buffer is missing and does not trigger extraction or parsing', async () => {
    const file = makeFile({ buffer: undefined as unknown as Buffer });

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      BadRequestException,
    );

    expect(extractPdfDocumentDigitalMock).not.toHaveBeenCalled();
    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('rejects unsupported file types and does not trigger extraction or parsing', async () => {
    const file = makeFile({ mimetype: 'image/png' });

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      'Only PDF files are allowed',
    );

    expect(extractPdfDocumentDigitalMock).not.toHaveBeenCalled();
    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('rejects oversized files and does not trigger extraction or parsing', async () => {
    const file = makeFile({ size: LABS_MAX_PDF_BYTES + 1 });

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      'PDF too large. Max allowed: 10MB',
    );

    expect(extractPdfDocumentDigitalMock).not.toHaveBeenCalled();
    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('maps digital extraction failures to InternalServerErrorException and logs safe error details', async () => {
    const file = makeFile();
    const extractionError = new Error('digital extraction crashed');

    extractPdfDocumentDigitalMock.mockRejectedValue(extractionError);

    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      InternalServerErrorException,
    );
    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      'Failed to process PDF',
    );

    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][0]).toBe('PDF extraction failed');
    expect(errorSpy.mock.calls[0]).toEqual(['PDF extraction failed']);
    expect(String(errorSpy.mock.calls[0][0])).not.toContain('fake-pdf-bytes');
    expect(extractPdfDocumentWithOcrMock).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('classifies malformed PDF.js extraction failures as BadRequestException', async () => {
    const file = makeFile();
    extractPdfDocumentDigitalMock.mockRejectedValue(
      new InvalidPDFException('Invalid PDF structure.'),
    );

    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      'Invalid PDF file',
    );

    expect(errorSpy).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('preserves HttpException propagation from extraction path', async () => {
    const file = makeFile();
    extractPdfDocumentDigitalMock.mockRejectedValue(
      new BadRequestException('OCR page limit exceeded'),
    );

    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const rejection = expect(service.uploadLabPdf(file)).rejects;
    await rejection.toBeInstanceOf(HttpException);
    await rejection.toThrow(BadRequestException);
    await rejection.toThrow('OCR page limit exceeded');

    expect(errorSpy).not.toHaveBeenCalled();
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('maps OCR extraction failures to InternalServerErrorException and logs safe error details', async () => {
    const file = makeFile();
    const ocrError = new Error('ocr failed');

    extractPdfDocumentDigitalMock.mockResolvedValue({
      text: 'short',
      tokens: [],
    });
    extractPdfDocumentWithOcrMock.mockRejectedValue(ocrError);

    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      InternalServerErrorException,
    );
    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      'Failed to process PDF',
    );

    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][0]).toBe('PDF extraction failed');
    expect(errorSpy.mock.calls[0]).toEqual(['PDF extraction failed']);
    expect(parseLabReportDocumentMock).not.toHaveBeenCalled();
  });

  it('maps parser failures to InternalServerErrorException and logs safe error details', async () => {
    const file = makeFile();
    const parserError = new Error('parser failed');

    extractPdfDocumentDigitalMock.mockResolvedValue({
      text: 'Sufficient digital text for parser invocation branch',
      tokens: [],
    });
    parseLabReportDocumentMock.mockImplementation(() => {
      throw parserError;
    });

    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      InternalServerErrorException,
    );
    await expect(service.uploadLabPdf(file)).rejects.toThrow(
      'Failed to process PDF',
    );

    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][0]).toBe('PDF extraction failed');
    expect(errorSpy.mock.calls[0]).toEqual(['PDF extraction failed']);
  });
});
