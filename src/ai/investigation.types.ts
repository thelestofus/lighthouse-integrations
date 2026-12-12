import type { InvestigationSession, ToolCallRecord } from '../mcp/investigation-session.js';

export type InvestigationMode = 'model' | 'deterministic';

export interface EvidenceRef {
  readonly label: string;
  readonly view: string;
  readonly rowIds: string[];
  readonly sourceRefs: string[];
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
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
  readonly answer: string;
  readonly evidence: EvidenceRef[];
  readonly usage: TokenUsage | null;
  readonly followUps?: readonly string[];
  readonly proposal?: Proposal;
  readonly refused?: boolean;
}

export interface ConversationTurn {
  readonly question: string;
  readonly answer: string;
}

export interface AnswerContext {
  readonly question: string;
  readonly history: readonly ConversationTurn[];
  readonly session: InvestigationSession;
  readonly bearer: string;
  readonly signal: AbortSignal;
}

export interface InvestigationAnswerer {
  readonly mode: InvestigationMode;
  answer(context: AnswerContext): Promise<Answer>;
}

export interface InvestigationResponse {
  readonly investigationId: string;
  readonly mode: InvestigationMode;
  readonly answer: string;
  readonly evidence: EvidenceRef[];
  readonly dataAsOf: string | null;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly usage: TokenUsage | null;
  readonly followUps?: readonly string[];
  readonly proposal?: Proposal;
}
