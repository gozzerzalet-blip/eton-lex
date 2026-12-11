/**
 * Base de la garantía académica de Hermes.
 *
 * Ninguna pregunta, corrección ni cita se construye con conocimiento externo.
 * Todo sale de `ai_documents` / `document_chunks`: el texto real del archivo que
 * subió el estudiante, con su página y sección cuando el formato las conserva.
 * Las funciones de este archivo no llaman a ningún modelo; el generador y el
 * corrector con IA (questions.ts) pasan siempre por estas verificaciones.
 */

import { buildVocabulary, repairText } from '../../lib/text.js';

export type HermesChunk = {
  id: string;
  chunkIndex: number;
  page: number | null;
  section: string | null;
  charOffset: number;
  text: string;
  label: string;
};

export type HermesCitation = {
  ref: string;
  label: string;
  kind: 'userdoc' | 'web';
  url: string | null;
  normId: null;
  articleId: null;
  newsId: null;
  slug: null;
  articleNumber: null;
  official: boolean | null;
  publishedAt: string | null;
  documentId: string;
  documentName: string;
  page: number | null;
  charOffset: number;
  section: string | null;
  chunkIndex: number;
};

export type HermesQuestionKind =
  | 'multiple'
  | 'truefalse'
  | 'cloze'
  | 'open'
  | 'definition'
  | 'reasoning'
  | 'match';

export type HermesQuestion = {
  kind: HermesQuestionKind;
  prompt: string;
  options: string[];
  correctIndex: number | null;
  expected: string;
  explanation: string;
  sourceText: string;
  page: number | null;
  section: string | null;
  chunkIndex: number;
  citations: HermesCitation[];
};

export type Verdict = 'correct' | 'partial' | 'incorrect' | 'unclear';

export type GradeResult = {
  verdict: Verdict;
  score: number;
  feedback: string;
  missing: string[];
  expected: string;
  sourceText: string;
  page: number | null;
  section: string | null;
  citation: HermesCitation | null;
};

const STOPWORDS = new Set(
  ('de la el los las un una unos unas y o u que en del al por para con sin sobre como cual cuales ' +
    'quien quienes cuando donde porque esta este esto estas estos su sus mi mis tu tus se lo le les ' +
    'mas pero si no ni tambien ser son fue era han ha haber tener tiene tienen hace puede pueden debe ' +
    'deben tampoco asi mismo otro otros otra otras todo todos toda todas nada algo entre desde hasta ' +
    'segun documento texto autor capitulo seccion pagina fragmento siguiente anterior').split(/\s+/),
);

const TRUE_WORDS = new Set(['verdadero', 'true', 'si', 'sí', 'correcto', 'afirma', 'v']);
const FALSE_WORDS = new Set(['falso', 'false', 'no', 'incorrecto', 'niega', 'f']);

export const fold = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export function tokens(value: string): string[] {
  return fold(value)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));
}

export function contentTerms(value: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens(value)) {
    if (STOPWORDS.has(token)) continue;
    const stem = token.length > 5 ? token.replace(/(es|s)$/, '') : token;
    if (seen.has(stem)) continue;
    seen.add(stem);
    out.push(token);
  }
  return out;
}

const stem = (token: string) => (token.length > 5 ? token.replace(/(es|s)$/, '') : token);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?;:])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 45 && s.length <= 340);
}

export function quote(text: string, max = 340): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function bestQuote(source: string, seed: string): string {
  const sentences = splitSentences(source);
  if (sentences.length === 0) return quote(source);
  const seedTerms = new Set(contentTerms(seed).map(stem));
  let best = sentences[0];
  let bestScore = -1;
  for (const sentence of sentences) {
    const overlap = contentTerms(sentence).filter((w) => seedTerms.has(stem(w))).length;
    if (overlap > bestScore) {
      bestScore = overlap;
      best = sentence;
    }
  }
  return quote(best);
}

