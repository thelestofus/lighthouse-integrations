import { describe, expect, it } from 'vitest';
import { TrainingHandlers } from '../../src/ai/deterministic/training-handlers.js';
import { messagesFor } from '../../src/ai/deterministic/messages.js';

const NO_ROWS = { rows: async () => [] };

describe('TrainingHandlers', () => {
  it('says the IFCAM synchronization is unavailable instead of inventing figures', async () => {
    const english = await new TrainingHandlers(NO_ROWS, messagesFor('en')).handle({ name: 'IFCAM_LAST_SYNC' });
    const portuguese = await new TrainingHandlers(NO_ROWS, messagesFor('pt')).handle({ name: 'IFCAM_LAST_SYNC' });

    expect(english).toEqual({ answer: 'No IFCAM synchronization is available yet.', evidence: [], usage: null });
    expect(portuguese?.answer).toBe('Ainda não há nenhuma sincronização IFCAM disponível.');
  });

  it('says there is no request instead of a zero count with a sum', async () => {
    const answer = await new TrainingHandlers(NO_ROWS, messagesFor('en')).handle({ name: 'REQUESTS_AT_TRAINING' });

    expect(answer?.answer).toBe('No request is waiting for Training.');
  });

  it('says there is no compliance data when no business unit row exists', async () => {
    const answer = await new TrainingHandlers(NO_ROWS, messagesFor('en')).handle({ name: 'COMPLIANCE_BY_BU' });

    expect(answer?.answer).toBe('No compliance data is available.');
  });
});
