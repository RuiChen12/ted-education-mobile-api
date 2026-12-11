import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getDocumentMock, createCanvasMock, createWorkerMock, sharpMock } =
  vi.hoisted(() => ({
    getDocumentMock: vi.fn(),
    createCanvasMock: vi.fn(),
    createWorkerMock: vi.fn(),
    sharpMock: vi.fn(),
  }));

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument: getDocumentMock,
}));

vi.mock('@napi-rs/canvas', () => ({
  createCanvas: createCanvasMock,
  ImageData: class MockImageData {},
  DOMMatrix: class MockDOMMatrix {},
  Path2D: class MockPath2D {},
}));

vi.mock('tesseract.js', () => ({
  createWorker: createWorkerMock,
  PSM: {
    SINGLE_BLOCK: 'SINGLE_BLOCK',
  },
}));

vi.mock('sharp', () => ({
  default: sharpMock,
}));

import { extractPdfDocumentWithOcr } from './extraction.ocr';

type MockCanvas = {
  width: number;
  height: number;
  getContext: ReturnType<typeof vi.fn>;
  encode: ReturnType<typeof vi.fn>;
};

type MockPage = {
  getViewport: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
};

type MockPdf = {
  numPages: number;
  getPage: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
};

type MockWorker = {
  setParameters: ReturnType<typeof vi.fn>;
  recognize: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
};

function makeLogger(): Logger {
  return {
    log: vi.fn(),
  } as unknown as Logger;
}

function makeCanvas(
  encoded: Uint8Array = Uint8Array.from([1, 2, 3]),
): MockCanvas {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn().mockReturnValue({ context: '2d' }),
    encode: vi.fn().mockResolvedValue(encoded),
  };
}

function makePage(baseWidth: number, baseHeight: number): MockPage {
  return {
    getViewport: vi.fn().mockImplementation(({ scale }: { scale: number }) => ({
      width: (baseWidth * scale) / 3,
      height: (baseHeight * scale) / 3,
    })),
    render: vi.fn().mockReturnValue({
      promise: Promise.resolve(),
    }),
    cleanup: vi.fn(),
  };
}

function mockPdfDocument(pdf: MockPdf): void {
  getDocumentMock.mockReturnValue({
    promise: Promise.resolve(pdf),
  });
}

function mockSharp(preparedImage: Buffer = Buffer.from('prepared')): void {
  sharpMock.mockImplementation(() => ({
    grayscale: vi.fn().mockReturnThis(),
    png: vi.fn().mockReturnThis(),
    toBuffer: vi.fn().mockResolvedValue(preparedImage),
  }));
}

