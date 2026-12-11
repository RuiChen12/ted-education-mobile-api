import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  LABS_MAX_PDF_BYTES,
  LABS_UPLOAD_FILE_FIELD,
} from '../src/health/labs/labs.constants';
import * as digitalModule from '../src/health/labs/extraction/extraction.digital';
import * as ocrModule from '../src/health/labs/extraction/extraction.ocr';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../src/auth/jwt/jwt-auth.guard';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from '../src/auth/jwt/jwt.config';
import { PrismaService } from '../src/prisma/prisma.service';
import { LabsController } from '../src/health/labs/labs.controller';
import { LabsService } from '../src/health/labs/labs.service';

const owner = '00000000-0000-4000-8000-000000000001';
const sid = '00000000-0000-4000-8000-000000000002';
const jwt = new JwtService({secret:'test-only-lab-upload-key',signOptions:{algorithm:JWT_ALGORITHM,issuer:JWT_ISSUER,audience:JWT_AUDIENCE}});
function accessToken() {return jwt.sign({sub:owner,sid,purpose:'access',sv:0},{expiresIn:'15m'});}
let revoked = false;
const mockPrisma = {
  authSession:{findUnique:()=>Promise.resolve({userId:owner,revokedAt:revoked?new Date():null,expiresAt:new Date(Date.now()+600000),absoluteExpiresAt:new Date(Date.now()+600000),devicePlatform:null,lastActiveAt:new Date(),sessionVersion:0}),updateMany:()=>Promise.resolve({count:1})},
  user:{findUnique:()=>Promise.resolve({id:owner,isActive:true,sessionVersion:0,passwordHash:null,emailVerifiedAt:null})},
};
const authProviders = [JwtAuthGuard,LabsService,{provide:JwtService,useValue:jwt},{provide:PrismaService,useValue:mockPrisma}];
import { configureHttp } from '../src/common/configure-http';
import { registerRequestContext } from './helpers/register-request-context';

type PdfObject = {
  id: number;
  body: Buffer;
};