export function citationFor(chunk: HermesChunk, ref: string): HermesCitation {
  return {
    ref,
    label: `${chunk.label} · pág. ${chunk.page ?? 's/n'}${chunk.section ? ` · ${chunk.section}` : ''}`,
    kind: 'userdoc',
    url: null,
    normId: null,
    articleId: null,
    newsId: null,
    slug: null,
    articleNumber: null,
    official: null,
    publishedAt: null,
    documentId: '',
    documentName: chunk.label,
    page: chunk.page,
    charOffset: chunk.charOffset,
    section: chunk.section,
    chunkIndex: chunk.chunkIndex,
  };
}

export function sourceLabel(chunk: HermesChunk): string {
  return `pág. ${chunk.page ?? 's/n'}${chunk.section ? ` · ${chunk.section}` : ''}`;
}

export function chunkToCitation(chunk: HermesChunk, documentId: string, ref: string): HermesCitation {
  return { ...citationFor(chunk, ref), documentId };
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Términos reales del documento, usados como distractores sin inventar nada. */
function termPool(chunks: HermesChunk[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const chunk of chunks) {
    for (const sentence of splitSentences(chunk.text)) {
      for (const literal of sentence.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)) {
        const token = literal.trim();
        const folded = fold(token);
        if (token.length < 5 || token.length > 18 || /^\d+$/.test(token)) continue;
        if (STOPWORDS.has(folded) || seen.has(folded)) continue;
        seen.add(folded);
        out.push(token);
      }
      if (out.length >= 80) return out;
    }
  }
  return out;
}

function pickDistractors(correct: string, pool: string[], already: string[], need: number): string[] {
  const correctFold = fold(correct);
  const blocked = new Set([correctFold, ...already.map(fold)]);
  const picked: string[] = [];
  for (const candidate of shuffle(pool)) {
    const key = fold(candidate);
    if (blocked.has(key)) continue;
    if (Math.abs(candidate.length - correct.length) > 8) continue;
    picked.push(candidate);
    blocked.add(key);
    if (picked.length === need) break;
  }
  return picked;
}

const DEFINITION_RE =
  /^(.{3,72}?)\s+(es|son|se define como|se define|consiste en|comprende|abarca|se refiere a|se entiende como|está formado por|esta formado por)\s+(.{10,}?)[.]?$/iu;

type Planechunk = { chunk: HermesChunk; sentence: string };

function chunkSentences(chunks: HermesChunk[]): Planechunk[] {
  return chunks.flatMap((chunk) =>
    splitSentences(chunk.text).map((sentence) => ({ chunk, sentence })),
  );
}

function definitionPairs(chunks: HermesChunk[]): Array<{ chunk: HermesChunk; sentence: string; subject: string }> {
  const out: Array<{ chunk: HermesChunk; sentence: string; subject: string }> = [];
  for (const { chunk, sentence } of chunkSentences(chunks)) {
    const match = sentence.match(DEFINITION_RE);
    if (!match) continue;
    const subject = match[1].trim();
    if (subject.length < 3 || subject.length > 64) continue;
    if (contentTerms(subject).length === 0) continue;
    out.push({ chunk, sentence, subject });
  }
  return out;
}

function questionFromDefinition(
  pair: { chunk: HermesChunk; sentence: string; subject: string },
  documentId: string,
): HermesQuestion {
  return {
    kind: 'definition',
    prompt: `Según el documento, ¿cómo se define o qué se indica sobre «${pair.subject}»?`,
    options: [],
    correctIndex: null,
    expected: pair.sentence,
    explanation: `El documento lo dice así: «${quote(pair.sentence)}».`,
    sourceText: pair.sentence,
    page: pair.chunk.page,
    section: pair.chunk.section,
    chunkIndex: pair.chunk.chunkIndex,
    citations: [chunkToCitation(pair.chunk, documentId, 'F1')],
  };
}

