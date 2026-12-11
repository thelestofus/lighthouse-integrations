import type { EvidenceRef } from '../ai/investigation.types.js';

type Row = Record<string, unknown>;

interface ReturnedValues {
  readonly ids: Set<string>;
  readonly sourceRefs: Set<string>;
}

export class ReturnedEvidence {
  private readonly byView = new Map<string, ReturnedValues>();

  record(views: readonly string[], rows: readonly Row[]): void {
    for (const view of views) {
      const returned = this.valuesOf(view);
      for (const row of rows) {
        if (row.id !== undefined && row.id !== null) returned.ids.add(String(row.id));
        if (row.source_ref !== undefined && row.source_ref !== null) returned.sourceRefs.add(String(row.source_ref));
      }
    }
  }

  confirm(items: readonly EvidenceRef[]): EvidenceRef[] {
    return items.flatMap((item) => {
      const returned = this.byView.get(item.view);
      if (returned === undefined) return [];
      const rowIds = item.rowIds.filter((id) => returned.ids.has(id));
      if (rowIds.length === 0) return [];
      return [{ ...item, rowIds, sourceRefs: item.sourceRefs.filter((ref) => returned.sourceRefs.has(ref)) }];
    });
  }

  private valuesOf(view: string): ReturnedValues {
    const existing = this.byView.get(view);
    if (existing !== undefined) return existing;
    const created = { ids: new Set<string>(), sourceRefs: new Set<string>() };
    this.byView.set(view, created);
    return created;
  }
}
