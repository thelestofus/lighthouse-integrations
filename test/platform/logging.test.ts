import { describe, expect, it } from 'vitest';
import { CorrelationContext } from '../../src/platform/correlation/correlation-context.js';
import { LogCapture } from '../support/log-capture.js';

describe('structured logger', () => {
  it('emits the base fields and the correlation id of the current context', () => {
    const capture = new LogCapture();

    CorrelationContext.run('corr-context-1', () => capture.logger.info('hello', { operation: 'demo.op' }));

    expect(capture.lines()).toEqual([
      {
        timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
        level: 'info',
        service: 'integrations',
        environment: 'test',
        correlationId: 'corr-context-1',
        message: 'hello',
        operation: 'demo.op',
      },
    ]);
  });

  it('drops fields outside the allowlist', () => {
    const capture = new LogCapture();

    capture.logger.info('hello', {
      operation: 'demo.op',
      authorization: 'Bearer abc',
      cookie: 'session=1',
      password: 'p',
      token: 't',
      prompt: 'tell me',
      sql: "select * from analytics.v where a = 'x'",
    });

    expect(capture.lines()[0]).not.toHaveProperty('authorization');
    expect(capture.lines()[0]).not.toHaveProperty('cookie');
    expect(capture.lines()[0]).not.toHaveProperty('password');
    expect(capture.lines()[0]).not.toHaveProperty('token');
    expect(capture.lines()[0]).not.toHaveProperty('prompt');
    expect(capture.lines()[0]).not.toHaveProperty('sql');
  });

  it('masks emails inside allowed fields and messages', () => {
    const capture = new LogCapture();

    capture.logger.warn('failed for person@example.test', { reason: 'bad person@example.test value' });

    expect(capture.lines()[0]).toMatchObject({
      level: 'warn',
      message: 'failed for [redacted]',
      reason: 'bad [redacted] value',
    });
  });

  it('prefers an explicit correlation id over the ambient one', () => {
    const capture = new LogCapture();

    CorrelationContext.run('ambient-corr-1', () =>
      capture.logger.info('hello', { correlationId: 'explicit-corr-1' }),
    );

    expect(capture.lines()[0]).toMatchObject({ correlationId: 'explicit-corr-1' });
  });

  it('redacts bearer values and JWT-like strings in messages and free-text fields', () => {
    const capture = new LogCapture();
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';

    capture.logger.error(`failed with Bearer ${jwt}`, { reason: `token ${jwt} and bearer abc123` });

    expect(capture.lines()[0]).toMatchObject({
      message: 'failed with [redacted]',
      reason: 'token [redacted] and [redacted]',
    });
    expect(capture.raw()).not.toContain('eyJ');
    expect(capture.raw()).not.toContain('abc123');
  });
});
