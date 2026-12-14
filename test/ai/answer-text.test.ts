import { describe, expect, it } from 'vitest';
import { answerDraft } from '../../src/ai/answer-draft.js';
import { AnswerText } from '../../src/ai/answer-text.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';

describe('answer streaming', () => {
  it('streams the spoken field first and keeps the full answer separate at every split', () => {
    const speech = 'Olá 🌊! Há "três" pendências.';
    const answer = 'Full report\n| Id |\n[[chart:c1]]';
    const raw = JSON.stringify({ speech, answer, evidence: [{ label: 'hidden' }] }).replace('🌊', '\\ud83c\\udf0a');
    for (let split = 0; split <= raw.length; split++) {
      const heard: string[] = [];
      const reader = new AnswerText((delta) => heard.push(delta));
      expect(reader.push(raw.slice(0, split)) + reader.push(raw.slice(split))).toBe(answer);
      expect(heard.join('')).toBe(speech);
      expect(heard.every((part) => !/[\uD800-\uDBFF]$/.test(part))).toBe(true);
    }
  });

  it('starts speaking before the visual answer and never narrates its text', () => {
    const heard: string[] = [];
    const reader = new AnswerText((delta) => heard.push(delta));
    expect(reader.push('{"speech":"Two overdue. ')).toBe('');
    expect(heard).toEqual(['Two overdue. ']);
    expect(reader.push('Check today.", "answer":"Full')).toBe('Full');
    expect(reader.push(' report."}')).toBe(' report.');
    expect(heard.join('')).toBe('Two overdue. Check today.');
  });

  it('only emits the answer across arbitrary JSON and Unicode boundaries', () => {
    const expected = 'Olá "Ana"!\n🌊 \\x \\u1234\tEvidência';
    const raw = JSON.stringify({ answer: expected, evidence: [{ label: 'hidden' }], followUps: ['hidden'] })
      .replace('🌊', '\\ud83c\\udf0a').replace('á', '\\u00e1');
    for (let split = 0; split <= raw.length; split++) {
      const reader = new AnswerText();
      const parts = [reader.push(raw.slice(0, split)), reader.push(raw.slice(split))];
      expect(parts.join('')).toBe(expected);
      expect(parts.every((piece) => !/[\uD800-\uDBFF]$/.test(piece))).toBe(true);
    }
  });

  it('shows text before the message ends and ignores non-answer data', () => {
    const reader = new AnswerText();
    expect(reader.push('  { "ans')).toBe('');
    expect(reader.push('wer" : "First. ')).toBe('First. ');
    expect(reader.push('Second.","evidence":[')).toBe('Second.');
    expect(reader.push('{"label":"private"}]}')).toBe('');
    expect(new AnswerText().push('{"other":{"answer":"ignored"}}')).toBe('');
    expect(new AnswerText().push('{"answer":"\\uinvalid"}')).toBe('');
  });

  it('resolves split markers from this session once and withholds unknown charts', () => {
    const session = new InvestigationSession('i', { subject: 's', username: 'test', email: 'test', role: 'employee' }, Date.now() + 5000, 3);
    const table = session.requestTables.register([{ course_title: 'Course ABC' }])[0]!;
    const parts: string[] = [];
    const publish = answerDraft(session, (text) => parts.push(text));
    for (const char of 'Start [[chart:bad]]' + table + table + ' end') publish(char);
    expect(parts.join('')).toContain('Course ABC');
    expect(parts.join('').match(/Course ABC/g)).toHaveLength(1);
    expect(parts.join('')).not.toContain('[[');
    expect(parts.join('')).toMatch(/ end$/);
  });
});
