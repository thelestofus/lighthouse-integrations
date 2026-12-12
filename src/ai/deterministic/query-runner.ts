import type { InvestigationSession } from '../../mcp/investigation-session.js';
import type { InvestigationTools } from '../../mcp/investigation-tools.js';
import type { UserContext } from '../../platform/auth/user-context.js';
import type { EvidenceRef } from '../investigation.types.js';

export type Row = Record<string, unknown>;

export class ToolQueryError extends Error {
  constructor(outcome: string) {
    super(`The tool query ended with outcome ${outcome}`);
  }
}

export class InvestigationAbortedError extends Error {
  constructor() {
    super('The investigation was aborted');
  }
}

export function text(row: Row, column: string): string {
  return String(row[column] ?? '');
}

export function evidenceOf(label: string, view: string, rows: Row[]): EvidenceRef {
  const sourceRefs = rows.map((row) => text(row, 'source_ref')).filter((ref) => ref.length > 0);
  return {
    label,
    view,
    rowIds: rows.map((row) => text(row, 'id')),
    sourceRefs: [...new Set(sourceRefs)],
  };
}

export interface RowReader {
  rows(sql: string): Promise<Row[]>;
}

export class QueryRunner implements RowReader {
  constructor(
    private readonly tools: InvestigationTools,
    private readonly session: InvestigationSession,
    private readonly signal: AbortSignal,
    private readonly user: UserContext = session.user,
  ) {}

  async rows(sql: string): Promise<Row[]> {
    if (this.signal.aborted) throw new InvestigationAbortedError();
    const result = await this.tools.runSql(this.session, sql, this.user);
    if (result.outcome !== 'success') throw new ToolQueryError(result.outcome);
    return result.payload.rows as Row[];
  }
}
