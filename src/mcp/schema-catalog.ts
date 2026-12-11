import { Injectable } from '@nestjs/common';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { ANALYTICS_SCHEMA } from './allowed-sql.js';
import type { PoolClient } from 'pg';
import { McpDatabase } from './mcp-database.js';

export interface ColumnDescription {
  readonly name: string;
  readonly type: string;
  readonly comment?: string;
}

export interface ViewDescription {
  readonly name: string;
  readonly comment?: string;
  readonly columns: ColumnDescription[];
}

interface CatalogRow {
  view_name: string;
  view_comment: string | null;
  column_name: string;
  column_type: string;
  column_comment: string | null;
}

const STATEMENT_TIMEOUT = '5s';

const CATALOG_QUERY = `
  select c.relname as view_name,
         obj_description(c.oid, 'pg_class') as view_comment,
         a.attname as column_name,
         format_type(a.atttypid, a.atttypmod) as column_type,
         col_description(c.oid, a.attnum) as column_comment
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  where n.nspname = '${ANALYTICS_SCHEMA}'
    and c.relkind = 'v'
    and has_table_privilege(c.oid, 'select')
    and ($1::text is null or c.relname = $1)
  order by c.relname, a.attnum`;

@Injectable()
export class SchemaCatalog {
  constructor(
    private readonly database: McpDatabase,
    private readonly logger: StructuredLogger,
  ) {}

  async listViews(): Promise<ViewDescription[]> {
    return this.load(null);
  }

  async describeView(name: string): Promise<ViewDescription | undefined> {
    const [view] = await this.load(name);
    return view;
  }

  private async load(viewName: string | null): Promise<ViewDescription[]> {
    const elapsedMs = startStopwatch();
    const rows = await this.readRows(viewName);
    const views = this.group(rows);
    this.logger.info('catalog read', {
      operation: 'mcp.catalog',
      outcome: 'success',
      durationMs: elapsedMs(),
      count: views.length,
    });
    return views;
  }

  private async readRows(viewName: string | null): Promise<CatalogRow[]> {
    const client = await this.database.pool.connect();
    try {
      return await this.queryReadOnly(client, viewName);
    } finally {
      client.release();
    }
  }

  private async queryReadOnly(client: PoolClient, viewName: string | null): Promise<CatalogRow[]> {
    await client.query('BEGIN READ ONLY');
    try {
      await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
      const { rows } = await client.query<CatalogRow>(CATALOG_QUERY, [viewName]);
      return rows;
    } finally {
      await client.query('ROLLBACK');
    }
  }

  private group(rows: CatalogRow[]): ViewDescription[] {
    const views = new Map<string, { name: string; comment?: string; columns: ColumnDescription[] }>();
    for (const row of rows) {
      const view = views.get(row.view_name) ?? {
        name: row.view_name,
        ...(row.view_comment === null ? {} : { comment: row.view_comment }),
        columns: [],
      };
      view.columns.push({
        name: row.column_name,
        type: row.column_type,
        ...(row.column_comment === null ? {} : { comment: row.column_comment }),
      });
      views.set(row.view_name, view);
    }
    return [...views.values()];
  }
}