function questionFromSwappedDefinition(
  pair: { chunk: HermesChunk; sentence: string; subject: string },
  other: { subject: string },
  documentId: string,
): HermesQuestion | null {
  const index = fold(pair.sentence).indexOf(fold(pair.subject));
  if (index < 0 || fold(pair.subject) === fold(other.subject)) return null;
  const altered = pair.sentence.slice(0, index) + other.subject + pair.sentence.slice(index + pair.subject.length);
  if (fold(altered) === fold(pair.sentence)) return null;
  return {
    kind: 'truefalse',
    prompt: `¿El documento afirma literalmente lo siguiente?\n\n«${altered}»`,
    options: ['Verdadero', 'Falso'],
    correctIndex: 1,
    expected: 'Falso',
    explanation: `Es falso. El documento atribuye esa idea a «${pair.subject}», no a «${other.subject}». Dice: «${quote(pair.sentence)}».`,
    sourceText: pair.sentence,
    page: pair.chunk.page,
    section: pair.chunk.section,
    chunkIndex: pair.chunk.chunkIndex,
    citations: [chunkToCitation(pair.chunk, documentId, 'F1')],
  };
}

function questionFromCloze(
  item: Planechunk,
  pool: string[],
  documentId: string,
  kind: 'multiple' | 'cloze',
): HermesQuestion | null {
  const candidates = contentTerms(item.sentence).filter((w) => w.length >= 5).slice(0, 8);
  if (item.sentence.replace(/\s+/g, ' ').trim().length < 70) return null;
  if (/_{2,}|\uFFFD|\s{3,}/.test(item.sentence)) return null;
  for (const term of candidates) {
    const literal = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'iu');
    if (!literal.test(item.sentence)) continue;
    if (kind === 'multiple') {
      const distractors = pickDistractors(term, pool, [item.sentence], 3);
      if (distractors.length < 3) continue;
      const options = shuffle([term, ...distractors]);
      return {
        kind,
        prompt: `Según el documento, completa el fragmento con la palabra que corresponde:\n\n«${item.sentence.replace(literal, '________')}»`,
        options,
        correctIndex: options.findIndex((o) => fold(o) === fold(term)),
        expected: term,
        explanation: `La palabra que falta es «${term}». El documento dice: «${quote(item.sentence)}».`,
        sourceText: item.sentence,
        page: item.chunk.page,
        section: item.chunk.section,
        chunkIndex: item.chunk.chunkIndex,
        citations: [chunkToCitation(item.chunk, documentId, 'F1')],
      };
    }
    return {
      kind,
      prompt: `Completa este fragmento del documento:\n\n«${item.sentence.replace(literal, '________')}»`,
      options: [],
      correctIndex: null,
      expected: term,
      explanation: `La palabra que falta es «${term}». El documento dice: «${quote(item.sentence)}».`,
      sourceText: item.sentence,
      page: item.chunk.page,
      section: item.chunk.section,
      chunkIndex: item.chunk.chunkIndex,
      citations: [chunkToCitation(item.chunk, documentId, 'F1')],
    };
  }
  return null;
}

function questionFromTrueFalse(
  item: Planechunk,
  other: Planechunk | null,
  pool: string[],
  documentId: string,
  forceFalse: boolean,
): HermesQuestion | null {
  const candidates = contentTerms(item.sentence).filter((w) => w.length >= 5);
  if (candidates.length === 0) return null;

  if (!forceFalse) {
    return {
      kind: 'truefalse',
      prompt: `¿El documento afirma literalmente lo siguiente?\n\n«${item.sentence}»`,
      options: ['Verdadero', 'Falso'],
      correctIndex: 0,
      expected: 'Verdadero',
      explanation: `Es verdadero: el documento contiene esa afirmación. Dice: «${quote(item.sentence)}».`,
      sourceText: item.sentence,
      page: item.chunk.page,
      section: item.chunk.section,
      chunkIndex: item.chunk.chunkIndex,
      citations: [chunkToCitation(item.chunk, documentId, 'F1')],
    };
  }

  const term = candidates[0];
  const replacementPool = other ? contentTerms(other.sentence) : pool;
  const replacement = replacementPool.find(
    (w) => w.length >= 5 && fold(w) !== fold(term) && !fold(item.sentence).includes(fold(w)),
  );
  if (!replacement) return null;
  const literal = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'iu');
  const altered = item.sentence.replace(literal, replacement);
  if (altered === item.sentence) return null;
  return {
    kind: 'truefalse',
    prompt: `¿El documento afirma literalmente lo siguiente?\n\n«${altered}»`,
    options: ['Verdadero', 'Falso'],
    correctIndex: 1,
    expected: 'Falso',
    explanation: `Es falso. El documento no dice «${replacement}» en ese pasaje; dice: «${quote(item.sentence)}».`,
    sourceText: item.sentence,
    page: item.chunk.page,
    section: item.chunk.section,
    chunkIndex: item.chunk.chunkIndex,
    citations: [chunkToCitation(item.chunk, documentId, 'F1')],
  };
}

