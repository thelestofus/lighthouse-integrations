import { CHART_TOOL } from '../../mcp/charts/chart-spec.js';
import type { Role } from '../../platform/auth/user-context.js';
import { REPORT_TOOL } from '../../reports/report-tool.js';
import { decisionStageOf } from '../decision-stage.js';
import { PROMPT_SECTIONS, type PromptSection, type SectionCondition } from './prompt-sections.js';
import type { PromptSections } from './section-keys.js';

export const MAX_TABLE_ROWS = 10;

const VARIABLE = /\{\{(\w+)\}\}/g;

export interface InstructionContext {
  readonly role: Role;
  readonly tools: readonly string[];
  readonly actionTools: readonly string[];
  readonly catalog: string;
  readonly sections: PromptSections;
}

type Variables = ReadonlyMap<string, string | undefined>;

function variablesOf(context: InstructionContext): Variables {
  return new Map([
    ['role', context.role],
    ['decisionStage', decisionStageOf(context.role)],
    ['actionTools', context.actionTools.length > 0 ? context.actionTools.join(', ') : undefined],
    ['maxTableRows', String(MAX_TABLE_ROWS)],
    ['chartTool', context.tools.includes(CHART_TOOL) ? CHART_TOOL : undefined],
    ['reportTool', context.tools.includes(REPORT_TOOL) ? REPORT_TOOL : undefined],
  ]);
}

function applies(condition: SectionCondition, context: InstructionContext): boolean {
  switch (condition) {
    case 'always':
      return true;
    case 'action_tools':
      return context.actionTools.length > 0;
    case 'run_sql':
      return context.tools.includes('run_sql');
  }
}

function lacksValue(line: string, variables: Variables): boolean {
  return [...line.matchAll(VARIABLE)].some(([, name]) => variables.has(name ?? '') && variables.get(name ?? '') === undefined);
}

export function substituteVariables(text: string, variables: Variables): string {
  return text
    .split('\n')
    .filter((line) => !lacksValue(line, variables))
    .map((line) => line.replace(VARIABLE, (match, name: string) => variables.get(name) ?? match))
    .join('\n')
    .trim();
}

function sectionText(section: PromptSection, context: InstructionContext, variables: Variables): string {
  const text = substituteVariables(context.sections[section.key], variables);
  if (section.key !== 'catalog' || text.length === 0) return text;
  return context.catalog.length === 0 ? '' : `${text}\n${context.catalog}`;
}

export function composeInstructions(context: InstructionContext): string {
  const variables = variablesOf(context);
  return PROMPT_SECTIONS.filter((section) => applies(section.condition, context))
    .map((section) => sectionText(section, context, variables))
    .filter((text) => text.length > 0)
    .join('\n\n');
}
