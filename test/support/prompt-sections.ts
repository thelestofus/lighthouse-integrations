import type { PromptSections } from '../../src/ai/prompts/section-keys.js';

export const TEST_SECTIONS: PromptSections = {
  identity: 'Identity for role {{role}}.\nDecides stage {{decisionStage}}.',
  rules: 'Rules part.',
  actions: 'Actions part with {{actionTools}}.',
  investigation: 'Investigation part.',
  catalog: 'Catalog part.',
  formatting: 'Formatting part with at most {{maxTableRows}} rows.',
  'follow-ups': 'Follow-ups part.',
  example: 'Example part.',
};

export function testSections(changes: Partial<PromptSections> = {}): PromptSections {
  return { ...TEST_SECTIONS, ...changes };
}