/**
 * Generador de respaldo: no usa ningún modelo. Construye preguntas con frases
 * literales del documento. Cuando no hay material suficiente devuelve menos
 * preguntas (o ninguna), y la ruta lo informa en lugar de rellenar con inventos.
 */
export function buildExtractiveQuestions(input: {
  chunks: HermesChunk[];
  documentId: string;
  documentName: string;
  count: number;
  difficulty: 'facil' | 'intermedio' | 'dificil';
  requestedKinds: HermesQuestionKind[];
}): HermesQuestion[] {
  const vocabulary = buildVocabulary(input.chunks.map((chunk) => chunk.text ?? '').join('\n'));
  const chunks = input.chunks.map((chunk) => ({
    ...chunk,
    text: repairText(chunk.text ?? '', vocabulary),
  }));
  const { count, difficulty } = input;
  const pool = termPool(chunks);
  const items = chunkSentences(chunks);
  if (items.length === 0 || pool.length < 4) return [];

  const definitions = definitionPairs(chunks);
  const scope: HermesQuestionKind[] = input.requestedKinds.length
    ? input.requestedKinds
    : difficulty === 'dificil'
      ? ['reasoning', 'definition', 'cloze', 'open']
      : difficulty === 'facil'
        ? ['truefalse', 'multiple', 'definition']
        : ['multiple', 'truefalse', 'definition', 'open', 'cloze'];

  const out: HermesQuestion[] = [];
  const used = new Set<string>();
  const push = (question: HermesQuestion | null) => {
    if (!question) return;
    const key = fold(question.prompt);
    if (used.has(key)) return;
    used.add(key);
    out.push(question);
  };

  // 1. Definiciones reales ("X es ...") cuando el documento las contiene.
  // Se limita su proporción para que el examen no sea solo de definiciones
  // cuando el estudiante pidió varios tipos de pregunta.
  const definitionQuota = scope.includes('definition')
    ? scope.length > 1
      ? Math.max(1, Math.ceil(count * 0.4))
      : count
    : 0;
  for (const pair of shuffle(definitions)) {
    if (out.length >= Math.min(count, definitionQuota)) break;
    push(questionFromDefinition(pair, input.documentId));
  }

  // 2. Relacionar conceptos con sus definiciones, solo si hay al menos dos.
  if (scope.includes('match') && definitions.length >= 2) {
    const pairs = shuffle(definitions).slice(0, Math.min(3, definitions.length));
    const left = pairs.map((p, i) => `${i + 1}. ${p.subject}`).join('\n');
    const right = shuffle(pairs.map((p, i) => `${String.fromCharCode(65 + i)}. ${quote(p.sentence, 180)}`)).join('\n');
    const expected = pairs
      .map((p) => `${p.subject}: «${quote(p.sentence, 180)}»`)
      .join('\n');
    const first = pairs[0];
    push({
      kind: 'match',
      prompt: `Relaciona cada concepto con lo que el documento dice de él:\n\n${left}\n\n${right}`,
      options: [],
      correctIndex: null,
      expected,
      explanation: 'Las relaciones correctas son las que aparecen literalmente en el documento, en el orden indicado en la respuesta esperada.',
      sourceText: pairs.map((p) => p.sentence).join(' '),
      page: first.chunk.page,
      section: first.chunk.section,
      chunkIndex: first.chunk.chunkIndex,
      citations: pairs.map((p, i) => chunkToCitation(p.chunk, input.documentId, `F${i + 1}`)),
    });
  }

  // 3. Verdadero/falso falso construido intercambiando dos sujetos reales del
  // documento, para que la frase alterada siga siendo gramatical.
  if (scope.includes('truefalse') && definitions.length >= 2 && out.length < count) {
    const pairs = shuffle(definitions).slice(0, Math.min(2, definitions.length));
    for (let i = 0; i < pairs.length && out.length < count; i += 1) {
      const a = pairs[i];
      const b = pairs[(i + 1) % pairs.length];
      push(questionFromSwappedDefinition(a, b, input.documentId));
    }
  }

  // 4. Preguntas sobre frases literales: opción múltiple, completar y V/F.
  const tailKinds = scope.filter((kind) => kind !== 'definition');
  const kindsPool = tailKinds.length > 0 ? tailKinds : scope;
  let turn = 0;
  for (const item of shuffle(items)) {
    if (out.length >= count) break;
    const kind = kindsPool[turn % kindsPool.length] ?? 'open';
    turn += 1;
    if (kind === 'multiple' || kind === 'cloze') {
      push(questionFromCloze(item, pool, input.documentId, kind));
    } else if (kind === 'truefalse') {
      push(questionFromTrueFalse(item, null, pool, input.documentId, false));
    } else if (kind === 'open' || kind === 'reasoning') {
      push({
        kind,
        prompt:
          kind === 'reasoning'
            ? `¿Por qué el documento sostiene que «${quote(item.sentence, 260)}» y qué consecuencia se desprende de esa idea?`
            : `Explica con tus palabras qué significa esta afirmación del documento y cómo se relaciona con el tema:\n\n«${quote(item.sentence, 260)}»`,
        options: [],
        correctIndex: null,
        expected: item.sentence,
        explanation: `El documento lo dice así: «${quote(item.sentence)}».`,
        sourceText: item.sentence,
        page: item.chunk.page,
        section: item.chunk.section,
        chunkIndex: item.chunk.chunkIndex,
        citations: [chunkToCitation(item.chunk, input.documentId, 'F1')],
      });
    }
  }

  return out.slice(0, count);
}

