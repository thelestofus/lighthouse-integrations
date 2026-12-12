import { Inject, Injectable } from '@nestjs/common';
import type { Role, UserContext } from '../platform/auth/user-context.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';
import { ScopedQueryExecutor } from './scoped-query-executor.js';
import { SqlGuard } from './sql-guard.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const TERMS_QUERY =
  "select 'unit' as kind, business_unit as term from analytics.business_unit_people group by business_unit union all select 'provider' as kind, provider as term from analytics.courses where provider is not null group by provider";

export interface DomainTerms {
  readonly businessUnits: readonly string[];
  readonly providers: readonly string[];
}

export const NO_TERMS: DomainTerms = { businessUnits: [], providers: [] };

export function allTerms(terms: DomainTerms): string[] {
  return [...terms.businessUnits, ...terms.providers];
}

function termsOfKind(rows: Record<string, unknown>[], kind: string): string[] {
  return rows
    .filter((row) => row.kind === kind && typeof row.term === 'string' && row.term.length > 0)
    .map((row) => String(row.term))
    .sort((a, b) => a.localeCompare(b));
}

@Injectable()
export class DomainVocabulary {
  private readonly cache = new Map<Role, { readonly terms: Promise<DomainTerms>; readonly expiresAt: number }>();

  constructor(
    private readonly guard: SqlGuard,
    private readonly executor: ScopedQueryExecutor,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly logger: StructuredLogger,
  ) {}

  termsFor(user: UserContext): Promise<DomainTerms> {
    const now = this.clock.now().getTime();
    const cached = this.cache.get(user.role);
    if (cached !== undefined && cached.expiresAt > now) return cached.terms;
    const entry = { terms: this.load(user), expiresAt: now + CACHE_TTL_MS };
    this.cache.set(user.role, entry);
    void entry.terms.then((terms) => {
      if (terms === NO_TERMS && this.cache.get(user.role) === entry) this.cache.delete(user.role);
    });
    return entry.terms;
  }

  private async load(user: UserContext): Promise<DomainTerms> {
    const { scenarioId: _scenarioId, ...baseline } = user;
    try {
      const validation = this.guard.validate(TERMS_QUERY);
      if (!validation.valid) throw new Error('The domain vocabulary query was rejected');
      const { rows } = await this.executor.run(baseline, validation.sql);
      return { businessUnits: termsOfKind(rows, 'unit'), providers: termsOfKind(rows, 'provider') };
    } catch (error) {
      this.logger.warn('domain vocabulary unavailable', {
        operation: 'vocabulary.load',
        outcome: 'failed',
        errorClass: error instanceof Error ? error.constructor.name : typeof error,
      });
      return NO_TERMS;
    }
  }
}
