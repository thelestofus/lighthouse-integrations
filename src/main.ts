import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadSettings } from './platform/config/settings.js';
import { NestLogger } from './platform/logging/nest-logger.js';
import { StructuredLogger } from './platform/logging/structured-logger.js';

async function bootstrap(): Promise<void> {
  const settings = loadSettings();
  delete process.env.LIGHTHOUSE_MCP_DB_PASSWORD;
  const app = await NestFactory.create(AppModule, {
    logger: new NestLogger(new StructuredLogger(settings.environment)),
  });
  app.enableShutdownHooks();
  await app.listen(settings.port);
}

await bootstrap();
