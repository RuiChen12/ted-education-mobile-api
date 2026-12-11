import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LabsController } from './labs.controller';
import type { LabsService } from './labs.service';

function makeFile(
  overrides: Partial<Express.Multer.File> = {},
): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'labs.pdf',
    encoding: '7bit',
    mimetype: 'application/pdf',
    size: 1024,
    destination: '',
    filename: 'labs.pdf',
    path: '/tmp/labs.pdf',
    stream: undefined as never,
    buffer: Buffer.from('fake-pdf-bytes'),
    ...overrides,
  } as Express.Multer.File;
}

describe('LabsController (unit)', () => {
  let controller: LabsController;
  let service: {
    uploadLabPdf: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    service = {
      uploadLabPdf: vi.fn(),
    };

    controller = new LabsController(service as unknown as LabsService);
  });

  it('delegates uploaded file to labs service', async () => {
    const file = makeFile();
    service.uploadLabPdf.mockResolvedValue({
      message: 'Lab PDF processed successfully',
      filename: 'labs.pdf',
      size: 1024,
      collectedAt: null,
      measurements: [],
    });

    await controller.uploadLabPdf(file);

    expect(service.uploadLabPdf).toHaveBeenCalledTimes(1);
    expect(service.uploadLabPdf).toHaveBeenCalledWith(file);
  });

  it('returns successful service response unchanged', async () => {
    const file = makeFile({ originalname: 'thyroid.pdf', size: 2048 });
    const response = {
      message: 'Lab PDF processed successfully',
      filename: 'thyroid.pdf',
      size: 2048,
      collectedAt: '2026-06-01T00:00:00.000Z',
      measurements: [{ name: 'TSH', value: 1.8 }],
    };

    service.uploadLabPdf.mockResolvedValue(response);

    const result = await controller.uploadLabPdf(file);

    expect(result).toBe(response);
  });

  it('forwards undefined file argument directly to service (validation is outside direct controller logic)', async () => {
    service.uploadLabPdf.mockRejectedValue(
      new BadRequestException('No file buffer received'),
    );

    await expect(
      controller.uploadLabPdf(undefined as unknown as Express.Multer.File),
    ).rejects.toThrow(BadRequestException);

    expect(service.uploadLabPdf).toHaveBeenCalledWith(undefined);
  });

  it('propagates BadRequestException from service', async () => {
    const file = makeFile();
    service.uploadLabPdf.mockRejectedValue(
      new BadRequestException('Only PDF files are allowed'),
    );

    await expect(controller.uploadLabPdf(file)).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.uploadLabPdf(file)).rejects.toThrow(
      'Only PDF files are allowed',
    );
  });

  it('propagates InternalServerErrorException from service', async () => {
    const file = makeFile();
    service.uploadLabPdf.mockRejectedValue(
      new InternalServerErrorException('Failed to process PDF'),
    );

    await expect(controller.uploadLabPdf(file)).rejects.toThrow(
      InternalServerErrorException,
    );
    await expect(controller.uploadLabPdf(file)).rejects.toThrow(
      'Failed to process PDF',
    );
  });
});
