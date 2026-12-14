import type { Chart } from '../mcp/charts/chart-spec.js';
import type { IfcamSyncReport } from '../mcp/ifcam-tools.js';
import type { InvestigationSession, ToolCallRecord } from '../mcp/investigation-session.js';
import type { ModelTier, ReasoningEffort } from '../platform/config/model-routes.js';
import type { ActionToolName } from './role-policy.js';

export type InvestigationMode = 'model' | 'deterministic';

export interface EvidenceRef {
  readonly label: string;
  readonly view: string;
  readonly rowIds: string[];
  readonly sourceRefs: string[];
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  readonly reasoningOutputTokens: number;
}

export type RouteTier = 'deterministic' | ModelTier;

export interface InvestigationRoute {
  readonly tier: RouteTier;
  readonly model: string | null;
  readonly effort: ReasoningEffort | null;
  readonly reasons: readonly string[];
}

export interface ModelSelection {
  readonly model: string;
  readonly effort?: ReasoningEffort;
}

export interface ReminderCourse {
  readonly obligationId: string;
  readonly courseId: string;
  readonly title: string;
  readonly deadline: string;
  readonly state: string;
  readonly version: number;
}

export interface ReminderRecipient {
  readonly personId: string;
  readonly displayName: string;
  readonly courses: ReminderCourse[];
}

export interface ReminderProposal {
  readonly type: 'REMINDER';
  readonly dueBy: string;
  readonly recipients: ReminderRecipient[];
  readonly message: string;
}

export interface RecommendationTarget {
  readonly assignmentId: string;
  readonly courseId: string;
  readonly title: string;
  readonly recommendedBy: string;
  readonly version: number;
}

export interface AcceptRecommendationsProposal {
  readonly type: 'ACCEPT_RECOMMENDATIONS';
  readonly assignments: RecommendationTarget[];
}

export interface CertificationReviewProposal {
  readonly type: 'CERTIFICATION_REVIEW';
  readonly certificationId: string;
  readonly version: number | null;
  readonly findings: string[];
  readonly canValidate: boolean;
}

export interface PaidRequestReviewProposal {
  readonly type: 'PAID_REQUEST_REVIEW';
  readonly requestId: string;
  readonly version: number | null;
  readonly stage: string | null;
  readonly costEur: number | null;
  readonly findings: string[];
  readonly canDecide: boolean;
}

export type DecisionStage = 'MANAGER' | 'TRAINING' | 'FINANCE';

export interface RequestDecisionTarget {
  readonly requestId: string;
  readonly personName: string;
  readonly courseTitle: string;
  readonly costEur: number;
  readonly stage: string;
  readonly version: number;
}

export interface RequestDecisionsProposal {
  readonly type: 'REQUEST_DECISIONS';
  readonly stage: DecisionStage;
  readonly requests: RequestDecisionTarget[];
}

export type Proposal =
  | ReminderProposal
  | AcceptRecommendationsProposal
  | CertificationReviewProposal
  | PaidRequestReviewProposal
  | RequestDecisionsProposal;

export interface Answer {
  readonly speech?: string;
  readonly answer: string;
  readonly evidence: EvidenceRef[];
  readonly usage: TokenUsage | null;
  readonly charts?: readonly Chart[];
  readonly followUps?: readonly string[];
  readonly proposal?: Proposal;
  readonly refused?: boolean;
}

export interface ConversationTurn {
  readonly question: string;
  readonly answer: string;
}

export interface PreviewQuery {
  readonly view: string;
  readonly scope: string;
  readonly sql: string;
  readonly limit: number;
}

export interface AnswerContext {
  readonly onSpeech?: (delta: string) => void;
  readonly onText?: (delta: string) => void;
  readonly preview?: PreviewQuery;
  readonly question: string;
  readonly history: readonly ConversationTurn[];
  readonly session: InvestigationSession;
  readonly bearer: string;
  readonly signal: AbortSignal;
  readonly actionTools: readonly ActionToolName[];
  readonly model?: ModelSelection;
}

export interface InvestigationAnswerer {
  readonly mode: InvestigationMode;
  answer(context: AnswerContext): Promise<Answer>;
}

export interface InvestigationResponse {
  readonly speech?: string;
  readonly ifcamSync?: IfcamSyncReport;
  readonly investigationId: string;
  readonly mode: InvestigationMode;
  readonly answer: string;
  readonly evidence: EvidenceRef[];
  readonly dataAsOf: string | null;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly usage: TokenUsage | null;
  readonly route?: InvestigationRoute;
  readonly charts?: readonly Chart[];
  readonly followUps?: readonly string[];
  readonly proposal?: Proposal;
}
