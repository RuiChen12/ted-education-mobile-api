import { PrismaModule } from './prisma/prisma.module';
import { PrismaService } from './prisma/prisma.service';
import { PostgresRateLimitStorage } from './common/config/postgres-rate-limit.storage';

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerGuard,
  ThrottlerModule,
} from '@nestjs/throttler';

import { AuthModule } from './auth/auth.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { createRateLimitConfig } from './common/config/rate-limit.config';
import { AppLoggerService } from './common/logging/logger.service';
import { validateEnv } from './config/env.validation';
import { EducationModule } from './education/education.module';
import { HealthModule } from './health/health.module';
import { LabsModule } from './health/labs/labs.module';
import { ObserveModule } from './observe';
import { ResourcesModule } from './resources/resources.module';
import { TreatmentsModule } from './treatments/treatments.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env.local',
      validate: validateEnv,
    }),

    ThrottlerModule.forRootAsync({
      imports: [ConfigModule, PrismaModule],
      inject: [ConfigService, PrismaService],
      useFactory: (
        config: ConfigService,
        prisma: PrismaService,
      ) => {
        const options = createRateLimitConfig(config);

        if (!Array.isArray(options)) {
          throw new Error(
            'Unexpected rate limit configuration.',
          );
        }

        return {
          throttlers: options,
          storage: new PostgresRateLimitStorage(prisma),
        };
      },
    }),

    ObserveModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        appKey: config.getOrThrow<string>('OBSERVE_APP_KEY'),
        appSecret: config.getOrThrow<string>('OBSERVE_APP_SECRET'),
        serviceId: 'ted-education-mobile-api',
      }),
    }),

    AuthModule,
    HealthModule,
    LabsModule,
    EducationModule,
    TreatmentsModule,
    ResourcesModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    AppLoggerService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
