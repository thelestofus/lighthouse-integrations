import { Injectable } from '@nestjs/common';
import { parse, toSql } from 'pgsql-ast-parser';
import { ALLOWED_ROOT_STATEMENTS } from './allowed-sql.js';
import { AstInspector } from './ast-inspector.js';

export type ValidatedSql = string & { readonly __validated: unique symbol };

export type SqlValidation =
  | { readonly valid: true; readonly sql: ValidatedSql; readonly views: string[] }
  | { readonly valid: false; readonly reasons: string[] };

@Injectable()
export class SqlGuard {
  validate(sql: string): SqlValidation {
    try {
      return this.check(sql);
    } catch {
      return this.rejected('Statement is not valid supported SQL');
    }
  }

  private check(sql: string): SqlValidation {
    const statements = parse(sql);
    const [statement] = statements;
    if (statements.length !== 1 || statement === undefined) {
      return this.rejected('Exactly one statement is required');
    }
    if (!ALLOWED_ROOT_STATEMENTS.has(statement.type)) {
      return this.rejected('Only SELECT statements are allowed');
    }
    const inspector = new AstInspector();
    const reasons = inspector.inspect(statement);
    return reasons.length === 0
      ? { valid: true, sql: toSql.statement(statement) as ValidatedSql, views: inspector.referencedViews }
      : { valid: false, reasons };
  }

  private rejected(reason: string): SqlValidation {
    return { valid: false, reasons: [reason] };
  }
}
