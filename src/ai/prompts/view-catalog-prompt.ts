import { Inject, Injectable } from '@nestjs/common';
import { ANALYTICS_SCHEMA } from '../../mcp/allowed-sql.js';
import { SchemaCatalog, type ViewDescription } from '../../mcp/schema-catalog.js';
import { CLOCK, type Clock } from '../../platform/time/clock.js';

const CACHE_TTL_MS = 5 * 60 * 1000;

const SHORT_TYPES: readonly (readonly [string, string])[] = [
  ['timestamp with time zone', 'timestamptz'],
  ['timestamp without time zone', 'timestamp'],
  ['character varying', 'varchar'],
  ['double precision', 'float8'],
];

function shortType(type: string): string {
  const match = SHORT_TYPES.find(([long]) => type.startsWith(long));
  return match === undefined ? type : `${match[1]}${type.slice(match[0].length)}`;
}

export function renderViewCatalog(views: readonly ViewDescription[]): string {
  return views
    .map((view) => `${ANALYTICS_SCHEMA}.${view.name}: ${view.columns.map((column) => `${column.name} ${shortType(column.type)}`).join(', ')}`)
    .join('\n');
}

@Injectable()
export class ViewCatalogPrompt {
  private cached: { readonly text: Promise<string>; readonly expiresAt: number } | undefined;

  constructor(
    private readonly catalog: SchemaCatalog,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  render(): Promise<string> {
    const now = this.clock.now().getTime();
    if (this.cached !== undefined && this.cached.expiresAt > now) return this.cached.text;
    const text = this.catalog.listViews().then(renderViewCatalog);
    const entry = { text, expiresAt: now + CACHE_TTL_MS };
    this.cached = entry;
    text.catch(() => {
      if (this.cached === entry) this.cached = undefined;
    });
    return text;
  }
}
