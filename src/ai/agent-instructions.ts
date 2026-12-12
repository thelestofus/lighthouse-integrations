export const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          view: { type: 'string' },
          rowIds: { type: 'array', items: { type: 'string' } },
          sourceRefs: { type: 'array', items: { type: 'string' } },
        },
        required: ['label', 'view', 'rowIds', 'sourceRefs'],
        additionalProperties: false,
      },
    },
    followUps: { type: 'array', items: { type: 'string' } },
  },
  required: ['answer', 'evidence', 'followUps'],
  additionalProperties: false,
} as const;
