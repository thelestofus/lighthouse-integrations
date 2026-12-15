import { asksForPresentation } from '../prompts/presentation.js';
import type { UserContext } from '../../platform/auth/user-context.js';
import { answerableIntent } from '../deterministic/answerable-intent.js';
import { Question } from '../deterministic/question.js';
import type { ConversationTurn, RouteTier } from '../investigation.types.js';
import type { RolePolicy } from '../role-policy.js';

export const MAX_ROUTINE_HISTORY_TURNS = 4;
export const MAX_LIGHT_QUESTION_WORDS = 12;
export const MANY_DIMENSIONS = 3;

export interface RouteInput {
  readonly question: string;
  readonly history: readonly ConversationTurn[];
  readonly user: UserContext;
  readonly policy: RolePolicy | undefined;
  readonly actionTools: readonly string[];
  readonly today: Date;
  readonly modelAvailable: boolean;
}

export interface RouteDecision {
  readonly tier: RouteTier;
  readonly reasons: readonly string[];
}

interface Vocabulary {
  readonly words?: readonly string[];
  readonly stems?: readonly string[];
  readonly phrases?: readonly string[];
}

const ACTION: Vocabulary = {
  words: [
    'approve', 'reject', 'validate', 'enrol', 'enroll', 'remind', 'accept',
    'aprova', 'aprove', 'aprovar', 'aprovem', 'rejeita', 'rejeite', 'rejeitar', 'recusa', 'recuse', 'recusar',
    'valida', 'valide', 'validar', 'inscreve', 'inscreva', 'inscrever', 'matricula', 'matricule', 'matricular',
    'lembra', 'lembre', 'lembrar', 'aceita', 'aceite', 'aceitar',
    'assign', 'atribui', 'atribua', 'atribuir', 'deactivate', 'desativa', 'desative', 'desativar',
    'edit', 'edita', 'edite', 'editar', 'update', 'atualiza', 'atualize', 'atualizar',
    'create', 'cria', 'crie', 'criar', 'register', 'regista', 'registe', 'registra', 'registre', 'registar', 'registrar',
    'mark', 'marca', 'marque', 'marcar',
  ],
  stems: ['reminder', 'lembrete', 'approver', 'aprovador'],
  phrases: ['as read', 'como lida', 'como lidas', 'como lido', 'como lidos', 'set the price', 'change the price', 'muda o preco', 'mude o preco', 'mudar o preco', 'altera o preco', 'altere o preco', 'alterar o preco', 'request training', 'pedir formacao', 'pedir treinamento'],
};
const COMPARISON: Vocabulary = { words: ['vs', 'versus'], stems: ['compar', 'contrast'], phrases: ['em relacao a', 'relative to'] };
const CAUSE: Vocabulary = { words: ['why'], stems: ['caus', 'motiv', 'explain', 'explic', 'expliq'], phrases: ['por que', 'how come'] };
const TREND: Vocabulary = { stems: ['trend', 'tendenc', 'evolu', 'grow', 'cresc', 'declin'], phrases: ['over time', 'ao longo'] };
const VISUAL: Vocabulary = { words: ['kpi', 'kpis'], stems: ['chart', 'graph', 'grafic', 'report', 'relator', 'dashboard', 'plot', 'visualiz', 'diagram', 'painel'] };
const GROUPING: Vocabulary = { words: ['by', 'per', 'por', 'each', 'cada'], stems: ['breakdown', 'split', 'group', 'agrup', 'distribu', 'rank'] };
const FACT: Vocabulary = {
  words: ['quantos', 'quantas', 'quanto', 'qual', 'quando', 'when', 'total', 'count', 'tenho'],
  phrases: ['how many', 'how much', 'what is', 'do i have', 'is there', 'existe'],
};
const DIMENSIONS: readonly Vocabulary[] = [
  { words: ['bu', 'bus'], stems: ['unidade'], phrases: ['business unit'] },
  { stems: ['stage', 'etapa', 'fase'] },
  { stems: ['state', 'status', 'estado', 'situac'] },
  { stems: ['course', 'curso'] },
  { stems: ['person', 'people', 'pessoa', 'employee', 'colaborador', 'funcionari'] },
  { stems: ['manager', 'gestor', 'team', 'equipe'] },
  { words: ['paid', 'pago', 'pagos', 'paga', 'pagas', 'free'], stems: ['gratuit', 'cost', 'custo', 'price', 'preco'] },
  { words: ['mes', 'meses', 'ano', 'anos', 'month', 'months', 'year', 'years'], stems: ['week', 'semana', 'quarter', 'trimestr'] },
];

function mentions(question: Question, vocabulary: Vocabulary): boolean {
  return (
    question.hasWord(...(vocabulary.words ?? [])) ||
    question.hasStem(...(vocabulary.stems ?? [])) ||
    question.hasPhrase(...(vocabulary.phrases ?? []))
  );
}

function wordCount(question: Question): number {
  return question.text.split(/[^a-z0-9]+/).filter((word) => word.length > 0).length;
}

function deepReasons(question: Question, dimensions: number, input: RouteInput): string[] {
  return [
    ...(mentions(question, ACTION) ? ['action_request'] : []),
    ...(mentions(question, COMPARISON) ? ['comparison'] : []),
    ...(mentions(question, CAUSE) ? ['cause'] : []),
    ...(mentions(question, TREND) ? ['trend'] : []),
    ...(mentions(question, VISUAL) || asksForPresentation(question) ? ['chart_request'] : []),
    ...(dimensions >= MANY_DIMENSIONS ? ['many_dimensions'] : []),
    ...(input.history.length > MAX_ROUTINE_HISTORY_TURNS ? ['long_history'] : []),
  ];
}

function blocksDeterministic(reason: string, input: RouteInput): boolean {
  if (reason === 'long_history') return false;
  return reason !== 'action_request' || input.actionTools.length > 0;
}

function lightOrStandard(question: Question, dimensions: number): RouteDecision {
  const reasons = [
    ...(wordCount(question) > MAX_LIGHT_QUESTION_WORDS ? ['long_question'] : []),
    ...(mentions(question, FACT) ? [] : ['open_question']),
    ...(mentions(question, GROUPING) ? ['breakdown'] : []),
    ...(dimensions > 1 ? ['several_dimensions'] : []),
  ];
  return reasons.length === 0 ? { tier: 'light', reasons: ['short_fact'] } : { tier: 'standard', reasons };
}

export function routeQuestion(input: RouteInput): RouteDecision {
  const question = new Question(input.question);
  const dimensions = DIMENSIONS.filter((vocabulary) => mentions(question, vocabulary)).length;
  const deep = deepReasons(question, dimensions, input);
  const known = !input.modelAvailable && answerableIntent(input.user, input.question, input.today, input.policy) !== undefined;
  if (known && !deep.some((reason) => blocksDeterministic(reason, input))) return { tier: 'deterministic', reasons: ['known_intent'] };
  if (deep.length > 0) return { tier: 'deep', reasons: deep };
  return lightOrStandard(question, dimensions);
}
