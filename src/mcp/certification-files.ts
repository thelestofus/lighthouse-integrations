import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CERTIFICATE_READING } from '../insights/insight-kinds.js';
import { ActionRunner, ID_PATTERN, literal, rejected, type Row } from './action-runner.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

export const certificationIds = z.array(z.string().regex(ID_PATTERN)).min(1).max(10);
const FILE_TIMEOUT_MS = 30000;
const PARALLEL_READS = 2;
type Reading = z.infer<typeof CERTIFICATE_READING.result>;
const fields = ['name', 'issuer', 'person', 'obtained', 'expires'] as const;

function normalized(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
}

function compare(row: Row, document: Reading) {
  const missing = fields.filter((field) => !document[field]?.trim());
  const mismatches = fields.filter((field) => {
    const value = document[field];
    const registered = row[field];
    if (!value?.trim()) return false;
    if (typeof registered !== 'string') return true;
    if (field === 'obtained' || field === 'expires') return value !== registered;
    return !normalized(value) || normalized(value) !== normalized(registered);
  });
  const status = missing.length === fields.length ? 'no_fields_read' : missing.length || mismatches.length ? 'needs_review' : 'fields_match';
  return { id: row.id, status, missing, mismatches };
}

@Injectable()
export class CertificationFiles {
  constructor(private readonly runner: ActionRunner) {}

  review(session: InvestigationSession, ids: string[]): Promise<ToolResult> {
    return this.runner.run(session, 'review_certification_files', async (token) => {
      if (!certificationIds.safeParse(ids).success) return rejected('Provide 1 to 10 certification IDs');
      const unique = [...new Set(ids)];
      const rows = await this.runner.lookup(session, `select id, name, issuer, person_name as person, obtained_on::text as obtained,
        expires_on::text as expires, has_evidence_file, has_evidence_reference, source_ref
        from analytics.certifications where id in (${unique.map(literal).join(',')})`);
      session.returnedEvidence.record(['certifications'], rows);
      const byId = new Map(rows.map((row) => [row.id, row]));
      const results = [];
      for (let i = 0; i < unique.length; i += PARALLEL_READS) {
        if (!session.isOpen) return rejected('The investigation is closed');
        const batch = unique.slice(i, i + PARALLEL_READS);
        results.push(...await Promise.all(batch.map((id) => this.check(token, id, byId.get(id)))));
      }
      return { outcome: 'success', count: results.length, payload: { fields, results } };
    });
  }

  private async check(token: string, id: string, row?: Row) {
    if (!row) return { id, status: 'unavailable' };
    if (row.has_evidence_file !== true) return { id, status: row.has_evidence_reference ? 'reference_only' : 'no_evidence' };
    const path = `/api/learning/certifications/${encodeURIComponent(id)}/document-reading?language=en`;
    const result = await this.runner.read(path, token, FILE_TIMEOUT_MS).catch(() => undefined);
    if (result?.body.type === 'https://lighthouse.local/problems/evidence-missing') return { id, status: 'file_missing_from_storage' };
    if (result?.body.type === 'https://lighthouse.local/problems/evidence-corrupted') return { id, status: 'checksum_mismatch' };
    if (result?.outcome !== 'success') return { id, status: 'reading_unavailable' };
    const document = CERTIFICATE_READING.result.safeParse(result.data);
    return document.success ? compare(row, document.data) : { id, status: 'reading_unavailable' };
  }
}