/** Verifica que una pregunta generada cite texto real del fragmento elegido. */
export function normalizeModelQuestion(
  raw: any,
  chunk: HermesChunk,
  documentId: string,
): HermesQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const kinds: HermesQuestionKind[] = ['multiple', 'truefalse', 'cloze', 'open', 'definition', 'reasoning', 'match'];
  const kind = kinds.includes(raw.kind) ? (raw.kind as HermesQuestionKind) : 'open';
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
  if (prompt.length < 12 || prompt.length > 2200) return null;

  let options: string[] = Array.isArray(raw.options)
    ? raw.options.filter((o: unknown) => typeof o === 'string').map((o: string) => o.trim()).filter(Boolean).slice(0, 6)
    : [];
  let correctIndex: number | null = null;
  if (kind === 'multiple' || kind === 'cloze' || kind === 'truefalse') {
    if (kind === 'truefalse') options = ['Verdadero', 'Falso'];
    if (options.length < 2) return null;
    const candidate = Number(raw.correctIndex);
    if (!Number.isInteger(candidate) || candidate < 0 || candidate >= options.length) return null;
    correctIndex = candidate;
  }

  const expected =
    typeof raw.expected === 'string' && raw.expected.trim()
      ? raw.expected.trim()
      : correctIndex !== null
        ? options[correctIndex]
        : '';
  if (!expected) return null;

  const sourceExcerpt = bestQuote(chunk.text, `${prompt} ${expected}`);
  const rawExplanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
  const overlap = contentTerms(rawExplanation).filter((w) =>
    new Set(contentTerms(sourceExcerpt).map(stem)).has(stem(w)),
  ).length;
  const explanation =
    rawExplanation.length >= 20 && overlap >= 2
      ? rawExplanation
      : `El documento dice: «${sourceExcerpt}».`;

  return {
    kind,
    prompt,
    options,
    correctIndex,
    expected,
    explanation,
    sourceText: sourceExcerpt,
    page: chunk.page,
    section: chunk.section,
    chunkIndex: chunk.chunkIndex,
    citations: [chunkToCitation(chunk, documentId, 'F1')],
  };
}

