import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { JwtAuthGuard } from '../../auth/jwt/jwt-auth.guard';
import { LabsController } from './labs.controller';
import { LabsService } from './labs.service';

// Keep the public liveness endpoint in HealthModule independent of auth.
@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [LabsController],
  providers: [LabsService, JwtAuthGuard],
})
export class LabsModule {}
