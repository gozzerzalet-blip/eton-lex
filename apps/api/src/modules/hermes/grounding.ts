/**
 * Base de la garantía académica de Hermes.
 *
 * Ninguna pregunta, corrección ni cita se construye con conocimiento externo.
 * Todo sale de `ai_documents` / `document_chunks`: el texto real del archivo que
 * subió el estudiante, con su página y sección cuando el formato las conserva.
 * Las funciones de este archivo no llaman a ningún modelo; el generador y el
 * corrector con IA (questions.ts) pasan siempre por estas verificaciones.
 */

import {
  buildVocabulary,
  cleanSectionTitle,
  normalizeSpanishText,
  repairText,
  stripGluedHeading,
  stripHeadingLabel,
} from '../../lib/text.js';
import {
  areSimilarQuestions,
  isQuestionAcceptable,
  normalizeQuestionText,
  withSpanishArticle,
  withSpanishArticleOf,
} from './question-quality.js';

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

const CONCEPT_BULLET = /^[\s•▪◦‣·*‒–—-]+/;
const CONCEPT_HEADING =
  /^(?:definici[oó]n|concepto|fundamento|caracter[ií]sticas?|elementos?|requisitos?|supuestos?|contenido(?: del derecho)?|protecci[oó]n(?: jur[ií]dica)?|ejemplo|finalidad|naturaleza|r[eé]gimen|historia|consideraciones(?: generales)?|marco(?: normativo|legal|conceptual)?|clases?|tipos?|sanci[oó]n|consecuencias?|aplicaci[oó]n(?: pr[aá]ctica)?|introducci[oó]n|objetivos?|resumen|conclusi[oó]n(?:es)?)$/i;

