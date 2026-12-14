import { describe, expect, it } from 'vitest';
import { ReturnedEvidence } from '../../src/mcp/returned-evidence.js';

describe('evidence from scoped rows', () => {
  it('resolves sources for just the cited rows and normalizes the analytics schema', () => {
    const evidence = new ReturnedEvidence();
    const ref = { label: 'Requests', view: 'analytics.training_requests', rowIds: ['2', '3'], sourceRefs: [] };
    evidence.record(['training_requests'], [{ id: 1, source_ref: 'a' }, { id: 2, source_ref: 'b' }]);
    evidence.record(['training_requests'], [{ id: 2, source_ref: 'b' }, { id: 2, source_ref: 'c' }]);
    evidence.record(['people'], [{ id: 2, source_ref: 'other' }]);
    expect(evidence.confirm([ref])).toEqual([{ ...ref, view: 'training_requests', rowIds: ['2'], sourceRefs: ['b', 'c'] }]);
    expect(evidence.confirm([{ ...ref, view: 'other.training_requests' }])).toEqual([]);
    expect(new ReturnedEvidence().confirm([ref])).toEqual([]);
  });

  it('keeps explicit sources only when they belong to the cited ids', () => {
    const evidence = new ReturnedEvidence();
    evidence.record(['people'], [{ id: 1, source_ref: 'a' }, { id: 2, source_ref: 'b' }]);
    const ref = { label: 'People', view: 'people', rowIds: ['1'], sourceRefs: ['a', 'b', 'invented'] };
    expect(evidence.confirm([ref])).toEqual([{ ...ref, sourceRefs: ['a'] }]);
  });
});
