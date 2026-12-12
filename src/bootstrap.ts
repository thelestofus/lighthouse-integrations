import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadSettings, type Settings } from './platform/config/settings.js';
import { NestLogger } from './platform/logging/nest-logger.js';
import { StructuredLogger } from './platform/logging/structured-logger.js';

export interface Application {
  readonly app: INestApplication;
  readonly settings: Settings;
}

export async function createApplication(): Promise<Application> {
  const settings = loadSettings();
  const app = await NestFactory.create(AppModule, {
    logger: new NestLogger(new StructuredLogger(settings.environment)),
  });
  delete process.env.LIGHTHOUSE_MCP_DB_PASSWORD;
  delete process.env.LIGHTHOUSE_VOICE_API_KEY;
  delete process.env.LIGHTHOUSE_INSIGHTS_API_KEY;
  return { app, settings };
}
