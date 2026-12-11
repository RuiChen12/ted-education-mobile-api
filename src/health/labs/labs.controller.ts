import {
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  ParseFilePipeBuilder,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt/jwt-auth.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import { LabsService } from './labs.service';
import {
  LABS_MAX_PDF_BYTES,
  LABS_UPLOAD_FILE_FIELD,
  LABS_UPLOAD_MIME_TYPE,
} from './labs.constants';
import type {} from 'multer';

@Controller('health/labs')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Valid authenticated session required.' })
export class LabsController {
  constructor(private readonly labsService: LabsService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor(LABS_UPLOAD_FILE_FIELD, {
      limits: { fileSize: LABS_MAX_PDF_BYTES },
    }),
  )
  uploadLabPdf(
    @UploadedFile(
      new ParseFilePipeBuilder()
        .addFileTypeValidator({ fileType: LABS_UPLOAD_MIME_TYPE })
        .build({
          fileIsRequired: true,
          errorHttpStatusCode: HttpStatus.BAD_REQUEST,
        }),
    )
    file: Express.Multer.File,
  ) {
    return this.labsService.uploadLabPdf(file);
  }
}