describe('extraction.ocr', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('extracts OCR text and tokens with scaling, bbox fallbacks, and confidence handling', async () => {
    const pageOne = makePage(3000, 3000);
    const pageTwo = makePage(4000, 4000);
    const canvasOne = makeCanvas();
    const canvasTwo = makeCanvas();
    const logger = makeLogger();

    createCanvasMock
      .mockReturnValueOnce(canvasOne)
      .mockReturnValueOnce(canvasTwo);

    const pdf: MockPdf = {
      numPages: 2,
      getPage: vi
        .fn()
        .mockResolvedValueOnce(pageOne)
        .mockResolvedValueOnce(pageTwo),
      cleanup: vi.fn(),
    };
    mockPdfDocument(pdf);

    const worker: MockWorker = {
      setParameters: vi.fn().mockResolvedValue(undefined),
      recognize: vi
        .fn()
        .mockResolvedValueOnce({
          data: {
            text: ' Page 1 text ',
            blocks: [
              {
                paragraphs: {
                  invalid: true,
                },
              },
              {
                paragraphs: [
                  {
                    lines: {
                      invalid: true,
                    },
                  },
                ],
              },
              {
                paragraphs: [
                  {
                    lines: [
                      {
                        words: {
                          invalid: true,
                        },
                      },
                    ],
                  },
                ],
              },
              {
                paragraphs: [
                  {
                    lines: [
                      {
                        words: [
                          { text: '   ' },
                          { text: 123 },
                          {
                            text: 'TSH',
                            bbox: { x0: 10, y0: 20, x1: 50, y1: 40 },
                            confidence: 99,
                          },
                          {
                            text: 'T4',
                            bbox: { x0: 7, y0: 11, x1: 4, y1: 9 },
                            confidence: 'low',
                          },
                          {
                            text: 'ALT',
                            bbox: { y0: 8 },
                          },
                          {
                            text: 'AST',
                            bbox: { x0: 3, x1: 9 },
                            confidence: 70,
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          data: {
            text: undefined,
            blocks: undefined,
          },
        }),
      terminate: vi.fn().mockResolvedValue(undefined),
    };

    createWorkerMock.mockResolvedValue(worker);
    mockSharp(Buffer.from('prepared-image'));

    const result = await extractPdfDocumentWithOcr(Buffer.from('pdf'), logger);

    expect(createWorkerMock).toHaveBeenCalledWith('eng', undefined, {
      cachePath: expect.stringContaining('ted-labs-tesseract-cache'),
    });
    expect(worker.setParameters).toHaveBeenCalledWith({
      tessedit_pageseg_mode: 'SINGLE_BLOCK',
    });

    expect(pageOne.getViewport).toHaveBeenNthCalledWith(1, { scale: 3 });
    expect(pageOne.getViewport).toHaveBeenNthCalledWith(2, { scale: 3 });

    const expectedScaled = 3 * Math.sqrt(10_000_000 / (4000 * 4000));
    expect(pageTwo.getViewport).toHaveBeenNthCalledWith(1, { scale: 3 });
    expect(pageTwo.getViewport).toHaveBeenNthCalledWith(2, {
      scale: expectedScaled,
    });

    expect(createCanvasMock).toHaveBeenNthCalledWith(1, 3000, 3000);
    expect(createCanvasMock).toHaveBeenNthCalledWith(2, 3163, 3163);

    expect(result).toEqual({
      text: 'Page 1 text',
      tokens: [
        {
          text: 'TSH',
          page: 1,
          bbox: { x: 10, y: 20, width: 40, height: 20 },
          confidence: 99,
        },
        {
          text: 'T4',
          page: 1,
          bbox: { x: 7, y: 11, width: 1, height: 1 },
          confidence: undefined,
        },
        {
          text: 'ALT',
          page: 1,
          bbox: { x: 0, y: 8, width: 1, height: 1 },
          confidence: undefined,
        },
        {
          text: 'AST',
          page: 1,
          bbox: { x: 3, y: 0, width: 6, height: 1 },
          confidence: 70,
        },
      ],
    });

    expect(worker.recognize).toHaveBeenNthCalledWith(
      1,
      Buffer.from('prepared-image'),
      {},
      { text: true, blocks: true },
    );
    expect(worker.recognize).toHaveBeenCalledTimes(2);

    expect((logger.log as ReturnType<typeof vi.fn>).mock.calls).toEqual([
      ['OCR rendering dimensions: 3000 x 3000'],
      ['OCR rendering dimensions: 3162.2776601683795 x 3162.2776601683795'],
    ]);

    expect(canvasOne.width).toBe(0);
    expect(canvasOne.height).toBe(0);
    expect(canvasTwo.width).toBe(0);
    expect(canvasTwo.height).toBe(0);
    expect(pageOne.cleanup).toHaveBeenCalledTimes(1);
    expect(pageTwo.cleanup).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('throws on OCR page count limit before creating a worker', async () => {
    const pdf: MockPdf = {
      numPages: 6,
      getPage: vi.fn(),
      cleanup: vi.fn(),
    };
    mockPdfDocument(pdf);
    const logger = makeLogger();

    const rejection = expect(
      extractPdfDocumentWithOcr(Buffer.from('too-many-pages'), logger),
    ).rejects;

    await rejection.toThrow(BadRequestException);
    await rejection.toThrow('PDF has 6 pages. OCR limit is 5 pages.');

    expect(createWorkerMock).not.toHaveBeenCalled();
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('times out OCR recognition and still cleans up page, worker, and PDF resources', async () => {
    vi.useFakeTimers();

    const page = makePage(3000, 3000);
    const canvas = makeCanvas();
    const logger = makeLogger();

    createCanvasMock.mockReturnValue(canvas);

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };
    mockPdfDocument(pdf);

    const worker: MockWorker = {
      setParameters: vi.fn().mockResolvedValue(undefined),
      recognize: vi.fn().mockImplementation(
        () =>
          new Promise(() => {
            return undefined;
          }),
      ),
      terminate: vi.fn().mockResolvedValue(undefined),
    };
    createWorkerMock.mockResolvedValue(worker);
    mockSharp();

    const promise = extractPdfDocumentWithOcr(Buffer.from('pdf'), logger);
    const rejection = expect(promise).rejects.toThrow('OCR timeout on page 1');

    await vi.advanceTimersByTimeAsync(30_000);

    await rejection;

    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('propagates render failures and still cleans up resources', async () => {
    const renderError = new Error('render-failed');
    const page = makePage(3000, 3000);
    page.render.mockReturnValue({
      promise: Promise.reject(renderError),
    });
    const canvas = makeCanvas();

    createCanvasMock.mockReturnValue(canvas);

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };
    mockPdfDocument(pdf);

    const worker: MockWorker = {
      setParameters: vi.fn().mockResolvedValue(undefined),
      recognize: vi.fn(),
      terminate: vi.fn().mockResolvedValue(undefined),
    };

    createWorkerMock.mockResolvedValue(worker);
    mockSharp();

    await expect(
      extractPdfDocumentWithOcr(Buffer.from('pdf'), makeLogger()),
    ).rejects.toThrow('render-failed');

    expect(worker.recognize).not.toHaveBeenCalled();
    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('handles timerless timeout wrapper cleanup path when setTimeout returns undefined', async () => {
    const setTimeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(() => undefined as unknown as NodeJS.Timeout);
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    const page = makePage(3000, 3000);
    const canvas = makeCanvas();

    createCanvasMock.mockReturnValue(canvas);

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };
    mockPdfDocument(pdf);

    const worker: MockWorker = {
      setParameters: vi.fn().mockResolvedValue(undefined),
      recognize: vi.fn().mockResolvedValue({
        data: {
          text: 'ok',
          blocks: [],
        },
      }),
      terminate: vi.fn().mockResolvedValue(undefined),
    };

    createWorkerMock.mockResolvedValue(worker);
    mockSharp();

    const result = await extractPdfDocumentWithOcr(
      Buffer.from('pdf'),
      makeLogger(),
    );

    expect(result).toEqual({ text: 'ok', tokens: [] });
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    expect(clearTimeoutSpy).not.toHaveBeenCalled();

    setTimeoutSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
  });
});
