import { describe, expect, it } from 'vitest';
import { messagesFor } from '../../src/ai/deterministic/messages.js';

describe('business unit heading', () => {
  it('names the calculation run neutrally in both languages', () => {
    expect(messagesFor('en').buHeading('2030-06-01')).toMatch(/^Compliance by business unit, calculation run with reference date 2030-06-01\./);
    expect(messagesFor('pt').buHeading('2030-06-01')).toMatch(/^Conformidade por unidade de negócio, execução de referência com data 2030-06-01\./);
  });
});
