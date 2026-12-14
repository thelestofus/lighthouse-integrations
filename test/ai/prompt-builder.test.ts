import { describe, expect, it } from 'vitest';
import { composeInstructions, type InstructionContext } from '../../src/ai/prompts/prompt-builder.js';
import { PROMPT_SECTIONS } from '../../src/ai/prompts/prompt-sections.js';
import { PROMPT_SECTION_KEYS } from '../../src/ai/prompts/section-keys.js';
import { renderViewCatalog } from '../../src/ai/prompts/view-catalog-prompt.js';
import { rolePolicySchema } from '../../src/ai/role-policy.js';
import { TEST_SECTIONS, testSections } from '../support/prompt-sections.js';

const READ_TOOLS = ['list_views', 'describe_view', 'run_sql', 'get_evidence'];
const CATALOG = 'analytics.obligations: id uuid, state text';

function context(changes: Partial<InstructionContext> = {}): InstructionContext {
  return { role: 'manager', tools: READ_TOOLS, actionTools: [], catalog: CATALOG, sections: TEST_SECTIONS, ...changes };
}

const policy = { enabled: true, skills: [], model: 'auto', prompt: '', tools: [] };

describe('prompt sections', () => {
  it('registers every known section once, in order, with a title and a condition only', () => {
    expect(PROMPT_SECTIONS.map((section) => [section.key, section.condition])).toEqual([
      ['identity', 'always'],
      ['rules', 'always'],
      ['actions', 'action_tools'],
      ['investigation', 'run_sql'],
      ['catalog', 'run_sql'],
      ['formatting', 'always'],
      ['follow-ups', 'always'],
      ['example', 'always'],
    ]);
    expect(PROMPT_SECTIONS.map((section) => section.key)).toEqual([...PROMPT_SECTION_KEYS]);
    for (const section of PROMPT_SECTIONS) {
      expect(Object.keys(section)).toEqual(['key', 'title', 'condition']);
      expect(section.title.length).toBeGreaterThan(0);
    }
  });

  it('composes the resolved texts in key order with the generated catalog after the catalog text', () => {
    expect(composeInstructions(context({ actionTools: ['decide_request'] }))).toBe([
      'Identity for role manager.\nDecides stage MANAGER.',
      'Rules part.',
      'Actions part with decide_request.',
      'Investigation part.',
      `Catalog part.\n${CATALOG}`,
      'Formatting part with at most 10 rows.',
      'Follow-ups part.',
      'Example part.',
    ].join('\n\n'));
  });

  it('keeps the actions part out when the session has no action tool', () => {
    const prompt = composeInstructions(context({ sections: testSections({ actions: 'Act carefully.' }) }));

    expect(prompt).not.toContain('Act carefully.');
    expect(prompt).not.toContain('{{actionTools}}');
  });

  it('lists the action tools of the session in the actions part', () => {
    const prompt = composeInstructions(context({ actionTools: ['decide_request', 'send_reminder'] }));

    expect(prompt).toContain('Actions part with decide_request, send_reminder.');
    expect(prompt.indexOf('Actions part')).toBeGreaterThan(prompt.indexOf('Rules part.'));
    expect(prompt.indexOf('Actions part')).toBeLessThan(prompt.indexOf('Investigation part.'));
  });

  it('adds the investigation and catalog parts only when the session can run SQL', () => {
    const withoutSql = composeInstructions(context({ tools: ['list_views'] }));

    expect(withoutSql).toBe([
      'Identity for role manager.\nDecides stage MANAGER.',
      'Rules part.',
      'Formatting part with at most 10 rows.',
      'Follow-ups part.',
      'Example part.',
    ].join('\n\n'));
  });

  it('leaves the catalog part out when there is no catalog to show', () => {
    const prompt = composeInstructions(context({ catalog: '' }));

    expect(prompt).not.toContain('Catalog part.');
    expect(prompt).toContain('Investigation part.\n\nFormatting part');
  });

  it('drops a line whose variable has no value and keeps unknown placeholders as written', () => {
    const prompt = composeInstructions(context({
      role: 'employee',
      sections: testSections({ identity: 'Role {{role}}.\nStage {{decisionStage}}.\nKeep {{unknown}}.\nTools {{actionTools}}.' }),
    }));

    expect(prompt.startsWith('Role employee.\nKeep {{unknown}}.\n\nRules part.')).toBe(true);
  });

  it('substitutes every known variable', () => {
    const prompt = composeInstructions(context({ role: 'training', actionTools: ['send_reminder'] }));

    expect(prompt).toContain('Identity for role training.\nDecides stage TRAINING.');
    expect(prompt).toContain('Actions part with send_reminder.');
    expect(prompt).toContain('Formatting part with at most 10 rows.');
    expect(prompt).not.toMatch(/\{\{(role|decisionStage|actionTools|maxTableRows)\}\}/);
  });

  it('keeps the chart lines only when the role has the chart tool', () => {
    const sections = testSections({ formatting: 'Table rules.\nCall {{chartTool}} once per chart.' });

    expect(composeInstructions(context({ tools: [...READ_TOOLS, 'build_chart'], sections }))).toContain('Table rules.\nCall build_chart once per chart.');
    expect(composeInstructions(context({ sections }))).toContain('Table rules.\n\nFollow-ups part');
  });

  it('keeps the report lines only when the role has the report tool, and the shared line only with both tools', () => {
    const sections = testSections({
      formatting: 'Table rules.\nCall {{reportTool}} first for a report.\nAdd {{chartTool}} charts after {{reportTool}} only for what it misses.',
    });

    expect(composeInstructions(context({ tools: [...READ_TOOLS, 'build_chart', 'build_report'], sections }))).toContain(
      'Table rules.\nCall build_report first for a report.\nAdd build_chart charts after build_report only for what it misses.\n\nFollow-ups part',
    );
    expect(composeInstructions(context({ tools: [...READ_TOOLS, 'build_report'], sections }))).toContain('Table rules.\nCall build_report first for a report.\n\nFollow-ups part');
    expect(composeInstructions(context({ tools: [...READ_TOOLS, 'build_chart'], sections }))).toContain('Table rules.\n\nFollow-ups part');
  });

  it('leaves out a part whose resolved text is empty', () => {
    const prompt = composeInstructions(context({ sections: testSections({ example: '', catalog: '', rules: '' }) }));

    expect(prompt).not.toContain('Example part.');
    expect(prompt).not.toContain('Rules part.');
    expect(prompt).not.toContain(CATALOG);
    expect(prompt).toContain('Identity for role manager.\nDecides stage MANAGER.\n\nInvestigation part.\n\nFormatting part');
  });

  it('accepts the 8 resolved sections up to 8000 characters in the role policy', () => {
    const sections = testSections({ rules: 'r'.repeat(8000), 'follow-ups': '' });

    expect(rolePolicySchema.parse({ ...policy, sections }).sections).toEqual(sections);
  });

  it.each([
    ['no sections', undefined],
    ['a missing section', Object.fromEntries(Object.entries(TEST_SECTIONS).filter(([key]) => key !== 'example'))],
    ['an unknown section', { ...TEST_SECTIONS, tone: 'Be friendly' }],
    ['a section over 8000 characters', testSections({ rules: 'r'.repeat(8001) })],
    ['a non text section', { ...TEST_SECTIONS, rules: 3 }],
  ])('rejects %s in the role policy', (_case, sections) => {
    expect(rolePolicySchema.safeParse({ ...policy, sections }).success).toBe(false);
  });

  it('renders one compact line per view with column names and short types', () => {
    expect(renderViewCatalog([
      { name: 'obligations', comment: 'ignored', columns: [{ name: 'id', type: 'uuid' }, { name: 'due_at', type: 'timestamp with time zone', comment: 'ignored' }] },
      { name: 'people', columns: [{ name: 'name', type: 'character varying(64)' }, { name: 'score', type: 'double precision' }] },
    ])).toBe('analytics.obligations: id uuid, due_at timestamptz\nanalytics.people: name varchar(64), score float8');
  });
});
