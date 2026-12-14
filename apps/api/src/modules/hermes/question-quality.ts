/**
 * Revisión final de las preguntas de Hermes.
 *
 * Todo enunciado pasa por aquí antes de mostrarse, venga del modelo o del
 * generador local. Se corrige la escritura (mayúsculas mezcladas, rótulos de
 * PDF, tildes) y se descarta lo que no se entiende de una sola lectura o no
 * evalúa contenido jurídico real.
 */
import { foldText, normalizeSpanishText, repeatsSameConcept } from '../../lib/text.js';

/** El texto se usa para preguntar, nunca para hablar de la evaluación. */
export function isMetaQuestion(question: string): boolean {
  const folded = foldText(question);
  if (/\b(?:cuestionario|autoevaluacion|hoja de respuestas|clave de respuestas)\b/.test(folded)) return true;
  if (/\bpreguntas?\b/.test(folded)) {
    if (
      /\b(?:la|esta|esa|dicha|anterior|siguiente|primera|segunda|tercera|ultima|del|de la|de las|este|ese)\s+preguntas?\b/.test(
        folded,
      )
    ) {
      return true;
    }
    if (/^(?:que|cual|como|por que|para que|cuando|donde|quien|cuantas?)\b.{0,45}\bpreguntas?\b/.test(folded)) {
      return true;
    }
  }
  return false;
}

/**
 * Preguntar «¿qué es…?» por un término que el propio apartado ya nombra no
 * evalúa el contenido. Se permite cuando la pregunta pide algo más (elementos,
 * función, consecuencias) o cuando el examen pidió expresamente una definición.
 */
export function isBasicDefinitionQuestion(question: string): boolean {
  const value = question.replace(/\s+/g, ' ').trim();
  if (/c[oó]mo le explicar[ií]as a un compa[nñ]ero/i.test(value)) return true;
  if (/\bc[oó]mo explicar[ií]as\b[^?]{0,90}\b(?:en clase|ense[nñ]arlo|a alguien)\b/i.test(value)) {
    return true;
  }
  if (
    /\b(?:qu[eé] es|qu[eé] significa|qu[eé] se entiende por|c[oó]mo se define|define)\s+«[^»]{2,70}»/iu.test(
      value,
    )
  ) {
    return true;
  }
  if (/^\s*¿?\s*(?:define|defina)\s+«[^»]{2,70}»/iu.test(value)) return true;
  return false;
}

const ARTIFICIAL_OPENING =
  /^(?:El texto (?:sostiene|afirma|dice|señala|indica|explica) que|Según (?:el|lo que) (?:texto|documento|material)|De acuerdo con (?:el|lo que) (?:texto|documento)|Considerando lo desarrollado|En relación con lo desarrollado|Como se (?:vio|mencionó|indicó) (?:en|antes))/i;

const ARTIFICIAL_PHRASE =
  /(?:¿Qué consecuencia se sigue de esa afirmación|lo desarrollado en el apartado|en el apartado de la|se\s+indica\s+sobre|c[oó]mo\s+se\s+define\s+o\s+qu[eé])/i;

/**
 * Rótulo del PDF pegado delante de una oración: una minúscula, un conector y
 * una mayúscula que inicia una frase («…también El bien jurídico…»).
 */
const GLUED_HEADING =
  /\p{Ll}\s+(?:El|La|Los|Las|Un|Una|Este|Esta|Estos|Estas|Ese|Esa|Todo|Toda|Todos|Todas|Cuando|Si|No|En|Para|Con|Por|Se|Su|Sus|Al|Del)\s+\p{Ll}/u;

// Palabras que describen el molde de la pregunta, no su contenido. Se ignoran
// al comparar dos enunciados para detectar el mismo tema repetido.
const SIMILAR_STOPWORDS = new Set(
  (
    'que cual cuales como por para diferencia diferencias explica explicar criterio criterios importante ' +
    'importancia caso casos concreto concreta riesgo afecta afectan vulnera vulneran protege protegen papel ' +
    'cumple cumplen funcion funciones elemento elementos requisito requisitos presentar presentarse porque ' +
    'cada importa importan hechos sujetos consecuencias distingue organizalos resumirias esquema causa regla ' +
    'consecuencia aplicarias aplicar real afirma afirmacion correcta correcto segun documento texto senala ' +
    'sostiene menciona principal principales ejemplo ejemplos relacion relaciona finalidad proposito ' +
    'de la el los las un una unos unas y o u en con sin al del su sus se lo le les mas pero si no ni ' +
    'tambien ademas incluso asimismo entonces pues'
  ).split(/\s+/),
);

function similarityTerms(value: string): Set<string> {
  const out = new Set<string>();
  for (const word of foldText(value).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)) {
    if (word.length < 4 || SIMILAR_STOPWORDS.has(word)) continue;
    out.add(word.slice(0, 6));
  }
  return out;
}

