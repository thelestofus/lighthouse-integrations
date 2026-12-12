export const PROMPT_SECTION_KEYS = ['identity', 'rules', 'actions', 'investigation', 'catalog', 'formatting', 'follow-ups', 'example'] as const;

export type PromptSectionKey = (typeof PROMPT_SECTION_KEYS)[number];

export const MAX_SECTION_LENGTH = 8000;

export type PromptSections = Readonly<Record<PromptSectionKey, string>>;
