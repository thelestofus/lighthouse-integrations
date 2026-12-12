import 'reflect-metadata';
import { createApplication } from './bootstrap.js';

async function bootstrap(): Promise<void> {
  const { app, settings } = await createApplication();
  app.enableShutdownHooks();
  await app.listen(settings.port);
}

await bootstrap();
