import {
  BadRequestException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InvalidPDFException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { LabUploadResponseDto } from './dto/lab-upload-response.dto';
import { parseLabReportDocument } from './parsing/parsing.lab';
import type { ExtractedLabDocument } from './types/types.documents';
import { LABS_MAX_PDF_BYTES, LABS_UPLOAD_MIME_TYPE } from './labs.constants';
import { extractPdfDocumentDigital } from './extraction/extraction.digital';
import { extractPdfDocumentWithOcr } from './extraction/extraction.ocr';
import type {} from 'multer';

@Injectable()
export class LabsService {
  private readonly logger = new Logger(LabsService.name);

  // Keep OCR as fallback to control cost/latency when a PDF already has
  // enough extractable digital text.
  private readonly MIN_DIGITAL_TEXT_LENGTH = 30;

  async uploadLabPdf(file: Express.Multer.File): Promise<LabUploadResponseDto> {
    this.validateUploadedFile(file);

    this.logger.log(`Lab PDF received (${file.size} bytes)`);

    try {
      const extracted = await this.extractPdfDocument(file.buffer);
      const parsed = parseLabReportDocument({
        tokens: extracted.tokens,
        fallbackText: extracted.text,
      });

      this.logger.log('Lab PDF processed successfully');

      return {
        message: 'Lab PDF processed successfully',
        filename: file.originalname,
        size: file.size,
        collectedAt: parsed.collectedAt,
        measurements: parsed.measurements,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      if (this.isMalformedPdfError(error)) {
        throw new BadRequestException('Invalid PDF file');
      }

      // Parser errors may contain document text or identifiers. Never log them.
      this.logger.error('PDF extraction failed');
      throw new InternalServerErrorException('Failed to process PDF');
    }
  }

  private isMalformedPdfError(error: unknown): boolean {
    return error instanceof InvalidPDFException;
  }

  private async extractPdfDocument(
    buffer: Buffer,
  ): Promise<ExtractedLabDocument> {
    const digital = await extractPdfDocumentDigital(buffer);
    if (digital.text.trim().length >= this.MIN_DIGITAL_TEXT_LENGTH) {
      return digital;
    }

    return extractPdfDocumentWithOcr(buffer, this.logger);
  }

  private validateUploadedFile(file: Express.Multer.File): void {
    if (!file?.buffer) {
      throw new BadRequestException('No file buffer received');
    }

    if (file.mimetype !== LABS_UPLOAD_MIME_TYPE) {
      throw new BadRequestException('Only PDF files are allowed');
    }

    if (file.size > LABS_MAX_PDF_BYTES) {
      throw new BadRequestException(
        `PDF too large. Max allowed: ${LABS_MAX_PDF_BYTES / (1024 * 1024)}MB`,
      );
    }
  }
}
