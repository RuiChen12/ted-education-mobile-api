import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  createCanvas,
  ImageData,
  DOMMatrix,
  Path2D,
  type Canvas,
} from '@napi-rs/canvas';
import type { ExtractedLabDocument } from '../types/types.documents';
Object.assign(globalThis, {
  ImageData,
  DOMMatrix,
  Path2D,
});
/*
 * Extracts embedded PDF text into structured tokens containing
 * text, page numbers, and bounding boxes for document
 * reconstruction and laboratory report parsing.
 * All tokens are given bounding boxes in PDF coordinate space, which has the origin at the bottom left of the page.
 */
class PdfCanvasFactory {
  create(width: number, height: number) {
    const canvas = createCanvas(Math.ceil(width), Math.ceil(height));
    return { canvas, context: canvas.getContext('2d') };
  }

  getNoAlphaContext(canvas: Canvas): CanvasRenderingContext2D {
    return canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  }

  reset(target: { canvas: Canvas }, width: number, height: number) {
    target.canvas.width = Math.ceil(width);
    target.canvas.height = Math.ceil(height);
  }

  destroy(target: { canvas: Canvas }) {
    target.canvas.width = 0;
    target.canvas.height = 0;
  }
}
// Builds PDF.js load options for a given PDF buffer, enabling system fonts and disabling font face loading for better text extraction.
export function buildPdfLoadOptions(buffer: Buffer) {
  return {
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    CanvasFactory: PdfCanvasFactory,
  };
}
// Extracts PDF text into structured tokens containing text, page numbers, and bounding boxes for document reconstruction and laboratory report parsing.
export async function extractPdfDocumentDigital(
  buffer: Buffer,
): Promise<ExtractedLabDocument> {
  const pdf = await getDocument(buildPdfLoadOptions(buffer)).promise;

  try {
    const pages: string[] = [];
    const tokens: ExtractedLabDocument['tokens'] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const fragments = content.items
        .map((item) => {
          if (!('str' in item) || typeof item.str !== 'string') {
            return null;
          }

          const transform =
            'transform' in item && Array.isArray(item.transform)
              ? item.transform
              : null;

          const x =
            transform && typeof transform[4] === 'number' ? transform[4] : 0;
          const y =
            transform && typeof transform[5] === 'number' ? transform[5] : 0;
          const width =
            'width' in item && typeof item.width === 'number'
              ? Math.max(item.width, 1)
              : Math.max(item.str.length * 5, 1);
          const height =
            'height' in item && typeof item.height === 'number'
              ? Math.max(item.height, 1)
              : 12;

          const normalizedY = Math.max(0, y - height);

          return {
            text: item.str.trim(),
            x,
            y: normalizedY,
            width,
            height,
          };
        })
        .filter(
          (
            fragment,
          ): fragment is {
            text: string;
            x: number;
            y: number;
            width: number;
            height: number;
          } => Boolean(fragment && fragment.text.length > 0),
        )
        .sort((left, right) => {
          if (Math.abs(left.y - right.y) > 1.5) {
            return left.y - right.y;
          }

          return left.x - right.x;
        });

      const lines: string[] = [];
      let currentY: number | null = null;

      for (const fragment of fragments) {
        tokens.push({
          text: fragment.text,
          page: pageNumber,
          bbox: {
            x: fragment.x,
            y: fragment.y,
            width: fragment.width,
            height: fragment.height,
          },
        });

        if (currentY === null || Math.abs(fragment.y - currentY) > 1.5) {
          lines.push(fragment.text);
          currentY = fragment.y;
          continue;
        }

        const currentLine = lines[lines.length - 1];
        lines[lines.length - 1] = `${currentLine} ${fragment.text}`;
      }

      const text = lines.join('\n');
      pages.push(text);
      page.cleanup();
    }

    return {
      text: pages.join('\n\n').trim(),
      tokens,
    };
  } finally {
    pdf.cleanup();
  }
}
