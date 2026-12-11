import { Module } from '@nestjs/common';

import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { LabsController } from './labs/labs.controller';
import { LabsService } from './labs/labs.service';

@Module({
  controllers: [HealthController, LabsController],
  providers: [HealthService, LabsService],
})
export class HealthModule {}
