import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseInvestigationRequest } from '../../src/ai/investigation.request.js';

const turn = { question: 'Which requests are pending?', answer: 'Two requests.' };

describe('parseInvestigationRequest', () => {
  it('defaults the history to an empty list and drops fields it does not use', () => {
    expect(parseInvestigationRequest({ question: 'Hello', conversationId: 'c-1' })).toEqual({
      question: 'Hello',
      history: [],
    });
  });

  it('accepts up to 6 turns and an empty answer', () => {
    const history = Array.from({ length: 6 }, () => ({ ...turn, answer: '' }));

    expect(parseInvestigationRequest({ question: 'aprova pf', history }).history).toHaveLength(6);
  });

  it.each([
    ['7 turns', Array.from({ length: 7 }, () => turn)],
    ['an empty question', [{ question: '', answer: 'x' }]],
    ['a question over 2000 characters', [{ question: 'q'.repeat(2001), answer: 'x' }]],
    ['an answer over 8000 characters', [{ question: 'q', answer: 'a'.repeat(8001) }]],
    ['a turn without answer', [{ question: 'q' }]],
  ])('rejects %s', (_name, history) => {
    expect(() => parseInvestigationRequest({ question: 'Hello', history })).toThrow(BadRequestException);
  });

  it('accepts the limits of a turn', () => {
    const history = [{ question: 'q'.repeat(2000), answer: 'a'.repeat(8000) }];

    expect(parseInvestigationRequest({ question: 'Hello', history }).history).toEqual(history);
  });
});