function escapePdfText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildPdf(objects: PdfObject[]): Buffer {
  const sorted = [...objects].sort((left, right) => left.id - right.id);
  const maxId = sorted[sorted.length - 1]?.id ?? 0;

  const chunks: Buffer[] = [];
  const offsets = Array.from<number>({
    length: maxId + 1,
  }).fill(0);

  const header = Buffer.from('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n', 'binary');
  chunks.push(header);

  let runningOffset = header.byteLength;
  for (const object of sorted) {
    offsets[object.id] = runningOffset;

    const objectHeader = Buffer.from(`${object.id} 0 obj\n`, 'utf8');
    const objectFooter = Buffer.from('\nendobj\n', 'utf8');

    chunks.push(objectHeader, object.body, objectFooter);

    runningOffset +=
      objectHeader.byteLength +
      object.body.byteLength +
      objectFooter.byteLength;
  }

  const xrefOffset = runningOffset;
  const xrefLines = [`xref\n0 ${maxId + 1}\n`, '0000000000 65535 f \n'];

  for (let id = 1; id <= maxId; id++) {
    xrefLines.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }

  const trailer = `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(Buffer.from(xrefLines.join(''), 'utf8'));
  chunks.push(Buffer.from(trailer, 'utf8'));

  return Buffer.concat(chunks);
}

function buildDigitalLabPdf(pages: string[][]): Buffer {
  const objects: PdfObject[] = [];
  const pageObjectIds: number[] = [];

  objects.push({
    id: 1,
    body: Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'utf8'),
  });

  let nextId = 4;
  for (const lines of pages) {
    const pageId = nextId;
    const contentId = nextId + 1;
    nextId += 2;

    pageObjectIds.push(pageId);

    const streamLines = [
      'BT',
      '/F1 14 Tf',
      '72 740 Td',
      ...lines.flatMap((line, index) => {
        const escaped = escapePdfText(line);
        return index === 0
          ? [`(${escaped}) Tj`]
          : ['0 -18 Td', `(${escaped}) Tj`];
      }),
      'ET',
    ];

    const stream = streamLines.join('\n');

    objects.push({
      id: contentId,
      body: Buffer.from(
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
        'utf8',
      ),
    });

    objects.push({
      id: pageId,
      body: Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
        'utf8',
      ),
    });
  }

  objects.push({
    id: 2,
    body: Buffer.from(
      `<< /Type /Pages /Count ${pageObjectIds.length} /Kids [${pageObjectIds
        .map((id) => `${id} 0 R`)
        .join(' ')}] >>`,
      'utf8',
    ),
  });

  objects.push({
    id: 3,
    body: Buffer.from(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      'utf8',
    ),
  });

  return buildPdf(objects);
}

function buildCorruptedPdfBuffer(): Buffer {
  return Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>', 'utf8');
}

async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [LabsController],
    providers: authProviders,
  }).compile();

  const app = moduleRef.createNestApplication();

  registerRequestContext(app);
  configureHttp(app);

  await app.init();
  return app;
}

async function createRateLimitedApp(limit: number): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
      }),
      ThrottlerModule.forRoot([
        {
          ttl: 60000,
          limit,
        },
      ]),
    ],
    controllers: [LabsController],
    providers: [
      ...authProviders,
      {
        provide: APP_GUARD,
        useClass: ThrottlerGuard,
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();

  registerRequestContext(app);
  configureHttp(app);

  await app.init();
  return app;
}

describe('Labs Upload (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects missing, malformed and revoked authentication before reading the PDF', async () => {
    const path = '/api/v1/health/labs/upload';
    const pdf = buildDigitalLabPdf([['TSH 2.10 uIU/mL']]);
    const file = {filename:'auth-test.pdf',contentType:'application/pdf'};
    await request(app.getHttpServer()).post(path).attach(LABS_UPLOAD_FILE_FIELD,pdf,file).expect(401);
    await request(app.getHttpServer()).post(path).set('Authorization','Bearer invalid-token').attach(LABS_UPLOAD_FILE_FIELD,pdf,file).expect(401);
    revoked = true;
    try { await request(app.getHttpServer()).post(path).set('Authorization',`Bearer ${accessToken()}`).attach(LABS_UPLOAD_FILE_FIELD,pdf,file).expect(401); }
    finally { revoked = false; }
  });

  it('uploads a valid digital PDF and returns parsed lab values with expected response contract', async () => {
    const pdf = buildDigitalLabPdf([
      [
        'Collected on 2026-01-15',
        'TSH 2.10 uIU/mL Ref 0.40 - 4.50',
        'Free T4 1.20 ng/dL Ref 0.80 - 1.80',
      ],
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, pdf, {
        filename: 'labs.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(response.headers['x-request-id']).toEqual(expect.any(String));

    expect(response.body).toMatchObject({
      message: 'Lab PDF processed successfully',
      filename: 'labs.pdf',
      size: pdf.byteLength,
      collectedAt: '2026-01-15',
      measurements: {
        tsh: {
          value: 2.1,
          unit: 'uIU/mL',
          referenceRange: {
            low: 0.4,
            high: 4.5,
          },
        },
        freeT4: {
          value: 1.2,
          unit: 'ng/dL',
          referenceRange: {
            low: 0.8,
            high: 1.8,
          },
        },
      },
    });
  });

  it('handles valid reports with no supported lab measurements', async () => {
    const pdf = buildDigitalLabPdf([
      [
        'Collected on 2026-05-01',
        'Comprehensive metabolic panel',
        'Glucose 90 mg/dL',
      ],
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, pdf, {
        filename: 'no-supported-measurements.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(response.body.message).toBe('Lab PDF processed successfully');
    expect(response.body.collectedAt).toBe('2026-05-01');
    expect(response.body.measurements).toEqual({
      tsh: null,
      freeT4: null,
      freeT3: null,
      trab: null,
      tsi: null,
      tpo: null,
      selenium: null,
    });
  });

  it('rejects requests with missing file upload', async () => {
    const digitalSpy = vi.spyOn(digitalModule, 'extractPdfDocumentDigital');
    const ocrSpy = vi.spyOn(ocrModule, 'extractPdfDocumentWithOcr');

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('The request is invalid.');
    expect(response.body.error.requestId).toBe(
      response.headers['x-request-id'],
    );
    expect(digitalSpy).not.toHaveBeenCalled();
    expect(ocrSpy).not.toHaveBeenCalled();
  });

  it('rejects incorrect multipart field names without processing extraction', async () => {
    const digitalSpy = vi.spyOn(digitalModule, 'extractPdfDocumentDigital');
    const ocrSpy = vi.spyOn(ocrModule, 'extractPdfDocumentWithOcr');

    const pdf = buildDigitalLabPdf([
      ['Collected 2026-01-15', 'TSH 2.10 uIU/mL Ref 0.40 - 4.50'],
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach('wrongField', pdf, {
        filename: 'wrong-field.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('The request is invalid.');
    expect(digitalSpy).not.toHaveBeenCalled();
    expect(ocrSpy).not.toHaveBeenCalled();
  });

  it('rejects unsupported file types without triggering extraction', async () => {
    const digitalSpy = vi.spyOn(digitalModule, 'extractPdfDocumentDigital');
    const ocrSpy = vi.spyOn(ocrModule, 'extractPdfDocumentWithOcr');

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, Buffer.from('not-a-pdf'), {
        filename: 'image.png',
        contentType: 'image/png',
      })
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('The request is invalid.');
    expect(digitalSpy).not.toHaveBeenCalled();
    expect(ocrSpy).not.toHaveBeenCalled();
  });

  it('returns HTTP 400 for empty PDF content and does not expose internals', async () => {
    const digitalSpy = vi.spyOn(digitalModule, 'extractPdfDocumentDigital');
    const ocrSpy = vi.spyOn(ocrModule, 'extractPdfDocumentWithOcr');

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, Buffer.alloc(0), {
        filename: 'empty.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('The request is invalid.');
    expect(response.body.error.requestId).toBe(
      response.headers['x-request-id'],
    );
    expect(digitalSpy).not.toHaveBeenCalled();
    expect(ocrSpy).not.toHaveBeenCalled();

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('InvalidPDFException');
    expect(serialized).not.toContain('stack');
  });

  it('rejects files that exceed upload size limit without extraction/OCR processing', async () => {
    const digitalSpy = vi.spyOn(digitalModule, 'extractPdfDocumentDigital');
    const ocrSpy = vi.spyOn(ocrModule, 'extractPdfDocumentWithOcr');

    const oversized = Buffer.alloc(LABS_MAX_PDF_BYTES + 1, 0x41);

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, oversized, {
        filename: 'oversized.pdf',
        contentType: 'application/pdf',
      })
      .expect(413);

    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(response.body.error.message).toBe('The request body is too large.');
    expect(digitalSpy).not.toHaveBeenCalled();
    expect(ocrSpy).not.toHaveBeenCalled();
  });

  it('returns HTTP 400 for corrupted PDF content and keeps client response safe', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, buildCorruptedPdfBuffer(), {
        filename: 'corrupted.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('The request is invalid.');

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('Invalid PDF structure');
    expect(serialized).not.toContain('corrupted.pdf');
  });

  it('handles unexpected processing failures with safe HTTP 500 responses', async () => {
    const secret = 'SECRET_PDF_CONTENT_SHOULD_NOT_LEAK';
    vi.spyOn(digitalModule, 'extractPdfDocumentDigital').mockRejectedValue(
      new Error(secret),
    );

    const pdf = buildDigitalLabPdf([
      ['Collected 2026-01-15', 'TSH 2.10 uIU/mL Ref 0.40 - 4.50'],
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, pdf, {
        filename: 'failure.pdf',
        contentType: 'application/pdf',
      })
      .expect(500);

    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(response.body.error.message).toBe('An internal error occurred.');
    expect(JSON.stringify(response.body)).not.toContain(secret);
  });
});

describe('Labs Upload Rate Limiting (e2e)', () => {
  let app: INestApplication;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  beforeAll(async () => {
    app = await createRateLimitedApp(2);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('enforces HTTP 429 on labs upload endpoint after limit is exceeded', async () => {
    const pdf = buildDigitalLabPdf([
      ['Collected 2026-06-07', 'TSH 2.50 uIU/mL Ref 0.40 - 4.50'],
    ]);

    await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, pdf, {
        filename: 'rl-1.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, pdf, {
        filename: 'rl-2.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    const response = await request(app.getHttpServer())
      .post('/api/v1/health/labs/upload')
      .set('Authorization', `Bearer ${accessToken()}`)
      .attach(LABS_UPLOAD_FILE_FIELD, pdf, {
        filename: 'rl-3.pdf',
        contentType: 'application/pdf',
      })
      .expect(429);

    expect(response.body.error.status).toBe(429);
    expect(response.body.error.code).toBe('HTTP_ERROR');
    expect(response.body.error.message).toBe(
      'The request could not be completed.',
    );
    expect(response.body.error.requestId).toBe(
      response.headers['x-request-id'],
    );
    expect(response.headers['retry-after']).toBeDefined();
  });
});
