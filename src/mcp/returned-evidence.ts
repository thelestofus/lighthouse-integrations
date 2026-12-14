import type { EvidenceRef } from '../ai/investigation.types.js';
import { ANALYTICS_SCHEMA } from './allowed-sql.js';

type Row = Record<string, unknown>;
type SourcesById = Map<string, Set<string>>;

const VIEW_PREFIX = `${ANALYTICS_SCHEMA}.`;

export class ReturnedEvidence {
  private readonly byView = new Map<string, SourcesById>();

  record(views: readonly string[], rows: readonly Row[]): void {
    for (const view of views) {
      const returned = this.byView.get(view) ?? new Map<string, Set<string>>();
      this.byView.set(view, returned);
      for (const row of rows) {
        if (row.id == null) continue;
        const id = String(row.id);
        const sources = returned.get(id) ?? new Set<string>();
        if (row.source_ref != null) sources.add(String(row.source_ref));
        returned.set(id, sources);
      }
    }
  }

  confirm(items: readonly EvidenceRef[]): EvidenceRef[] {
    return items.flatMap((item) => {
      const view = item.view.startsWith(VIEW_PREFIX) ? item.view.slice(VIEW_PREFIX.length) : item.view;
      const returned = this.byView.get(view);
      if (returned === undefined) return [];
      const rowIds = item.rowIds.filter((id) => returned.has(id));
      if (rowIds.length === 0) return [];
      const sources = new Set<string>();
      for (const id of rowIds) {
        for (const ref of returned.get(id) ?? []) sources.add(ref);
      }
      const sourceRefs = item.sourceRefs.length === 0 ? [...sources] : item.sourceRefs.filter((ref) => sources.has(ref));
      return [{ ...item, view, rowIds, sourceRefs }];
    });
  }
}
