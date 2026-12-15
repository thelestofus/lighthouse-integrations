import { Question } from '../deterministic/question.js';

export function asksForPresentation(question: Question): boolean {
  return question.hasWord('slide', 'slides', 'deck', 'ppt', 'pptx', 'powerpoint', 'diaporama', 'diapositivas', 'diapositifs')
    || question.hasStem('presentation', 'apresentac', 'presentacion');
}

export function presentationBrief(text: string): string[] {
  const question = new Question(text);
  const slides = asksForPresentation(question);
  const plan = question.hasPhrase('plano de acao', 'plan de accion', 'action plan', "plan d'action", 'plan d’action');
  const expiry = question.hasStem('certific') && question.hasStem('expir', 'venc', 'echean', 'renov', 'renew');
  if (!slides && !plan && !expiry) return [];
  return [
    ...(slides ? [
      'Lighthouse renders the answer directly as editable presentation slides, including PowerPoint, PDF and a live slideshow. Provide the content in the question language. Do not claim to save or attach a file. If the request is outside scope or evidence is unavailable, state the limitation.',
      'Start with one # heading for the cover title alone. Each following ## heading starts one content slide. Match the requested total including the cover (five total means four ## headings). Default to five total. Use short descriptive titles without slide numbers. Do not add a preamble or closing message.',
      'Each content slide needs a finding or recommendation. Use at most three short lines or one sentence and one supported chart marker or compact table (up to six rows and four columns). Use only charts returned by enabled tools. For a requested unit filter every query to that unit. Never present an unfiltered report as filtered.',
      'For a past quarter use the previous completed calendar quarter with explicit dates. Separate current compliance from obligations due during the quarter. Use deadline and evidence_date for on-time completion among those obligations. Do not infer a historical employee rate from current states. State coverage and missing history.',
    ] : []),
    ...(expiry ? ['For expiring certifications use the requested window on expires_on. Distinguish expired, pending validation and role relevance. Explain the risk with evidence, without assuming all expirations imply non-compliance.'] : []),
    ...(plan ? ['For a proposed action plan compare the requested units on consistent measures. Cover every unit, preserve unknowns, give timed steps within the requested horizon, proposed owners and a measurable review. Do not execute actions.'] : []),
  ];
}
