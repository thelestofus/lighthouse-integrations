import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<string>();

export const CorrelationContext = {
  current(): string | undefined {
    return storage.getStore();
  },
  run<T>(correlationId: string, work: () => T): T {
    return storage.run(correlationId, work);
  },
};
