import { describe, expect, it } from 'vitest';
import { promptWith, reviseTranscript } from '../../src/voice/transcript-terms.js';

const TERMS = ['AZQORE', 'CACIB', 'LCL', 'Corporate Services', 'IFCAM'];

describe('transcript terms', () => {
  it('adds the domain terms the screen vocabulary does not carry yet', () => {
    expect(promptWith('R088, lcl', TERMS)).toBe('R088, lcl, AZQORE, CACIB, Corporate Services, IFCAM');
    expect(promptWith(undefined, TERMS)).toBe('AZQORE, CACIB, LCL, Corporate Services, IFCAM');
    expect(promptWith(undefined, [])).toBeUndefined();
    expect(promptWith('R088', [])).toBe('R088');
  });

  it('keeps the prompt within the vocabulary limit by leaving out the terms that do not fit', () => {
    const screen = 'X'.repeat(995);

    expect(promptWith(screen, TERMS)).toBe(`${screen}, LCL`);
  });

  it.each([
    ['Quem da AZQIRP está atrasado?', 'Quem da AZQORE está atrasado?', 1],
    ['Who in As Core is at risk?', 'Who in AZQORE is at risk?', 1],
    ['quem da lcl e da Corporate Servises', 'quem da LCL e da Corporate Services', 2],
    ['Quem da AZQORE está atrasado?', 'Quem da AZQORE está atrasado?', 0],
  ])('corrects %s to the known names', (heard, expected, corrections) => {
    expect(reviseTranscript(heard, TERMS, undefined)).toEqual({ text: expected, corrections, echoed: false });
  });

  it('leaves a lowercase word that is only close to a name, since it is likely an ordinary word', () => {
    expect(reviseTranscript('quem da azqirp cancela', TERMS, undefined)).toEqual({ text: 'quem da azqirp cancela', corrections: 0, echoed: false });
  });

  it('drops a transcript that only repeats terms the server added to the prompt', () => {
    const prompt = promptWith('R088', TERMS);

    expect(reviseTranscript('AZQORE, CACIB, LCL.', TERMS, prompt)).toEqual({ text: '', corrections: 0, echoed: true });
    expect(reviseTranscript('R088, AZQIRP', TERMS, prompt)).toEqual({ text: '', corrections: 1, echoed: true });
  });

  it('leaves the echo of the screen vocabulary alone and keeps a single spoken name', () => {
    const prompt = promptWith('R088, CERT005', TERMS);

    expect(reviseTranscript('R088, CERT005', TERMS, prompt).text).toBe('R088, CERT005');
    expect(reviseTranscript('LCL', TERMS, prompt).text).toBe('LCL');
  });
});
