import { describe, expect, it } from 'vitest';
import { AGENT_INSTRUCTIONS } from '../../src/ai/agent-instructions.js';

describe('AGENT_INSTRUCTIONS', () => {
  it('requires a table, the question language and the decision buttons', () => {
    expect(AGENT_INSTRUCTIONS).toContain('Answer in the language of the question.');
    expect(AGENT_INSTRUCTIONS).toContain('Markdown table with a header row, a separator row and one row per item');
    expect(AGENT_INSTRUCTIONS).toContain('the buttons below the answer let them decide');
  });

  it('asks for the Markdown subset, raw ids, stored codes and ISO dates the app renders', () => {
    expect(AGENT_INSTRUCTIONS).toContain('Use no other Markdown: no links, URLs, images, HTML, code blocks, nested lists or emoji.');
    expect(AGENT_INSTRUCTIONS).toContain('Write request ids (for example R055) and course ids (for example C00055) exactly as stored');
    expect(AGENT_INSTRUCTIONS).toContain('Write states, stages and decisions as the stored uppercase codes');
    expect(AGENT_INSTRUCTIONS).toContain('Write dates as YYYY-MM-DD');
    expect(AGENT_INSTRUCTIONS).toContain('Show at most 10 rows in a table of items.');
    expect(AGENT_INSTRUCTIONS).toContain('Do not stop at the first number.');
    expect(AGENT_INSTRUCTIONS).toContain('Course durations are in the duration_hours column');
    expect(AGENT_INSTRUCTIONS).toContain('Then show exactly one visual, chosen by the kind of answer:');
    expect(AGENT_INSTRUCTIONS).toContain('The app shows it as number tiles.');
    expect(AGENT_INSTRUCTIONS).toContain('The app shows it as bars.');
    expect(AGENT_INSTRUCTIONS).toContain('Showing 10 of 17, oldest first.');
    expect(AGENT_INSTRUCTIONS).toContain('Do not write the data date and do not describe those buttons');
    expect(AGENT_INSTRUCTIONS).toContain('| Request | Person | Business unit | Course | Cost | Requested |');
    expect(AGENT_INSTRUCTIONS.indexOf('Reply with the JSON object')).toBeLessThan(AGENT_INSTRUCTIONS.indexOf('Formatting of the answer field.'));
  });
});
