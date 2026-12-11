import { Logger, BadRequestException } from '@nestjs/common';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';
import type { ExtractedLabDocument } from '../types/types.documents';
import { buildPdfLoadOptions } from './extraction.digital';

const OCR_CACHE_PATH = join(tmpdir(), 'ted-labs-tesseract-cache');
const MAX_OCR_PAGES = 5;
const OCR_SCALE = 3;
const MAX_RENDER_PIXELS = 10_000_000; // per page
const OCR_PAGE_TIMEOUT_MS = 30_000;
/*
 * Extracts PDF text using OCR into structured tokens containing
 * text, page numbers, and bounding boxes for document
 * reconstruction and laboratory report parsing.
 * All tokens are given bounding boxes in PDF coordinate space, which has the origin at the bottom left of the page.
 */

export async function extractPdfDocumentWithOcr(
  buffer: Buffer,
  logger: Logger,
): Promise<ExtractedLabDocument> {
  const pdf = await getDocument(buildPdfLoadOptions(buffer)).promise;

  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;

  try {
    if (pdf.numPages > MAX_OCR_PAGES) {
      throw new BadRequestException(
        `PDF has ${pdf.numPages} pages. OCR limit is ${MAX_OCR_PAGES} pages.`,
      );
    }

    worker = await createWorker('eng', undefined, {
      cachePath: OCR_CACHE_PATH,
    });
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    });

    const pages: string[] = [];
    const tokens: ExtractedLabDocument['tokens'] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);

      const baseViewport = page.getViewport({
        scale: OCR_SCALE,
      });

      const pixelCount = baseViewport.width * baseViewport.height;
      const scale =
        pixelCount > MAX_RENDER_PIXELS
          ? OCR_SCALE * Math.sqrt(MAX_RENDER_PIXELS / pixelCount)
          : OCR_SCALE;

      const viewport = page.getViewport({ scale });

      logger.log(
        `OCR rendering dimensions: ${viewport.width} x ${viewport.height}`,
      );

      const canvas = createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height),
      );

      try {
        const renderTask = page.render({
          canvasContext: canvas.getContext(
            '2d',
          ) as unknown as CanvasRenderingContext2D,
          canvas: canvas as unknown as HTMLCanvasElement,
          viewport,
        });
        await renderTask.promise;

        const image = await canvas.encode('png');
        const preparedImage = await prepareImageForOcr(Buffer.from(image));
        const result = await withTimeout(
          worker.recognize(preparedImage, {}, { text: true, blocks: true }),
          OCR_PAGE_TIMEOUT_MS,
          `OCR timeout on page ${pageNumber}`,
        );

        const blocks = Array.isArray(result.data.blocks)
          ? result.data.blocks
          : [];
        for (const block of blocks) {
          const paragraphs = Array.isArray(block.paragraphs)
            ? block.paragraphs
            : [];
          for (const paragraph of paragraphs) {
            const lines = Array.isArray(paragraph.lines) ? paragraph.lines : [];
            for (const line of lines) {
              const words = Array.isArray(line.words) ? line.words : [];
              for (const word of words) {
                if (
                  typeof word.text !== 'string' ||
                  word.text.trim().length === 0
                ) {
                  continue;
                }

                const x0 = typeof word.bbox?.x0 === 'number' ? word.bbox.x0 : 0;
                const y0 = typeof word.bbox?.y0 === 'number' ? word.bbox.y0 : 0;
                const x1 =
                  typeof word.bbox?.x1 === 'number' ? word.bbox.x1 : x0 + 1;
                const y1 =
                  typeof word.bbox?.y1 === 'number' ? word.bbox.y1 : y0 + 1;

                tokens.push({
                  text: word.text.trim(),
                  page: pageNumber,
                  bbox: {
                    x: x0,
                    y: y0,
                    width: Math.max(1, x1 - x0),
                    height: Math.max(1, y1 - y0),
                  },
                  confidence:
                    typeof word.confidence === 'number'
                      ? word.confidence
                      : undefined,
                });
              }
            }
          }
        }

        pages.push(result.data.text ?? '');
      } finally {
        // Explicit cleanup avoids native memory growth on multi-page OCR PDFs.
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    return {
      text: pages.join('\n\n').trim(),
      tokens,
    };
  } finally {
    await worker?.terminate();
    pdf.cleanup();
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function prepareImageForOcr(image: Buffer): Promise<Buffer> {
  return sharp(image).grayscale().png().toBuffer();
}
