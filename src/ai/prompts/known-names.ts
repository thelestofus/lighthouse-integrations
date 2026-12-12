import type { DomainTerms } from '../../mcp/domain-vocabulary.js';

export function renderKnownNames(terms: DomainTerms): string {
  const lines = [
    ...(terms.businessUnits.length > 0
      ? [`Business unit names (business_unit_people.business_unit, business_unit_compliance.bu): ${terms.businessUnits.join(', ')}`]
      : []),
    ...(terms.providers.length > 0 ? [`Course providers (courses.provider): ${terms.providers.join(', ')}`] : []),
  ];
  if (lines.length === 0) return '';
  return [
    ...lines,
    'The question may misspell these names or carry a voice transcription error: filter with the closest name of this list, say which name you used, and ask which one was meant when two names are as close.',
  ].join('\n');
}
