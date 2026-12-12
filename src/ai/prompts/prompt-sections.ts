import { PROMPT_SECTION_KEYS, type PromptSectionKey } from './section-keys.js';

export type SectionCondition = 'always' | 'action_tools' | 'run_sql';

export interface PromptSection {
  readonly key: PromptSectionKey;
  readonly title: string;
  readonly condition: SectionCondition;
}

const DEFINITIONS: Readonly<Record<PromptSectionKey, Omit<PromptSection, 'key'>>> = {
  identity: { title: 'Identity', condition: 'always' },
  rules: { title: 'Rules', condition: 'always' },
  actions: { title: 'Actions', condition: 'action_tools' },
  investigation: { title: 'How to investigate', condition: 'run_sql' },
  catalog: { title: 'View catalog', condition: 'run_sql' },
  formatting: { title: 'Formatting', condition: 'always' },
  'follow-ups': { title: 'Follow-up questions', condition: 'always' },
  example: { title: 'Example', condition: 'always' },
};

export const PROMPT_SECTIONS: readonly PromptSection[] = PROMPT_SECTION_KEYS.map((key) => ({ key, ...DEFINITIONS[key] }));
