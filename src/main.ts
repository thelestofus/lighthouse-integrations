import 'reflect-metadata';
import { createApplication } from './bootstrap.js';

async function bootstrap(): Promise<void> {
  const { app, settings } = await createApplication();
  app.enableShutdownHooks();
  if (settings.ai.auth && 'codexHome' in settings.ai.auth) {
    await app.listen(settings.port, '127.0.0.1');
  } else {
    await app.listen(settings.port);
  }
}

await bootstrap();
