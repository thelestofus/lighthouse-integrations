import { describe, expect, it } from 'vitest';
import { detectLanguage } from '../../src/ai/deterministic/language.js';
import { Question } from '../../src/ai/deterministic/question.js';

describe('detectLanguage', () => {
  it.each([
    ['Quais são os meus cursos obrigatórios em atraso?', 'pt'],
    ['O que vence em breve?', 'pt'],
    ['Quem tem mais treinamentos em atraso?', 'pt'],
    ['Quantos pedidos aguardam o Training?', 'pt'],
    ['Quanto o Finance já aprovou?', 'pt'],
    ['Qual a taxa de conformidade por unidade de negócio?', 'pt'],
    ['O que mudou na última sincronização IFCAM?', 'pt'],
    ['Which of my trainings are overdue?', 'en'],
    ['What is due soon?', 'en'],
    ['How much has Finance approved?', 'en'],
    ['What changed in the last IFCAM sync?', 'en'],
  ])('detects "%s" as %s', (question, language) => {
    expect(detectLanguage(new Question(question))).toBe(language);
  });
});