/** Extrae el primer arreglo JSON válido aunque el modelo añada texto o fences. */
export function parseJsonArray(text: string): any[] {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseJsonObject(text: string): any | null {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeAnswer(value: string): string {
  return fold(value).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** Corrección determinista basada en el documento (respaldo del corrector IA). */
export function gradeWithDocument(question: {
  kind: HermesQuestionKind;
  options: string[];
  correctIndex: number | null;
  expected: string;
  sourceText: string;
  page: number | null;
  section: string | null;
  citations: HermesCitation[];
}, answer: {
  text: string;
  index?: number | null;
}): Omit<GradeResult, 'citation'> & { citation: HermesCitation | null } {
  const text = (answer.text ?? '').trim();
  const base = {
    expected: question.expected,
    sourceText: question.sourceText,
    page: question.page,
    section: question.section,
    citation: question.citations[0] ?? null,
  };

  if (question.kind === 'multiple' || question.kind === 'cloze' || question.kind === 'truefalse') {
    let chosen = answer.index ?? null;
    if (chosen === null && text) {
      const normalized = normalizeAnswer(text);
      if (question.kind === 'truefalse') {
        if (TRUE_WORDS.has(normalized)) chosen = question.options.findIndex((o) => fold(o) === 'verdadero');
        else if (FALSE_WORDS.has(normalized)) chosen = question.options.findIndex((o) => fold(o) === 'falso');
      } else {
        chosen = question.options.findIndex((o) => normalizeAnswer(o) === normalized);
      }
    }
    const correct = chosen !== null && chosen === question.correctIndex;
    return {
      ...base,
      verdict: correct ? 'correct' : 'incorrect',
      score: correct ? 1 : 0,
      missing: correct ? [] : [question.expected],
      feedback: correct
        ? `Correcto. ${question.citations[0]?.label ?? ''}`
        : `No es correcto. La respuesta que consta en el documento es «${question.expected}». ${question.citations[0]?.page ? `Está en la página ${question.citations[0].page}.` : ''} El documento dice: «${quote(question.sourceText)}».`,
    };
  }

  const expectedTerms = contentTerms(question.expected);
  const answerTerms = new Set(tokens(text).map(stem));
  const covered = expectedTerms.filter((term) => answerTerms.has(stem(term)));
  const missing = expectedTerms.filter((term) => !answerTerms.has(stem(term))).slice(0, 8);
  const ratio = expectedTerms.length ? covered.length / expectedTerms.length : 0;
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  let verdict: Verdict = 'incorrect';
  let score = 0;
  if (wordCount >= 3 && ratio >= 0.62) {
    verdict = 'correct';
    score = 1;
  } else if (wordCount >= 2 && ratio >= 0.3) {
    verdict = 'partial';
    score = 0.5;
  } else if (wordCount > 0 && ratio >= 0.18) {
    verdict = 'partial';
    score = 0.5;
  }

  const location = question.citations[0]?.page ? `Página ${question.citations[0].page}.` : 'Revisa el fragmento citado.';
  let feedback: string;
  if (verdict === 'correct') {
    feedback = `Correcto. Tu respuesta conserva la idea del documento. ${location}`;
  } else if (verdict === 'partial') {
    feedback = `Vas por buen camino, pero falta precisión. ${missing.length ? `Falta mencionar: ${missing.join(', ')}. ` : ''}El documento dice: «${quote(question.sourceText)}». ${location}`;
  } else {
    feedback = `La respuesta no expresa lo que pide el documento. Lo que consta es: «${quote(question.sourceText)}». ${location}`;
  }

  return { ...base, verdict, score, missing, feedback };
}

export type DocumentLike = {
  id: string;
  name: string;
  chunks: HermesChunk[];
  text: string | null;
  pages: number | null;
};

/** Palabras clave para buscar dentro del documento (sin inventar sinónimos). */
export function queryTerms(text: string): string[] {
  return contentTerms(text).slice(0, 12);
}
