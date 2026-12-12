import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseInvestigationRequest } from '../../src/ai/investigation.request.js';
import { TEST_SECTIONS, testSections } from '../support/prompt-sections.js';

const POLICY = { enabled: true, skills: [], model: 'auto', prompt: '', tools: ['run_sql'] };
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

  it('keeps the 8 resolved prompt sections of the policy', () => {
    const sections = testSections({ example: '' });

    expect(parseInvestigationRequest({ question: 'Hello', policy: { ...POLICY, sections } }).policy?.sections).toEqual(sections);
  });

  it.each([
    ['no sections', undefined],
    ['a missing section', Object.fromEntries(Object.entries(TEST_SECTIONS).filter(([key]) => key !== 'rules'))],
    ['an extra section', { ...TEST_SECTIONS, tone: 'x' }],
    ['a section over 8000 characters', testSections({ formatting: 'f'.repeat(8001) })],
    ['a section that is not text', { ...TEST_SECTIONS, identity: null }],
  ])('rejects a policy with %s and explains the sections contract', (_name, sections) => {
    expect(() => parseInvestigationRequest({ question: 'Hello', policy: { ...POLICY, sections } })).toThrow(
      new BadRequestException(
        'policy.sections is required and must contain exactly the keys identity, rules, actions, investigation, catalog, formatting, follow-ups, example, each a string of up to 8000 characters',
      ),
    );
  });

  it('keeps the question message for an invalid question with valid sections', () => {
    expect(() => parseInvestigationRequest({ question: '', policy: { ...POLICY, sections: TEST_SECTIONS } })).toThrow(
      new BadRequestException('question is required and must have 1 to 2000 characters'),
    );
  });

  it('accepts the limits of a turn', () => {
    const history = [{ question: 'q'.repeat(2000), answer: 'a'.repeat(8000) }];

    expect(parseInvestigationRequest({ question: 'Hello', history }).history).toEqual(history);
  });

  it('accepts a uuid, null and no scenario', () => {
    const scenarioId = '00000000-0000-0000-0000-000000000002';

    expect(parseInvestigationRequest({ question: 'Hello', scenarioId }).scenarioId).toBe(scenarioId);
    expect(parseInvestigationRequest({ question: 'Hello', scenarioId: null }).scenarioId).toBeNull();
    expect(parseInvestigationRequest({ question: 'Hello' }).scenarioId).toBeUndefined();
  });

  it('rejects a scenario that is not a uuid', () => {
    expect(() => parseInvestigationRequest({ question: 'Hello', scenarioId: 'baseline' })).toThrow(BadRequestException);
  });
});