/** Limpia el sujeto de una definición: viñetas, numeración y palabras pegadas. */
function cleanConcept(raw: string, vocabulary: Set<string>): string {
  return stripHeadingLabel(repairText(raw, vocabulary))
    .replace(CONCEPT_BULLET, '')
    .replace(/^\s*\d{1,3}(?:\.\d{1,3})*[.)-]?\s*/, '')
    // «Concepto La Trata de Personas» → «Trata de Personas».
    .replace(
      /^(?:definici[oó]n|concepto|fundamento|caracter[ií]sticas?|elementos?|requisitos?|supuestos?|finalidad|naturaleza|r[eé]gimen|historia|consideraciones(?: generales)?|marco(?: normativo|legal|conceptual)?|clases?|tipos?|sanci[oó]n|consecuencias?|introducci[oó]n|objetivos?|resumen|conclusiones?)\s+(?:(?:de|del)\s+)?(?:el|la|los|las)?\s*/i,
      '',
    )
    .replace(/[«»"“”]/g, '')
    .replace(/^(?:el|la|los|las|un|una|unos|unas)\s+/i, '')
    // Un encabezado de artículo pegado al concepto no forma parte del término.
    .replace(/\s+en\s+(?:el\s+)?art[ií]culo\s+\d+[°º]?.*$/i, '')
    .replace(/\s+(?:tambi[eé]n|adem[aá]s|incluso|asimismo|entonces|pues)\s*$/i, '')
    // «Bien jurídico protegido El bien jurídico» → «bien jurídico».
    .replace(
      /^(?:bien(?:es)?\s+jur[ií]dico(?:s)?(?:\s+protegido(?:s)?)?|tipicidad(?:\s+(?:subjetiva|objetiva))?|antijuridicidad|culpabilidad|imputabilidad|sujeto\s+(?:activo|pasivo)|objeto\s+material|consumaci[oó]n|tentativa|autor[ií]a|participaci[oó]n|concurso(?:\s+de\s+delitos)?|reparaci[oó]n\s+civil)\s+(?:(?:tambi[eé]n|adem[aá]s|incluso|asimismo)\s+)?(?:el|la|los|las)\s+(.+)$/i,
      '$1',
    )
    .replace(/^(\p{Ll})/u, (first) => first.toUpperCase())
    .replace(
      /^(?:definici[oó]n|concepto|fundamento|caracter[ií]sticas?|elementos?|requisitos?|supuestos?|finalidad|naturaleza|r[eé]gimen|historia|consideraciones(?: generales)?|generales?|marco(?: normativo|legal|conceptual)?|clases?|tipos?|sanci[oó]n|consecuencias?|aplicaci[oó]n(?: pr[aá]ctica)?|introducci[oó]n|objetivos?|resumen|conclusi[oó]n(?:es)?)$/i,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '');
}

function conceptIsUsable(subject: string): boolean {
  if (subject.length < 3 || subject.length > 72) return false;
  if (CONCEPT_HEADING.test(subject)) return false;
  // Una referencia normativa o un rótulo con numeración no es un concepto.
  if (/\b(?:art[ií]culo|inciso|numeral|literal|p[aá]rrafo)\s+\d/i.test(subject)) return false;
  if (/[°º]/.test(subject)) return false;
  if (/\b(?:tambi[eé]n|adem[aá]s|incluso|asimismo|entonces|pues)$/i.test(subject)) return false;
  // Una etiqueta con viñetas o un rótulo entero en mayúsculas no es un
  // concepto: es maqueta del PDF.
  if (/[•▪◦‣·]/u.test(subject)) return false;
  if (/\p{Lu}{2,}(?:\s+\p{Lu}{2,}){1,}/u.test(subject)) return false;
  // Nombres de archivo o etiquetas de maqueta no son conceptos jurídicos.
  if (/\.(?:pdf|docx?|pptx?|txt)\b/i.test(subject) || /[_\\/]/.test(subject)) return false;
  // Un concepto es un sintagma nominal, no una cláusula del PDF.
  if (/,/.test(subject)) return false;
  if (
    /^(?:su|sus|mi|mis|tu|tus|nuestro|nuestra|nuestros|nuestras|vuestro|vuestra)\b/i.test(subject)
  ) {
    return false;
  }
  if (
    /\b(?:que|como|cuando|mientras|aunque|porque|pues|sino|se|fue|han|ha|refleja|ataca|considera|ver[aá]|menciona|explica|implica|supone|genera)\b/i.test(
      subject,
    )
  ) {
    return false;
  }
  if (
    /^(?:este|esta|estos|estas|ese|esa|esos|esas|aquel|aquella|aquellos|aquellas|dicho|dicha|que|quien|cual|cuales|donde|cuando|como|porque|y|o|pero|sino|aunque|mientras|si)\b/i.test(
      subject,
    )
  ) {
    return false;
  }
  if (
    /^(?:primer[oa]s?|ultim[oa]s?|siguientes?|anteriores?|posteriores?|dos|tres|cuatro|cinco|varios|varias|muchos|muchas|pocos|pocas)\s+\p{L}+$/iu.test(
      subject,
    )
  ) {
    return false;
  }
  if (!/\p{L}{4,}/u.test(subject)) return false;
  // Un sintagma nominal no empieza con preposición ni con una cláusula verbal:
  // «Para ejercitar o contestar una acción» no es un concepto, es un fragmento.
  if (
    /^(?:para|por|con|sin|seg[uú]n|desde|hasta|entre|sobre|bajo|tras|durante|mediante|contra|hacia|ante|salvo|excepto|adem[aá]s|tambi[eé]n|as[ií]|cuando|donde|si)\b/i.test(
      subject,
    )
  ) {
    return false;
  }
  if (
    /\b(?:ejercitar|contestar|acceder|realizar|configurar|debe|deben|puede|pueden|tiene|tienen|hace|hacen)\b/i.test(
      subject,
    )
  ) {
    return false;
  }
  if (/\s+o\s+/i.test(subject)) return false;
  if (subject.split(/\s+/).length > 8) return false;
  if (/\p{L}{14,}/u.test(subject)) return false;
  return true;
}

type Planechunk = { chunk: HermesChunk; sentence: string };

const ADMIN_SENTENCE =
  /(?:material de estudio|derecho penal\s*\d|sesi[oó]n\s*\d+|semana\s*\d+|unidad\s*\d+|docente|asignatura|facultad|p[aá]gina\s*\d+)/i;

function chunkSentences(chunks: HermesChunk[]): Planechunk[] {
  return chunks.flatMap((chunk) =>
    splitSentences(stripGluedHeading(chunk.text))
      .filter((sentence) => !ADMIN_SENTENCE.test(sentence) && !/_{2,}|\uFFFD/.test(sentence))
      .map((sentence) => ({ chunk, sentence })),
  );
}

function definitionPairs(
  chunks: HermesChunk[],
  vocabulary: Set<string>,
): Array<{ chunk: HermesChunk; sentence: string; subject: string; predicate: string }> {
  const out: Array<{ chunk: HermesChunk; sentence: string; subject: string; predicate: string }> = [];
  for (const { chunk, sentence } of chunkSentences(chunks)) {
    const match = sentence.match(DEFINITION_RE);
    if (!match) continue;
    const subject = cleanConcept(match[1].trim(), vocabulary);
    if (!conceptIsUsable(subject)) continue;
    if (contentTerms(subject).length === 0) continue;
    if (out.some((item) => fold(item.subject) === fold(subject))) continue;
    out.push({ chunk, sentence, subject, predicate: match[3].trim() });
  }
  return out;
}

function questionFromDefinition(
  pair: { chunk: HermesChunk; sentence: string; subject: string; predicate: string },
  variant: number,
  kind: 'open' | 'reasoning' | 'definition',
  documentId: string,
): HermesQuestion {
  const section = cleanSectionTitle(pair.chunk.section ?? '');
  // Un rótulo de estructura («Sesión 14», «Capítulo II») no es un tema: no se
  // usa dentro del enunciado.
  const usableSection =
    conceptIsUsable(section) &&
    !/^(?:p[aá]gina|apartado|secci[oó]n|documento|tema|t[ií]tulo|cap[ií]tulo|unidad|sesi[oó]n|semana|parte|anexo|art[ií]culo)\b/i.test(
      section,
    );
  const topicRef = usableSection ? withSpanishArticle(section) : 'este apartado';
  // El tema del apartado se usa solo cuando la pregunta lo necesita para
  // entenderse. Pegarlo a todas las preguntas producía enunciados como
  // «¿Qué caso pondría en riesgo el bien jurídico protegido en el artículo
  // 175°. Violación sexual mediante engaño?».
  const inTopic = '';
  const named = withSpanishArticle(pair.subject);
  const isBien = /^bien(?:es)?\s+jur[ií]dico/i.test(pair.subject);
  const prompts = isBien
    ? [
        usableSection
          ? `¿Qué bien jurídico protege ${topicRef}?`
          : '¿Qué bien jurídico se protege en este apartado?',
        `¿Por qué es importante ${named}${inTopic}?`,
        `¿Qué conducta afecta ${named}${inTopic}?`,
        `¿Cómo se vulnera ${named}${inTopic}?`,
        `¿Qué caso pondría en riesgo ${named}${inTopic}?`,
        `¿Qué consecuencia produce vulnerar ${named}${inTopic}?`,
      ]
    : [
        `¿En qué consiste ${named}${inTopic}?`,
        `¿Qué rasgos permiten reconocer ${named}${inTopic}?`,
        // Solo una figura jurídica «se configura» con requisitos; una finalidad
        // o un sujeto no se configuran.
        /(?:delito|conducta|tipo|tipicidad|antijuricidad|antijuridicidad|culpabilidad|autor[ií]a|participaci[oó]n|tentativa|consumaci[oó]n|agravante|atenuante|circunstancia|requisito|elemento|supuesto|condici[oó]n|pena|sanci[oó]n|infracci[oó]n|il[ií]cito)/i.test(
          pair.subject,
        )
          ? `¿Qué requisitos deben presentarse para que se configure ${named}${inTopic}?`
          : `¿Qué papel cumple ${named}${inTopic}?`,
        `¿Por qué es importante ${named}${inTopic}?`,
        `¿Cómo aplicarías ${named} a un caso concreto?`,
        `¿Qué consecuencia jurídica se deriva ${withSpanishArticleOf(named)}${inTopic}?`,
      ];
  return {
    kind,
    prompt: prompts[variant % prompts.length],
    options: [],
    correctIndex: null,
    expected: pair.sentence,
    explanation: `El documento lo explica así: «${quote(pair.sentence)}».`,
    sourceText: pair.sentence,
    page: pair.chunk.page,
    section: pair.chunk.section,
    chunkIndex: pair.chunk.chunkIndex,
    citations: [chunkToCitation(pair.chunk, documentId, 'F1')],
  };
}

/**
 * Opción múltiple conceptual: se da un concepto y hay que reconocer la
 * afirmación que el documento le atribuye. Todas las opciones son frases
 * reales del propio documento; ninguna se inventa.
 */
function questionFromDefinitionChoice(
  pair: { chunk: HermesChunk; sentence: string; subject: string; predicate: string },
  others: Array<{ subject: string; predicate: string }>,
  documentId: string,
): HermesQuestion | null {
  const correct = quote(pair.predicate, 150);
  if (correct.length < 18) return null;
  const distractors = others
    .filter((other) => fold(other.subject) !== fold(pair.subject))
    .map((other) => quote(other.predicate, 150))
    .filter((predicate) => predicate.length >= 18 && fold(predicate) !== fold(correct))
    .filter((predicate, index, all) => all.findIndex((item) => fold(item) === fold(predicate)) === index)
    .slice(0, 3);
  if (distractors.length < 2) return null;
  const options = shuffle([correct, ...distractors]);
  return {
    kind: 'multiple',
    prompt: `¿Cuál de estas afirmaciones describe mejor ${withSpanishArticle(pair.subject)}?`,
    options,
    correctIndex: options.findIndex((option) => option === correct),
    expected: correct,
    explanation: `El documento dice: «${quote(pair.sentence)}».`,
    sourceText: pair.sentence,
    page: pair.chunk.page,
    section: pair.chunk.section,
    chunkIndex: pair.chunk.chunkIndex,
    citations: [chunkToCitation(pair.chunk, documentId, 'F1')],
  };
}

function questionFromSwappedDefinition(
  pair: { chunk: HermesChunk; sentence: string; subject: string; predicate: string },
  other: { subject: string },
  documentId: string,
): HermesQuestion | null {
  if (fold(pair.subject) === fold(other.subject)) return null;
  // Si la otra idea ya aparece en la definición, el cambio produce una
  // tautología («La libertad sexual es la libertad sexual»). No se pregunta.
  if (fold(pair.predicate).includes(fold(other.subject))) return null;
  if (fold(other.subject).includes(fold(pair.subject))) return null;
  // Se reemplaza el sujeto completo, con su artículo, para que la frase siga
  // siendo gramatical: «El bien jurídico…» → «La libertad sexual…».
  const escaped = escapeRegExp(pair.subject);
  const span = new RegExp(
    `(?:^|(?<=[\\s(¡¿"«]))(?:(?:el|la|los|las|un|una)\\s+)?${escaped}(?![\\p{L}\\p{N}])`,
    'iu',
  );
  const match = span.exec(pair.sentence);
  if (!match) return null;
  const altered =
    pair.sentence.slice(0, match.index) +
    withSpanishArticle(other.subject) +
    pair.sentence.slice(match.index + match[0].length);
  const statement = altered.charAt(0).toLocaleUpperCase('es') + altered.slice(1);
  if (fold(statement) === fold(pair.sentence)) return null;
  return {
    kind: 'truefalse',
    prompt: `Un compañero afirma: «${statement}»\n\n¿Es correcta esa afirmación?`,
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
        prompt: `Completa la idea con el término que falta:\n\n«${item.sentence.replace(literal, '________')}»`,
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
      prompt: `Completa la idea con el término que falta:\n\n«${item.sentence.replace(literal, '________')}»`,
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
      prompt: `Un compañero afirma: «${item.sentence}»\n\n¿Está en lo correcto según el documento?`,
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
    prompt: `Un compañero afirma: «${altered}»\n\n¿Es correcta esa afirmación?`,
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

  const definitions = definitionPairs(chunks, vocabulary);
  // Reparte las definiciones por todo el documento: una por fragmento antes de
  // repetir fragmento, para que el examen no se quede en las primeras páginas.
  if (definitions.length > 1) {
    const byChunk = new Map<number, typeof definitions>();
    for (const pair of definitions) {
      const list = byChunk.get(pair.chunk.chunkIndex);
      if (list) list.push(pair);
      else byChunk.set(pair.chunk.chunkIndex, [pair]);
    }
    const spaced: typeof definitions = [];
    for (const list of byChunk.values()) spaced.push(list[0]);
    for (const list of byChunk.values()) spaced.push(...list.slice(1));
    definitions.splice(0, definitions.length, ...spaced);
  }
  const scope: HermesQuestionKind[] = input.requestedKinds.length
    ? input.requestedKinds
    : difficulty === 'dificil'
      ? ['reasoning', 'definition', 'open', 'cloze']
      : difficulty === 'facil'
        ? ['definition', 'multiple', 'truefalse']
        : ['definition', 'open', 'reasoning', 'multiple', 'truefalse', 'cloze'];
  const wants = (kind: HermesQuestionKind) => scope.includes(kind);
  const analyticalKind: 'reasoning' | 'open' = wants('reasoning') ? 'reasoning' : 'open';

  const out: HermesQuestion[] = [];
  const used = new Set<string>();
  const push = (question: HermesQuestion | null) => {
    if (!question) return;
    // Última revisión antes de mostrarla: escritura natural y enunciado claro.
    const prompt = normalizeQuestionText(question.prompt);
    if (
      !isQuestionAcceptable(prompt, {
        allowDefinition: question.kind === 'definition',
        requireQuestionMark: question.kind !== 'cloze' && question.kind !== 'match',
      })
    ) {
      return;
    }
    const key = fold(prompt);
    if (used.has(key)) return;
    // Otra formulación del mismo concepto también es una repetición.
    if (out.some((existing) => areSimilarQuestions(prompt, existing.prompt))) return;
    used.add(key);
    out.push({ ...question, prompt });
  };

  const topicOf = (chunk: HermesChunk) => {
    const section = cleanConcept(cleanSectionTitle(chunk.section ?? ''), vocabulary);
    if (
      conceptIsUsable(section) &&
      !/^(?:p[aá]gina|apartado|secci[oó]n|documento|tema|t[ií]tulo|cap[ií]tulo|unidad|sesi[oó]n|semana|parte|anexo|art[ií]culo)\b/i.test(
        section,
      )
    ) {
      return section.charAt(0).toLocaleLowerCase('es') + section.slice(1);
    }
    // Si el PDF no trae un apartado legible, se usa el primer concepto que el
    // propio fragmento define, para no preguntar siempre por «este apartado».
    const own = definitions.find(
      (pair) => pair.chunk.chunkIndex === chunk.chunkIndex && conceptIsUsable(pair.subject),
    );
    if (own) {
      const bare = own.subject.charAt(0).toLocaleLowerCase('es') + own.subject.slice(1);
      return bare;
    }
    const label = cleanConcept(chunk.label ?? '', vocabulary);
    if (conceptIsUsable(label) && fold(label) !== fold(input.documentName)) {
      return label.charAt(0).toLocaleLowerCase('es') + label.slice(1);
    }
    return 'este apartado';
  };

  // El tema se usa dentro de la oración con su artículo y la contracción
  // correcta: «el delito de violación sexual», «en el delito…», «del delito…».
  const asSubject = (topic: string) => (topic === 'este apartado' ? topic : withSpanishArticle(topic));
  const within = (topic: string) =>
    topic === 'este apartado' ? 'en este apartado' : `en ${withSpanishArticle(topic)}`;
  const regarding = (topic: string) =>
    topic === 'este apartado' ? 'de este apartado' : withSpanishArticleOf(topic);

  const fromSentence = (
    item: Planechunk,
    prompt: string,
    kind: HermesQuestionKind,
  ): HermesQuestion => ({
    kind,
    prompt,
    options: [],
    correctIndex: null,
    expected: item.sentence,
    explanation: `El documento lo explica así: «${quote(item.sentence)}».`,
    sourceText: item.sentence,
    page: item.chunk.page,
    section: item.chunk.section,
    chunkIndex: item.chunk.chunkIndex,
    citations: [chunkToCitation(item.chunk, input.documentId, 'F1')],
  });

  // 1. Preguntas de comprensión y razonamiento sobre cada definición real del
  // documento. Se pide explicar, distinguir, relacionar y aplicar; nunca se
  // copia la etiqueta rota del PDF ni se pregunta «qué se indica sobre…».
  // Las preguntas de comprensión ocupan la mayor parte del examen, pero se
  // reserva espacio para los tipos objetivos que pidió el estudiante.
  const analyticalCap = Math.max(3, Math.ceil(count * 0.65));
  const openWanted = wants('definition') || wants('open') || wants('reasoning');
  if (openWanted) {
    for (let index = 0; index < definitions.length && out.length < analyticalCap; index += 1) {
      const pair = definitions[index];
      // Definición y comprensión.
      push(questionFromDefinition(pair, index, analyticalKind, input.documentId));
      // Elementos o requisitos.
      if (out.length < analyticalCap) {
        push(questionFromDefinition(pair, index + 2, analyticalKind, input.documentId));
      }
      // Razonamiento o aplicación, solo si hay espacio y el documento lo permite.
      if (out.length < analyticalCap && difficulty !== 'facil') {
        push(questionFromDefinition(pair, index + (difficulty === 'dificil' ? 4 : 3), analyticalKind, input.documentId));
      }
    }
  }

  // 2. Preguntas analíticas a partir de las estructuras que el texto sí
  // desarrolla: elementos, finalidad, causa-efecto, prohibición y sanción.
  if (openWanted) {
    const patterns: Array<{ test: RegExp; build: (topic: string) => string[] }> = [
      {
        test: /\b(?:elementos?|caracter[ií]sticas?|requisitos?|supuestos?|condiciones?|comprende|abarca|se compone)\b/i,
        build: (topic) => [
          `¿Qué elementos o requisitos deben presentarse ${within(topic)} y por qué cada uno importa?`,
          `¿Cómo se clasifican los componentes ${regarding(topic)} y cuál es el criterio de esa clasificación?`,
        ],
      },
      {
        test: /\b(?:se fundamenta|se basa|se sustenta|tiene como finalidad|sirve para|con el fin de|con la finalidad de)\b/i,
        build: (topic) => [
          `¿Qué finalidad persigue ${asSubject(topic)} y a quién protege?`,
          `¿Por qué existe ${asSubject(topic)} y cuál es su razón principal?`,
        ],
      },
      {
        test: /\b(?:porque|debido a|ya que|puesto que|en consecuencia|por lo tanto|como resultado|genera|produce|ocasiona)\b/i,
        build: (topic) => [
          `¿Qué hecho provoca qué consecuencia ${within(topic)}?`,
          `Si se alterara una condición ${regarding(topic)}, ¿qué efecto se seguiría?`,
        ],
      },
      {
        test: /\b(?:no se permite|no admite|está prohibido|se prohíbe|nadie puede)\b/i,
        build: (topic) => [
          `¿Qué conducta está prohibida ${within(topic)} y por qué se considera lesiva?`,
        ],
      },
      {
        test: /\b(?:pena será|se sanciona|se castiga|se impone|agravante|circunstancia agravante)\b/i,
        build: (topic) => [
          `¿De qué depende la gravedad de la sanción ${within(topic)}?`,
          `¿Qué circunstancias agravan el resultado ${within(topic)}? Explícalas con un ejemplo.`,
        ],
      },
    ];

    const seenPatterns = new Set<string>();
    for (const item of items) {
      if (out.length >= analyticalCap) break;
      for (const pattern of patterns) {
        if (!pattern.test.test(item.sentence)) continue;
        const topic = topicOf(item.chunk);
        for (const prompt of pattern.build(topic)) {
          if (out.length >= analyticalCap) break;
          const key = `${pattern.test.source}:${fold(topic)}`;
          if (seenPatterns.has(key)) continue;
          seenPatterns.add(key);
          push(fromSentence(item, prompt, analyticalKind));
        }
      }
    }
  }

  // 3. Comparación entre dos instituciones que el documento define.
  if (openWanted && definitions.length >= 2 && out.length < count) {
    const [first, second] = definitions;
    push(
      fromSentence(
        { chunk: first.chunk, sentence: first.sentence },
        `¿Qué diferencia hay entre ${withSpanishArticle(first.subject)} y ${withSpanishArticle(second.subject)}? Explica al menos un criterio.`,
        analyticalKind,
      ),
    );
  }

  // 4. Opción múltiple conceptual: reconocer la afirmación que el documento
  // atribuye a un concepto. Las opciones son frases reales, no inventadas.
  if (wants('multiple') && definitions.length >= 3 && out.length < count) {
    const quota = Math.max(1, Math.ceil(count * 0.25));
    let added = 0;
    for (const pair of definitions) {
      if (out.length >= count || added >= quota) break;
      const question = questionFromDefinitionChoice(pair, definitions, input.documentId);
      if (!question) continue;
      const before = out.length;
      push(question);
      if (out.length > before) added += 1;
    }
  }

  // 5. Verdadero/falso construido intercambiando dos sujetos reales del
  // documento, para que la frase alterada siga siendo gramatical.
  if (wants('truefalse') && definitions.length >= 2 && out.length < count) {
    for (let index = 0; index < definitions.length && out.length < count; index += 1) {
      const a = definitions[index];
      const b = definitions[(index + 1) % definitions.length];
      push(questionFromSwappedDefinition(a, b, input.documentId));
    }
  }

  // 6. Relacionar conceptos con sus definiciones, solo si hay al menos dos.
  if (wants('match') && definitions.length >= 2 && out.length < count) {
    const pairs = definitions.slice(0, Math.min(3, definitions.length));
    const left = pairs.map((pair, index) => `${index + 1}. ${pair.subject}`).join('\n');
    const right = shuffle(pairs.map((pair, index) => `${String.fromCharCode(65 + index)}. ${quote(pair.predicate, 150)}`)).join('\n');
    const expected = pairs.map((pair) => `${pair.subject}: «${quote(pair.predicate, 150)}»`).join('\n');
    const first = pairs[0];
    push({
      kind: 'match',
      prompt: `Relaciona cada concepto con la afirmación que el documento le atribuye:\n\n${left}\n\n${right}`,
      options: [],
      correctIndex: null,
      expected,
      explanation:
        'Cada relación correcta aparece en el documento: la afirmación de la derecha corresponde al concepto de la izquierda según el texto.',
      sourceText: pairs.map((pair) => pair.sentence).join(' '),
      page: first.chunk.page,
      section: first.chunk.section,
      chunkIndex: first.chunk.chunkIndex,
      citations: pairs.map((pair, index) => chunkToCitation(pair.chunk, input.documentId, `F${index + 1}`)),
    });
  }

  // 7. Completar espacios solo si el estudiante lo pidió expresamente. No se
  // usa para opción múltiple: una pregunta de opción múltiple debe evaluar una
  // idea, no obligar a adivinar una palabra suelta.
  if (wants('cloze') && out.length < count) {
    let added = 0;
    for (const item of items) {
      if (out.length >= count || added >= 2) break;
      const before = out.length;
      push(questionFromCloze(item, pool, input.documentId, 'cloze'));
      if (out.length > before) added += 1;
    }
  }

  // 8. Si todavía falta cobertura, se plantean preguntas analíticas sobre los
  // apartados que no se han tocado. Nunca se rellena con frases para copiar.
  if (out.length < count) {
    const prompts = [
      (topic: string) => `¿Qué problema jurídico plantea ${asSubject(topic)} y con qué regla lo resuelve?`,
      (topic: string) => `¿Qué hechos, sujetos y consecuencias distingue ${asSubject(topic)}? Organízalos y explícalos.`,
      (topic: string) => `¿Qué requisito, si faltara ${within(topic)}, cambiaría la conclusión? Justifica.`,
      (topic: string) => `¿Cómo resumirías ${asSubject(topic)} en un esquema de causa, regla y consecuencia?`,
      (topic: string) => `¿Cómo aplicarías lo que regula ${asSubject(topic)} a un caso concreto?`,
      (topic: string) => `¿Qué idea ${regarding(topic)} es la más difícil de aplicar y por qué?`,
    ];
    let turn = 0;
    for (const item of items) {
      if (out.length >= count) break;
      const topic = topicOf(item.chunk);
      const prompt = prompts[turn % prompts.length](topic);
      turn += 1;
      push(fromSentence(item, prompt, analyticalKind));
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
  const prompt = normalizeQuestionText(typeof raw.prompt === 'string' ? raw.prompt.trim() : '');
  if (prompt.length < 12 || prompt.length > 2200) return null;
  // Revisión final: escritura natural, sin rótulos del PDF, sin fórmulas
  // artificiales y con una sola idea comprensible.
  if (
    !isQuestionAcceptable(prompt, {
      allowDefinition: kind === 'definition',
      requireQuestionMark: kind !== 'cloze' && kind !== 'match',
    })
  ) {
    return null;
  }
  const chunkVocabulary = buildVocabulary(chunk.text ?? '');
  if ((prompt.match(/\p{L}{15,}/gu) ?? []).some((token: string) => !chunkVocabulary.has(fold(token)))) return null;

  let options: string[] = Array.isArray(raw.options)
    ? raw.options
        .filter((o: unknown) => typeof o === 'string')
        .map((o: string) => normalizeSpanishText(o.trim()))
        .filter(Boolean)
        .slice(0, 6)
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
