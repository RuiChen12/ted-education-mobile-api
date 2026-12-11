import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getDocumentMock, createCanvasMock } = vi.hoisted(() => ({
  getDocumentMock: vi.fn(),
  createCanvasMock: vi.fn(),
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

import {
  buildPdfLoadOptions,
  extractPdfDocumentDigital,
} from './extraction.digital';

type MockPage = {
  getTextContent: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
};

type MockPdf = {
  numPages: number;
  getPage: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
};

function makePage(items: unknown[]): MockPage {
  return {
    getTextContent: vi.fn().mockResolvedValue({ items }),
    cleanup: vi.fn(),
  };
}

function mockPdfDocument(pdf: MockPdf): void {
  getDocumentMock.mockReturnValue({
    promise: Promise.resolve(pdf),
  });
}

describe('extraction.digital', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds PDF load options with expected defaults and binary payload', () => {
    const buffer = Buffer.from([1, 2, 255]);

    const options = buildPdfLoadOptions(buffer);

    expect(options.useSystemFonts).toBe(true);
    expect(options.disableFontFace).toBe(true);
    expect(options.data).toBeInstanceOf(Uint8Array);
    expect([...options.data]).toEqual([1, 2, 255]);
  });

  it('provides a CanvasFactory that creates, resets, destroys, and returns contexts', () => {
    const mockContext = { marker: '2d-context' };
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn().mockReturnValue(mockContext),
    };

    createCanvasMock.mockReturnValue(mockCanvas);

    const options = buildPdfLoadOptions(Buffer.from([9]));
    const CanvasFactoryClass = options.CanvasFactory;
    const factory = new CanvasFactoryClass();

    const created = factory.create(10.2, 20.7);

    expect(createCanvasMock).toHaveBeenCalledWith(11, 21);
    expect(created.canvas).toBe(mockCanvas);
    expect(created.context).toBe(mockContext);

    const context = factory.getNoAlphaContext(mockCanvas as never);

    expect(context).toBe(mockContext);
    expect(mockCanvas.getContext).toHaveBeenCalledWith('2d');

    factory.reset({ canvas: mockCanvas as never }, 5.3, 7.1);

    expect(mockCanvas.width).toBe(6);
    expect(mockCanvas.height).toBe(8);

    factory.destroy({ canvas: mockCanvas as never });

    expect(mockCanvas.width).toBe(0);
    expect(mockCanvas.height).toBe(0);
  });

  it('extracts and reconstructs text and tokens from a single page in reading order', async () => {
    const page = makePage([
      {
        str: '  Beta  ',
        transform: [1, 0, 0, 1, 20, 50],
        width: 10,
        height: 5,
      },
      { str: 'Alpha', transform: [1, 0, 0, 1, 5, 50], width: 10, height: 5 },
      { str: 'Gamma', transform: [1, 0, 0, 1, 5, 30], width: 10, height: 5 },
      { str: '   ', transform: [1, 0, 0, 1, 0, 0] },
      { value: 'ignored-non-text-item' },
    ]);

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };

    mockPdfDocument(pdf);

    const result = await extractPdfDocumentDigital(Buffer.from('pdf'));

    expect(result.text).toBe('Gamma\nAlpha Beta');
    expect(result.tokens).toEqual([
      {
        text: 'Gamma',
        page: 1,
        bbox: { x: 5, y: 25, width: 10, height: 5 },
      },
      {
        text: 'Alpha',
        page: 1,
        bbox: { x: 5, y: 45, width: 10, height: 5 },
      },
      {
        text: 'Beta',
        page: 1,
        bbox: { x: 20, y: 45, width: 10, height: 5 },
      },
    ]);

    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('extracts multiple pages and joins page text with blank lines', async () => {
    const pageOne = makePage([
      { str: 'PageOne', transform: [1, 0, 0, 1, 10, 10], width: 9, height: 3 },
    ]);
    const pageTwo = makePage([
      { str: 'PageTwo', transform: [1, 0, 0, 1, 15, 20], width: 9, height: 4 },
    ]);

    const pdf: MockPdf = {
      numPages: 2,
      getPage: vi
        .fn()
        .mockResolvedValueOnce(pageOne)
        .mockResolvedValueOnce(pageTwo),
      cleanup: vi.fn(),
    };

    mockPdfDocument(pdf);

    const result = await extractPdfDocumentDigital(Buffer.from('multi'));

    expect(pdf.getPage).toHaveBeenCalledWith(1);
    expect(pdf.getPage).toHaveBeenCalledWith(2);
    expect(result.text).toBe('PageOne\n\nPageTwo');
    expect(result.tokens).toEqual([
      {
        text: 'PageOne',
        page: 1,
        bbox: { x: 10, y: 7, width: 9, height: 3 },
      },
      {
        text: 'PageTwo',
        page: 2,
        bbox: { x: 15, y: 16, width: 9, height: 4 },
      },
    ]);

    expect(pageOne.cleanup).toHaveBeenCalledTimes(1);
    expect(pageTwo.cleanup).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('returns empty text and tokens for pages without usable embedded text', async () => {
    const page = makePage([
      { str: '   ', transform: [1, 0, 0, 1, 2, 2] },
      { noString: true },
    ]);

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };

    mockPdfDocument(pdf);

    const result = await extractPdfDocumentDigital(Buffer.from('empty'));

    expect(result).toEqual({ text: '', tokens: [] });
    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('uses fallback coordinates and dimensions when text item metadata is incomplete', async () => {
    const page = makePage([
      {
        str: 'AB',
        transform: [1, 0, 0, 1, 'x', null],
      },
      {
        str: 'CD',
        width: -2,
        height: 0,
      },
    ]);

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };

    mockPdfDocument(pdf);

    const result = await extractPdfDocumentDigital(Buffer.from('fallbacks'));

    expect(result.tokens).toEqual([
      {
        text: 'AB',
        page: 1,
        bbox: { x: 0, y: 0, width: 10, height: 12 },
      },
      {
        text: 'CD',
        page: 1,
        bbox: { x: 0, y: 0, width: 1, height: 1 },
      },
    ]);
    expect(result.text).toBe('AB CD');
  });

  it('propagates PDF loading failures', async () => {
    const loadError = new Error('load-failed');

    getDocumentMock.mockReturnValue({
      promise: Promise.reject(loadError),
    });

    await expect(extractPdfDocumentDigital(Buffer.from('bad'))).rejects.toThrow(
      'load-failed',
    );
  });

  it('propagates page extraction failures and still cleans up the PDF document', async () => {
    const firstPage = makePage([
      { str: 'ok', transform: [1, 0, 0, 1, 0, 10], width: 2, height: 2 },
    ]);
    const pageError = new Error('page-failed');

    const pdf: MockPdf = {
      numPages: 2,
      getPage: vi
        .fn()
        .mockResolvedValueOnce(firstPage)
        .mockRejectedValueOnce(pageError),
      cleanup: vi.fn(),
    };

    mockPdfDocument(pdf);

    await expect(
      extractPdfDocumentDigital(Buffer.from('bad-page')),
    ).rejects.toThrow('page-failed');

    expect(firstPage.cleanup).toHaveBeenCalledTimes(1);
    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });

  it('propagates text-content failures and still cleans up the PDF document', async () => {
    const textError = new Error('text-failed');
    const page: MockPage = {
      getTextContent: vi.fn().mockRejectedValue(textError),
      cleanup: vi.fn(),
    };

    const pdf: MockPdf = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      cleanup: vi.fn(),
    };

    mockPdfDocument(pdf);

    await expect(
      extractPdfDocumentDigital(Buffer.from('bad-text')),
    ).rejects.toThrow('text-failed');

    expect(pdf.cleanup).toHaveBeenCalledTimes(1);
  });
});
