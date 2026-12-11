import { Writable } from 'node:stream';
import { StructuredLogger } from '../../src/platform/logging/structured-logger.js';

export type LogLine = Record<string, unknown>;

export class LogCapture {
  private readonly chunks: string[] = [];

  readonly logger = new StructuredLogger(
    'test',
    new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        this.chunks.push(chunk.toString());
        callback();
      },
    }),
  );

  reset(): void {
    this.chunks.length = 0;
  }

  lines(): LogLine[] {
    return this.chunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as LogLine);
  }

  raw(): string {
    return this.chunks.join('');
  }

  byOperation(operation: string): LogLine[] {
    return this.lines().filter((line) => line.operation === operation);
  }
}
