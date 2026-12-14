export type LogFieldValue = string | number | boolean | undefined;

export type LogFields = Record<string, LogFieldValue>;

export const ALLOWED_LOG_FIELDS: ReadonlySet<string> = new Set([
  'correlationId',
  'operation',
  'outcome',
  'durationMs',
  'promptMs',
  'firstToolMs',
  'count',
  'truncated',
  'method',
  'route',
  'status',
  'errorClass',
  'dependency',
  'reason',
  'tool',
  'mode',
  'model',
  'toolCalls',
  'droppedEvidence',
  'tier',
  'effort',
  'fastMode',
  'inputTokens',
  'cachedInputTokens',
  'outputTokens',
  'reasoningOutputTokens',
  'investigationId',
  'language',
  'sizeBytes',
  'inputCharacters',
  'optionCount',
  'action',
  'kind',
  'attempts',
  'report',
  'chart',
]);

const EMAIL_PATTERN = /[^\s@"'<>]+@[^\s@"'<>]+/g;
const BEARER_PATTERN = /\bBearer\s+\S+/gi;
const JWT_PATTERN = /\beyJ[\w-]*\.[\w-]+\.[\w-]*/g;

export const REDACTED = '[redacted]';

export function scrubValue(value: LogFieldValue): LogFieldValue {
  return typeof value === 'string'
    ? value.replace(BEARER_PATTERN, REDACTED).replace(JWT_PATTERN, REDACTED).replace(EMAIL_PATTERN, REDACTED)
    : value;
}

export function allowedFields(fields: LogFields): LogFields {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([key, value]) => ALLOWED_LOG_FIELDS.has(key) && value !== undefined)
      .map(([key, value]) => [key, scrubValue(value)]),
  );
}
