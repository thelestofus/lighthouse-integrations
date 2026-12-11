import { Injectable } from '@nestjs/common';
import { ScopedQueryExecutor } from '../mcp/scoped-query-executor.js';
import { SqlGuard } from '../mcp/sql-guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { queries } from './deterministic/queries.js';

@Injectable()
export class DataFreshness {
  constructor(
    private readonly guard: SqlGuard,
    private readonly executor: ScopedQueryExecutor,
  ) {}

  async read(user: UserContext): Promise<string | null> {
    const validation = this.guard.validate(queries.dataFreshness);
    if (!validation.valid) return null;
    try {
      const { rows } = await this.executor.run(user, validation.sql);
      const value = rows[0]?.data_as_of;
      return value instanceof Date ? value.toISOString() : null;
    } catch {
      return null;
    }
  }
}
