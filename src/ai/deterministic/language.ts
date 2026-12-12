import { Question } from './question.js';

export type Language = 'en' | 'pt';

const PORTUGUESE_STEMS = [
  'quais', 'quem', 'quant', 'qual', 'meus', 'minhas', 'meu', 'atras', 'curso', 'treinament', 'formac',
  'pedido', 'aguard', 'unidade', 'taxa', 'conformidade', 'sincroniz', 'mudou', 'vence', 'prazo', 'aprov',
  'lembr', 'equipe', 'equipa', 'pendente', 'negocio', 'ultima', 'obrigatori', 'sexta', 'segunda', 'amanha',
];

export function detectLanguage(question: Question): Language {
  return question.hasStem(...PORTUGUESE_STEMS) ? 'pt' : 'en';
}