/** Grado de solapamiento (0–1) entre las ideas centrales de dos preguntas. */
export function questionSimilarity(left: string, right: string): number {
  const a = similarityTerms(left);
  const b = similarityTerms(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const term of a) if (b.has(term)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/** ¿Dos enunciados preguntan, en el fondo, lo mismo? */
export function areSimilarQuestions(left: string, right: string): boolean {
  return questionSimilarity(left, right) >= 0.7;
}

/**
 * Corrige el enunciado sin cambiar su contenido: quita rótulos, arregla
 * mayúsculas y tildes, limpia espacios y cierra con interrogante cuando
 * corresponde.
 */
export function normalizeQuestionText(value: string): string {
  let out = normalizeSpanishText(value)
    .replace(/[•▪◦‣·]+/gu, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/([¿¡])[ \t]+/g, '$1')
    .trim();

  // Un enunciado interrogativo sin signo final se cierra aquí.
  if (
    out &&
    !out.endsWith('?') &&
    /(?:^|\s)(?:qué|cómo|cuál|cuáles|por qué|para qué|en qué|de qué|quién|quiénes|dónde|cuándo|cuánto|cuántos|cuántas)\b/i.test(
      out,
    )
  ) {
    out = `${out.replace(/[.]+$/, '')}?`;
  }
  return out;
}

export type QuestionReviewOptions = {
  /** Un examen puede pedir preguntas de definición de forma explícita. */
  allowDefinition?: boolean;
  /** Las de completar y las de relacionar no llevan signo de interrogación. */
  requireQuestionMark?: boolean;
};

/** Enumera los defectos que impiden mostrar una pregunta tal como está. */
export function questionProblems(value: string, options: QuestionReviewOptions = {}): string[] {
  const text = value.trim();
  const problems: string[] = [];
  if (text.length < 15) problems.push('demasiado-corta');
  if (options.requireQuestionMark !== false && !text.includes('?')) problems.push('sin-interrogante');
  if (/[•▪◦‣·]/u.test(text)) problems.push('vineta');
  // Rótulo en caja alta pegado al enunciado.
  if (/(?:\p{Lu}{2,}\s+){1,}\p{Lu}{2,}/u.test(text)) problems.push('rotulo-en-mayusculas');
  // Mayúscula después de minúscula dentro de la misma palabra («bIEN»).
  if (/[\p{L}]*[\p{Ll}]\p{Lu}/u.test(text)) problems.push('mayusculas-mezcladas');
  if (/\p{L}{24,}/u.test(text)) problems.push('texto-pegado');
  if ((text.match(/¿/g) ?? []).length > 1) problems.push('varias-preguntas');
  if (text.length > 280) problems.push('demasiado-larga');
  if (ARTIFICIAL_OPENING.test(text)) problems.push('formula-artificial');
  if (ARTIFICIAL_PHRASE.test(text)) problems.push('formula-artificial');
  // Rótulo del PDF pegado al enunciado.
  if (GLUED_HEADING.test(text)) problems.push('rotulo-pegado');
  // Título de sección incrustado: «en el artículo 175°. Violación sexual…».
  if (/\bart[ií]culo\s+\d+[°º]?\.\s+\p{Lu}/u.test(text)) problems.push('rotulo-de-seccion');
  // La misma idea repetida dos veces dentro de la pregunta.
  if (repeatsSameConcept(text)) problems.push('repite-concepto');
  return problems;
}

/** ¿Se puede mostrar esta pregunta al estudiante? */
export function isQuestionAcceptable(value: string, options: QuestionReviewOptions = {}): boolean {
  const text = value.trim();
  if (!text) return false;
  if (isMetaQuestion(text)) return false;
  if (!options.allowDefinition && isBasicDefinitionQuestion(text)) return false;
  return questionProblems(text, options).length === 0;
}

/**
 * Devuelve el término en minúscula natural con su artículo: «el bien jurídico
 * protegido», «la conducta típica», «los bienes jurídicos». Evita frases como
 * «de «Bien Jurídico Protegido»» dentro de una pregunta.
 */
export function withSpanishArticle(term: string): string {
  const bare = term.replace(/^(?:el|la|los|las|un|una)\s+/i, '');
  const low = bare ? bare.charAt(0).toLocaleLowerCase('es') + bare.slice(1) : bare;
  const head = low.split(/\s+/)[0] ?? low;
  const feminine = /(?:a|ci[oó]n|si[oó]n|dad|tad|tud|umbre|ie|is)$/u.test(head);
  const plural = /s$/u.test(head) && !/(?:is|us)$/u.test(head);
  if (plural) return `${feminine ? 'las' : 'los'} ${low}`;
  return `${feminine ? 'la' : 'el'} ${low}`;
}

/** «del bien jurídico», «de la conducta típica», «de los bienes». */
export function withSpanishArticleOf(term: string): string {
  const withArticle = withSpanishArticle(term);
  if (withArticle.startsWith('el ')) return `del ${withArticle.slice(3)}`;
  if (withArticle.startsWith('los ')) return `de los ${withArticle.slice(4)}`;
  return `de ${withArticle}`;
}
