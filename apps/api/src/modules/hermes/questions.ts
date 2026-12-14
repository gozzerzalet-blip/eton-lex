/**
 * Generación de exámenes y corrección de Hermes.
 *
 * La IA propone preguntas y correcciones, pero SIEMPRE se le entrega el texto
 * literal del documento como única fuente. Todo lo que devuelve se valida:
 * - la pregunta debe referirse a un fragmento concreto;
 * - la página y la sección se toman del fragmento, nunca del modelo;
 * - si la explicación no se apoya en el texto, se sustituye por la cita literal.
 *
 * Si el proveedor de IA falla o no está configurado, se usa el generador
 * extractivo y la corrección determinista de `grounding.ts`. Nunca se rellena
 * con conocimiento externo ni se simula una respuesta.
 */
import { config } from '../../config.js';
import crypto from 'node:crypto';
import { streamChat, type ChatMessage } from '../ai/providers.js';
import { researchWeb, type WebSource } from '../ai/web.js';
import { OFFICIAL_DOMAINS } from '../ai/intent.js';
import {
  buildVocabulary,
  cleanSectionTitle,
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
import { questionCacheKey, readQuestionCache, writeQuestionCache } from './question-cache.js';
import {
  buildExtractiveQuestions,
  contentTerms,
  fold,
  gradeWithDocument,
  normalizeModelQuestion,
  parseJsonArray,
  parseJsonObject,
  queryTerms,
  quote,
  splitSentences,
  type GradeResult,
  type HermesChunk,
  type HermesCitation,
  type HermesQuestion,
  type HermesQuestionKind,
  type Verdict,
} from './grounding.js';

const ALL_KINDS: HermesQuestionKind[] = ['multiple', 'truefalse', 'cloze', 'open', 'definition', 'reasoning', 'match'];

export const NO_INFO_ANSWER =
  'No encuentro esa información en los documentos que me proporcionaste. ¿Quieres que revisemos juntos otra sección?';

const KIND_LABEL: Record<HermesQuestionKind, string> = {
  multiple: 'opción múltiple',
  truefalse: 'verdadero o falso',
  cloze: 'completar espacios',
  open: 'pregunta abierta',
  definition: 'definición',
  reasoning: 'razonamiento',
  match: 'relacionar conceptos',
};

/** Dos preguntas son la misma si comparten casi todas sus ideas centrales. */
function similarQuestion(a: string, b: string): boolean {
  return areSimilarQuestions(a, b);
}

/**
 * Solo descarta una pregunta si realmente copia la del documento. No basta con
 * compartir un concepto: una pregunta analítica sobre el mismo tema es válida.
 */
function copiesSourceQuestion(question: string, source: string): boolean {
  if (questionKey(question) === questionKey(source)) return true;
  const left = new Set(contentTerms(question).map((term) => term.slice(0, 6)));
  const right = new Set(contentTerms(source).map((term) => term.slice(0, 6)));
  if (left.size < 3 || right.size < 3) return false;
  let shared = 0;
  for (const term of left) if (right.has(term)) shared += 1;
  return shared / Math.max(left.size, right.size) >= 0.75;
}

export function withoutRepeats(questions: HermesQuestion[], avoid: string[] | undefined): HermesQuestion[] {
  if (!avoid || avoid.length === 0) return questions;
  return questions.filter((question) => !avoid.some((used) => similarQuestion(question.prompt, used)));
}

async function askModel(
  messages: ChatMessage[],
  signal?: AbortSignal,
  onDelta?: (delta: string) => void,
  maxTokens?: number,
  options?: { retryOnLimit?: boolean },
): Promise<string> {
  const timeout = AbortSignal.timeout(90_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let text = '';
  for await (const delta of streamChat(messages, combined, undefined, maxTokens, options)) {
    text += delta;
    onDelta?.(delta);
  }
  return text;
}

/**
 * Igual que `askModel`, pero reutiliza la respuesta ya guardada para el mismo
 * contenido. Es lo que permite que la IA siga siendo la fuente principal con un
 * plan gratuito: un apartado se genera una vez y luego se sirve desde SQLite.
 * El llamador decide cuándo guardar: solo se cachea lo que luego resultó útil.
 */
async function askModelCached(
  kind: string,
  payload: unknown,
  messages: ChatMessage[],
  signal?: AbortSignal,
  maxTokens?: number,
  options?: { retryOnLimit?: boolean },
): Promise<{ text: string; key: string; cached: boolean }> {
  const key = questionCacheKey(kind, payload);
  const cached = readQuestionCache(key);
  if (cached !== null) return { text: cached, key, cached: true };
  const text = await askModel(messages, signal, undefined, maxTokens, options);
  return { text, key, cached: false };
}

/**
 * Presupuesto de salida para las preguntas. Antes todo compartía el límite
 * general (900 tokens): un examen de 8 preguntas con explicación se truncaba
 * a mitad del JSON y acababa usando el respaldo literal. Con este cálculo cada
 * lote cabe completo, sin subir el límite del chat normal.
 */
function questionBudget(count: number): number {
  return Math.max(config.ai.maxTokens, Math.min(4_000, 500 + count * 190));
}

function sourceBlock(chunks: HermesChunk[], documentName: string): string {
  const budgetPerChunk = Math.max(900, Math.min(2200, Math.floor(config.ai.contextChars / Math.max(chunks.length, 1))));
  return chunks
    .map((chunk, index) => {
      const where = [chunk.page ? `página ${chunk.page}` : 'página no delimitada', chunk.section ? `sección ${chunk.section}` : null]
        .filter(Boolean)
        .join(', ');
      return `[S${index + 1}] ${documentName} — ${where}\n${quote(chunk.text, budgetPerChunk)}`;
    })
    .join('\n\n');
}

/**
 * Deja solo el contenido expositivo. Hermes debe preguntar por lo que el
 * material enseña, no por las preguntas, cuestionarios o ejercicios que el
 * propio archivo ya trae. Se eliminan las líneas y oraciones interrogativas
 * antes de enviar el texto al modelo y antes de usar el generador literal.
 */
export function informativeText(text: string): string {
  const repaired = repairText(text);
  const lines = repaired
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .filter((line) => !isQuizInstruction(line));

  return stripGluedHeading(
    lines
      .join(' ')
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean)
      .filter((sentence) => !isQuizInstruction(sentence) && !/\?\s*$/.test(sentence))
      .join(' '),
  )
    .trim();
}

const QUIZ_INSTRUCTION =
  /^(?:cuestionario|autoevaluaci[oó]n|evaluaci[oó]n|actividad(?:es)?|ejercicios?|pr[aá]cticas?|taller|tarea|consigna|preguntas?|responde|resuelve|marca|selecciona|completa|lee\s+y\s+responde)\b/i;

function isQuizInstruction(value: string): boolean {
  return QUIZ_INSTRUCTION.test(value.trim());
}

function kindsForRequest(types: string[], mode: string, difficulty: string): HermesQuestionKind[] {
  const requested = types.filter((t): t is HermesQuestionKind => ALL_KINDS.includes(t as HermesQuestionKind));
  if (requested.length) return requested;
  if (mode === 'socratico') return ['open', 'definition', 'reasoning'];
  if (mode === 'examen') return ['multiple', 'truefalse', 'open'];
  if (mode === 'repaso') return ['multiple', 'cloze', 'truefalse', 'definition'];
  if (mode === 'memorizacion') return ['cloze', 'definition', 'truefalse'];
  if (mode === 'profesor') return ['definition', 'open'];
  if (mode === 'dificil') return ['reasoning', 'open', 'cloze'];
  return difficulty === 'facil'
    ? ['multiple', 'truefalse', 'definition']
    : ['multiple', 'truefalse', 'definition', 'open', 'cloze'];
}

/**
 * Prepara las fuentes para preguntar: quita cuestionarios y consignas y
 * conserva solo la información expositiva. Si un fragmento queda vacío, no se
 * usa como fuente; nunca se rellena con las preguntas del propio material.
 */
function informativeChunks(chunks: HermesChunk[]): HermesChunk[] {
  return chunks
    .map((chunk) => ({ ...chunk, text: informativeText(chunk.text) }))
    .filter((chunk) => chunk.text.length >= 60);
}

export async function generateQuestions(input: {
  chunks: HermesChunk[];
  documentId: string;
  documentName: string;
  count: number;
  difficulty: 'facil' | 'intermedio' | 'dificil';
  mode: string;
  types: string[];
  /** Preguntas que ya se usaron en clase y no deben repetirse en el examen. */
  avoid?: string[];
  signal?: AbortSignal;
}): Promise<{ questions: HermesQuestion[]; generatedBy: 'ai' | 'fallback'; note: string | null }> {
  const kinds = kindsForRequest(input.types, input.mode, input.difficulty);
  const chunks = informativeChunks(input.chunks);
  const fallback = () =>
    buildExtractiveQuestions({
      chunks,
      documentId: input.documentId,
      documentName: input.documentName,
      count: input.count,
      difficulty: input.difficulty,
      requestedKinds: kinds,
    });

  if (!config.ai.configured) {
    return {
      questions: fallback(),
      generatedBy: 'fallback',
      note: 'Preguntas creadas con el contenido del documento.',
    };
  }
  if (chunks.length === 0) {
    return {
      questions: [],
      generatedBy: 'fallback',
      note: 'El material no contiene información expositiva suficiente: solo preguntas, consignas o ejercicios. Hermes no pregunta sobre las preguntas del documento.',
    };
  }

  // Se conservan todas las fuentes seleccionadas (hasta 12), no solo las
  // primeras: así el examen puede recorrer el documento completo. Si hay más
  // fuentes que preguntas, el modelo debe repartirlas y no quedarse en el inicio.
  const selected = chunks.slice(0, Math.min(12, Math.max(4, chunks.length)));
  const prompt = [
    'FUENTES REALES DEL ESTUDIANTE (única base permitida):',
    sourceBlock(selected, input.documentName),
    '',
    `TAREA: actúa como un profesor universitario de Derecho y crea ${input.count} preguntas de examen sobre el contenido anterior.`,
    `Dificultad: ${input.difficulty}. Modo de estudio: ${input.mode}.`,
    `Tipos permitidos: ${kinds.map((k) => `${k} (${KIND_LABEL[k]})`).join(', ')}.`,
    '',
    'COBERTURA OBLIGATORIA:',
    `- Hay ${selected.length} fuentes [S1]…[S${selected.length}]. Recórrelas TODAS antes de terminar.`,
    '- Reproduce el orden del documento: primero conceptos básicos, luego elementos y clasificaciones, después diferencias, casos y razonamiento.',
    '- No hagas dos preguntas de la misma fuente si todavía hay fuentes sin usar.',
    '- Si el documento enumera agravantes, requisitos, modalidades o numerales, pregunta por cada uno de forma individual, sin omitir ninguno.',
    '- Si el documento compara o enumera conceptos, incluye al menos una pregunta de diferencias, una de relación causa-efecto y una de aplicación a un caso.',
    '',
    'REGLAS OBLIGATORIAS:',
    '1. Cada pregunta debe responderse únicamente con la información de una fuente [S#].',
    '2. No uses conocimiento externo, no completes datos ausentes y no inventes páginas, artículos, penas ni secciones.',
    '3. Para opción múltiple, completar y verdadero/falso, incluye opciones y correctIndex.',
    '4. Para verdadero/falso usa exactamente las opciones ["Verdadero","Falso"].',
    '5. En preguntas abiertas, la respuesta esperada debe ser una paráfrasis fiel de la fuente.',
    '6. En "reasoning", relaciona dos datos que aparezcan realmente en la misma fuente y pide justificar una consecuencia.',
    '7. No repitas preguntas ni uses la misma frase dos veces.',
    '8. "source" es el número de la fuente [S#] (1, 2, 3…).',
    '9. Al menos la mitad de las preguntas deben pedir razonar, explicar por qué, diferenciar, relacionar o aplicar a un caso; no todas pueden ser de memoria.',
    '10. Redacta como un profesor: claro, natural y jurídicamente correcto. Evita preguntas infantiles, ambiguas o que junten varias preguntas en una.',
    '11. Escribe en español normal: una sola mayúscula al inicio, minúsculas en los nombres comunes y tildes correctas. Nunca copies encabezados en caja alta («BIEN JURIDICO PROTEGIDO») ni rótulos con viñetas dentro del enunciado.',
    '12. Cada pregunta debe entenderse a la primera, con palabras sencillas y una sola idea. La dificultad debe estar en el razonamiento jurídico, no en la redacción.',
    '13. PROHIBIDO el molde «Según el documento, ¿cómo se define o qué se indica sobre…?», «El texto sostiene que…» y «¿Qué consecuencia se sigue de esa afirmación?». Pregunta directamente, como lo haría un profesor en clase.',
    '14. PROHIBIDO preguntar «¿Qué es…?», «¿Qué significa…?» o «¿Cómo le explicarías qué es…?» sobre un término que el apartado ya nombra. El nombre del concepto ya se conoce: evalúa lo que el texto afirma sobre él (requisitos, diferencias, consecuencias, casos límite), no su significado obvio.',
    '15. Escribe los conceptos limpios: sin viñetas pegadas, sin numeración rota y sin palabras unidas («•Eldelitobasede»).',
    '16. "explanation" debe ser breve (una sola frase) para que el JSON quepa completo.',
    '17. No preguntes sobre las preguntas, el cuestionario o los ejercicios que aparezcan en el material: usa solo sus afirmaciones expositivas.',
    ...(input.avoid && input.avoid.length > 0
      ? [
          '18. PROHIBIDO repetir o parafrasear estas preguntas que ya se trabajaron en clase:',
          ...input.avoid.slice(0, 40).map((question) => `- ${question}`),
          'Formula preguntas nuevas sobre los mismos temas, desde otro ángulo.',
        ]
      : []),
    '',
    'FORMATO DE SALIDA: SOLO un arreglo JSON válido, sin markdown ni texto adicional:',
    '[{"kind":"multiple|truefalse|cloze|open|definition|reasoning|match","prompt":"...","options":["..."],"correctIndex":0,"expected":"...","explanation":"...","source":1}]',
    'Para preguntas abiertas usa "options":[] y "correctIndex":null.',
  ].join('\n');

  try {
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          'Eres Hermes, un profesor universitario de Derecho exigente, claro y justo. Solo puedes usar los fragmentos que recibes. ' +
          'Pregunta únicamente por el contenido del documento: nada sobre el profesor, el curso, la universidad ni la evaluación. ' +
          'Formula preguntas variadas, progresivas y bien redactadas; al menos la mitad deben exigir razonar, diferenciar o aplicar. ' +
          'Nunca preguntes «qué es» o «qué significa» un término que el propio apartado ya nombra: pregunta por sus requisitos, diferencias, consecuencias y casos límite. ' +
          'Prohibido usar el molde «Según el documento, ¿cómo se define o qué se indica sobre…?» o copiar etiquetas rotas del PDF. ' +
          'Si algo no está en los fragmentos, no lo preguntes. Devuelve exclusivamente JSON válido.',
      },
      { role: 'user', content: prompt },
    ];
    const budget = questionBudget(input.count);
    const { text: raw, key: cacheKey } = await askModelCached(
      'exam',
      { messages, maxTokens: budget, count: input.count },
      messages,
      input.signal,
      budget,
    );

    const parsed = parseJsonArray(raw);
    const valid: HermesQuestion[] = [];
    const used = new Set<string>();
    const usedSources = new Set<number>();
    for (const item of parsed) {
      const index = Number(item?.source) - 1;
      const chunk = selected[index];
      if (!chunk) continue;
      const question = normalizeModelQuestion(item, chunk, input.documentId);
      if (!question) continue;
      if (
        !isQuestionAcceptable(question.prompt, {
          allowDefinition: question.kind === 'definition',
          requireQuestionMark: question.kind !== 'cloze' && question.kind !== 'match',
        })
      ) {
        continue;
      }
      const key = question.prompt.toLowerCase();
      if (used.has(key)) continue;
      if (valid.some((existing) => similarQuestion(existing.prompt, question.prompt))) continue;
      if (input.avoid?.some((existing) => similarQuestion(question.prompt, existing))) continue;
      used.add(key);
      usedSources.add(index);
      valid.push(question);
      if (valid.length >= input.count) break;
    }

    if (valid.length > 0) {
      // La respuesta produjo preguntas utilizables: recién ahora se guarda para
      // no envenenar la caché con un JSON truncado o vacío.
      writeQuestionCache(cacheKey, raw);
      // Si el modelo no alcanzó el total o dejó fuentes sin tocar, se completa
      // con preguntas literales de esos apartados. Nunca se inventa contenido:
      // se usan frases reales del documento para que la cobertura no quede a
      // medias cuando el proveedor responde menos de lo pedido.
      let questions = valid.slice(0, input.count);
      const unused = selected.filter((_, index) => !usedSources.has(index));
      if (questions.length < input.count) {
        const needed = input.count - questions.length;
        const extra = buildExtractiveQuestions({
          chunks: unused.length > 0 ? unused : selected,
          documentId: input.documentId,
          documentName: input.documentName,
          count: needed,
          difficulty: input.difficulty,
          requestedKinds: kinds,
        });
        const prompts = new Set(questions.map((question) => question.prompt.toLowerCase()));
        for (const question of extra) {
          if (questions.length >= input.count) break;
          if (prompts.has(question.prompt.toLowerCase())) continue;
          if (questions.some((existing) => similarQuestion(existing.prompt, question.prompt))) continue;
          prompts.add(question.prompt.toLowerCase());
          questions.push(question);
        }
      }

      const filled = questions.length > valid.length;
      const uncovered = selected.length - usedSources.size;
      return {
        questions,
        generatedBy: 'ai',
        note:
          questions.length < input.count
            ? `La IA generó ${valid.length} preguntas verificables; no se añadieron preguntas inventadas hasta completar ${input.count}.`
            : filled
              ? `La IA generó ${valid.length} preguntas y se completó la cobertura con ${questions.length - valid.length} preguntas de refuerzo${uncovered > 0 ? ` de ${uncovered} apartado(s) que faltaban` : ''}.`
              : null,
      };
    }

    const extracted = fallback();
    return {
      questions: extracted,
      generatedBy: 'fallback',
      note: 'Preguntas creadas con el contenido del documento.',
    };
  } catch (err) {
    console.warn('[hermes] generación con IA no disponible:', (err as Error).message);
    return {
      questions: fallback(),
      generatedBy: 'fallback',
      note: 'Preguntas creadas con el contenido del documento.',
    };
  }
}

/**
 * Preguntas abiertas de tutoría redactadas por el modelo. Se usan al pedir
 * «Mejorar preguntas» y para completar en segundo plano un apartado que aún
 * solo tiene el lote determinista. El resultado pasa por las mismas reglas de
 * limpieza que el resto de Hermes; si el modelo falla, se devuelve [] y el
 * llamador conserva las preguntas locales.
 */
export async function generateTutorQuestionsWithAI(input: {
  title: string;
  text: string;
  count: number;
  signal?: AbortSignal;
  /** Reintenta cuando el plan gratuito pide esperar (solo en segundo plano). */
  retryOnLimit?: boolean;
}): Promise<string[]> {
  if (!config.ai.configured) return [];
  const source = informativeText(input.text);
  if (source.length < 120) return [];
  const title = cleanConcept(input.title) || 'este apartado';
  const prompt = [
    'TEXTO DEL APARTADO (única fuente permitida):',
    quote(source, Math.min(12_000, Math.max(2_500, config.ai.contextChars))),
    '',
    `TAREA: actúa como un profesor universitario de Derecho y redacta exactamente ${input.count} preguntas abiertas sobre este apartado.`,
    `El apartado se llama «${title}».`,
    '',
    'CÓMO PREGUNTAR:',
    '1. Sigue un orden progresivo: función del concepto en el problema, elementos o requisitos, diferencias, causas y consecuencias, aplicación a un caso y razonamiento crítico.',
    '2. Al menos la mitad deben empezar por «Por qué», «Qué pasaría si», «En qué se diferencia», «Cómo aplicarías» o «Qué consecuencia tiene».',
    '3. Cada pregunta debe ser autosuficiente: quien la lea debe saber qué concepto jurídico se evalúa.',
    '4. Usa el vocabulario del texto. No inventes artículos, penas, cifras, sujetos ni hechos que no aparezcan.',
    '5. No preguntes por el título, la página, el autor, el curso ni por el cuestionario o los ejercicios del material.',
    '6. PROHIBIDO preguntar «¿Qué es…?», «¿Qué significa…?», «¿Cómo le explicarías a un compañero qué es…?» o «Define…» sobre un término que el apartado ya nombra. El nombre del concepto ya se sabe: pregunta por lo que el texto afirma sobre él, no por su significado obvio.',
    '7. Ancla cada pregunta en una afirmación concreta del apartado (una tesis, un requisito, una distinción, un ejemplo, una consecuencia) y haz que el alumno razone sobre esa afirmación. Nada de preguntas genéricas que servirían para cualquier tema.',
    '8. Escribe en español normal: mayúscula solo al inicio y en nombres propios, minúsculas en los nombres comunes, tildes correctas. No copies encabezados ni rótulos del PDF.',
    '9. Cada pregunta debe entenderse a la primera y pedir una sola idea. La dificultad está en el razonamiento jurídico, no en la redacción.',
    '10. Prohibidos «Según el documento…», «El texto sostiene que…» y «¿Qué consecuencia se sigue de esa afirmación?». Pregunta directamente.',
    '11. Escribe los conceptos limpios: sin viñetas, sin MAYÚSCULAS de rótulo y sin palabras unidas.',
    '12. No repitas la misma pregunta ni juntes dos preguntas en una.',
    '',
    'FORMATO: SOLO un arreglo JSON de cadenas, sin markdown ni texto adicional:',
    '["¿...?", "¿...?"]',
  ].join('\n');

  try {
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          'Eres Hermes, un profesor universitario de Derecho exigente y claro. Solo puedes usar el texto que recibes. ' +
          'Formula preguntas que obliguen a comprender, relacionar y aplicar, no a repetir etiquetas. ' +
          'Nunca preguntes qué es o qué significa un término que el propio texto ya nombra: pregunta por sus requisitos, diferencias, consecuencias y casos límite. ' +
          'Escribe en español natural, con mayúsculas y tildes correctas, sin rótulos del PDF y sin frases artificiales. ' +
          'Devuelve exclusivamente JSON válido.',
      },
      { role: 'user', content: prompt },
    ];
    const budget = questionBudget(input.count);
    const { text: raw, key: cacheKey } = await askModelCached(
      'tutor',
      { title, source, count: input.count, maxTokens: budget },
      messages,
      input.signal,
      budget,
      { retryOnLimit: input.retryOnLimit },
    );
    const parsed = parseJsonArray(raw);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const value =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && typeof (item as { prompt?: unknown }).prompt === 'string'
            ? String((item as { prompt: string }).prompt)
            : '';
      const question = normalizeQuestionText(cleanTutorText(value));
      if (!isQuestionAcceptable(question)) continue;
      if (/\p{L}{24,}|_{2,}|\uFFFD/u.test(question)) continue;
      const key = questionKey(question);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(question);
      if (out.length >= input.count) break;
    }
    const final = finalizeQuestions(source, out);
    if (final.length > 0) writeQuestionCache(cacheKey, raw);
    return final;
  } catch (err) {
    console.warn('[hermes] no se pudieron generar preguntas de tutoría con IA:', (err as Error).message);
    return [];
  }
}

function inferVerdict(value: unknown): Verdict | null {
  return value === 'correct' || value === 'partial' || value === 'incorrect' || value === 'unclear' ? value : null;
}

/**
 * Corrige una respuesta abierta. La IA recibe la pregunta, la respuesta del
 * estudiante y el fragmento literal. Si su veredicto contradice la evidencia
 * (por ejemplo, acepta una respuesta vacía o sin relación), se usa la
 * corrección determinista.
 */
export async function gradeOpenAnswer(input: {
  question: {
    kind: HermesQuestionKind;
    prompt: string;
    expected: string;
    sourceText: string;
    page: number | null;
    section: string | null;
    citations: HermesCitation[];
    options: string[];
    correctIndex: number | null;
  };
  answerText: string;
  answerIndex?: number | null;
  oral?: boolean;
  signal?: AbortSignal;
}): Promise<GradeResult> {
  const base = gradeWithDocument(
    {
      kind: input.question.kind,
      options: input.question.options,
      correctIndex: input.question.correctIndex,
      expected: input.question.expected,
      sourceText: input.question.sourceText,
      page: input.question.page,
      section: input.question.section,
      citations: input.question.citations,
    },
    { text: input.answerText, index: input.answerIndex ?? null },
  );

  const answer = input.answerText.trim();
  const hasChoice = input.answerIndex !== null && input.answerIndex !== undefined;
  if (!answer && !hasChoice) {
    return {
      ...base,
      verdict: 'incorrect',
      score: 0,
      feedback: 'No se registró ninguna respuesta. El documento dice: «' + quote(input.question.sourceText) + '».',
    };
  }
  if (input.oral && answer.split(/\s+/).filter(Boolean).length < 2) {
    return {
      ...base,
      verdict: 'unclear',
      score: 0,
      feedback: 'No he podido entender bien la respuesta. ¿Puedes repetirla con un poco más de detalle?',
    };
  }
  if (!config.ai.configured || input.question.correctIndex !== null) return base;

  try {
    const raw = await askModel(
      [
        {
          role: 'system',
          content:
            'Eres Hermes corrigiendo un examen de Derecho. Evalúa el SIGNIFICADO de la respuesta, no las palabras exactas. ' +
            'Habla solo del contenido de la pregunta y del documento; no menciones al profesor, al curso ni a la universidad. ' +
            'Acepta paráfrasis, sinónimos, ejemplos y explicaciones con palabras propias que conserven el concepto del fragmento. ' +
            'No des por correcta una respuesta que solo repite la pregunta, acumula términos sueltos o contradice el documento. ' +
            'Distingue: correct = expresa la idea principal y sus elementos esenciales; partial = acierta una parte pero omite o confunde un elemento relevante; incorrect = no expresa el concepto o lo contradice. ' +
            'En "missing" escribe solo los conceptos concretos que faltan. En "feedback" explica en dos frases qué estuvo bien y qué corregir, sin revelar toda la respuesta de golpe. ' +
            'Devuelve exclusivamente JSON válido.',
        },
        {
          role: 'user',
          content: [
            `PREGUNTA: ${input.question.prompt}`,
            `RESPUESTA ESPERADA (basada en el documento): ${input.question.expected}`,
            `FRAGMENTO LITERAL DEL DOCUMENTO: «${quote(input.question.sourceText, 1800)}»`,
            `RESPUESTA DEL ESTUDIANTE: «${quote(answer, 2500)}»`,
            '',
            'Devuelve: {"verdict":"correct|partial|incorrect","score":0|0.5|1,"feedback":"explicación breve, en español, basada en el fragmento","missing":["conceptos que faltan"]}',
            'Compara la respuesta con el SIGNIFICADO del fragmento, no con su redacción literal. Una respuesta con otras palabras puede ser correcta; una que solo repite términos sin explicar no lo es.',
            'Si el fragmento no alcanza para decidir, sé prudente y marca partial explicando qué falta comprobar.',
          ].join('\n'),
        },
      ],
      input.signal,
    );
    const parsed = parseJsonObject(raw);
    const verdict = inferVerdict(parsed?.verdict);
    if (!verdict) return base;

    const expectedTerms = new Set(contentTerms(input.question.expected));
    const answerTerms = contentTerms(answer);
    const overlap = answerTerms.filter((t) => expectedTerms.has(t)).length;
    // Solo se descarta una respuesta de una o dos palabras: el resto se evalúa
    // por significado, aunque no comparta ni una palabra con el texto.
    const tooVague = answer.split(/\s+/).filter(Boolean).length < 3 && overlap === 0;
    const effective: Verdict = tooVague && (verdict === 'correct' || verdict === 'partial') ? 'incorrect' : verdict;
    const score = effective === 'correct' ? 1 : effective === 'partial' ? 0.5 : 0;
    const missing = Array.isArray(parsed?.missing)
      ? parsed.missing.filter((m: unknown) => typeof m === 'string').slice(0, 8)
      : base.missing;
    let feedback = typeof parsed?.feedback === 'string' ? parsed.feedback.trim() : base.feedback;
    if (feedback.length < 12) feedback = base.feedback;
    if (effective !== 'correct' && !/documento|fuente|fragmento|página/i.test(feedback)) {
      feedback += ` El documento dice: «${quote(input.question.sourceText)}».`;
    }
    return { ...base, verdict: effective, score, feedback, missing };
  } catch (err) {
    console.warn('[hermes] corrección con IA no disponible:', (err as Error).message);
    return base;
  }
}

export type ChatSource = { ref: string; citation: HermesCitation; text: string };

/**
 * Respuesta de respaldo cuando no hay proveedor de IA: elige las frases del
 * documento más cercanas a la pregunta y las devuelve tal cual, con su fuente.
 * No vuelca párrafos enteros, así la lectura en voz alta suena natural y el
 * estudiante escucha solo lo que responde a su duda.
 */
function extractiveAnswer(
  question: string,
  sources: ChatSource[],
): { answer: string; citations: HermesCitation[] } {
  const terms = queryTerms(question);
  const candidates: Array<{ text: string; ref: string; citation: HermesCitation; score: number; order: number }> = [];
  let order = 0;
  for (const source of sources) {
    for (const raw of splitSentences(source.text)) {
      const text = raw.replace(/\s+/g, ' ').trim();
      if (text.length < 30) continue;
      const lower = text.toLowerCase();
      const score = terms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
      order += 1;
      candidates.push({ text, ref: source.ref, citation: source.citation, score, order });
    }
  }
  if (candidates.length === 0) return { answer: NO_INFO_ANSWER, citations: [] };

  const withMatch = candidates.filter((item) => item.score > 0);
  const chosen = (withMatch.length > 0 ? withMatch : candidates)
    .slice()
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 3)
    .sort((a, b) => a.order - b.order);

  const usedRefs = new Set(chosen.map((item) => item.ref));
  const body = chosen
    .map((item) => `${/[.!?…]$/.test(item.text) ? item.text : `${item.text}.`} [${item.ref}]`)
    .join(' ');

  return {
    answer: `Tu documento lo dice así: ${body}`,
    citations: sources.map((s) => s.citation).filter((c) => usedRefs.has(c.ref)),
  };
}

/** Respuestas ya verificadas, para preguntas repetidas (máx. 10 minutos). */
const ANSWER_CACHE_TTL = 10 * 60_000;
const ANSWER_CACHE_LIMIT = 80;
const answerCache = new Map<string, { answer: string; citations: HermesCitation[]; at: number }>();

/** Responde una duda usando solo los fragmentos recuperados del documento. */
/**
 * Conversación libre: el estudiante puede preguntar cualquier cosa, no solo
 * sobre sus documentos. La respuesta se apoya en conocimiento general y se
 * presenta como orientación de estudio, nunca como cita del material.
 */
/** Preguntas que dependen de información actualizada o de fuentes oficiales. */
function needsWebResearch(question: string): boolean {
  const folded = fold(question);
  return /(actual|hoy|ahora|vigente|ultim|reciente|noticia|precio|202[4-9]|sentencia|casacion|ley\s+[0-9]|decreto|publicad|entro en vigor|derogad|congreso|tribunal|pleno|spij|el peruano)/.test(
    folded,
  );
}

function webCitations(sources: WebSource[]): HermesCitation[] {
  return sources.map((source, index) => ({
    ref: `W${index + 1}`,
    label: `${source.title || source.domain} — ${source.domain}`,
    kind: 'web',
    url: source.url,
    normId: null,
    articleId: null,
    newsId: null,
    slug: null,
    articleNumber: null,
    official: source.official,
    publishedAt: source.publishedAt,
    documentId: '',
    documentName: source.title || source.domain,
    page: null,
    charOffset: 0,
    section: null,
    chunkIndex: index,
  }));
}

export async function answerGeneral(input: {
  question: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onStatus?: (text: string) => void;
}): Promise<{ answer: string; citations: HermesCitation[]; fallback: boolean }> {
  if (!config.ai.configured) {
    return {
      answer:
        'La conversación libre necesita la IA configurada en el servidor. Mientras tanto puedes preguntarme sobre tus documentos en la pestaña «Mis documentos».',
      citations: [],
      fallback: true,
    };
  }

  // El historial se recorta a lo imprescindible: el hilo reciente, no toda la
  // conversación. Así la primera palabra llega antes y el contexto no crece.
  const history = input.history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Estudiante' : 'Hermes'}: ${m.content.slice(0, 520)}`)
    .join('\n');

  let sources: WebSource[] = [];
  let searchNote = '';
  if (config.webResearch.enabled && needsWebResearch(input.question)) {
    input.onStatus?.('Verificando en fuentes oficiales…');
    try {
      const researched = await researchWeb(input.question, {
        officialDomains: OFFICIAL_DOMAINS,
        maxSources: config.webResearch.maxSources,
        timeoutMs: Math.min(config.webResearch.timeoutMs, 12_000),
        maxChars: 1800,
        signal: input.signal,
      });
      sources = researched.sources.filter((source) => source.fetched || source.snippet).slice(0, 4);
      if (sources.length === 0) {
        searchNote = 'No se pudo abrir una fuente externa; no se afirmará nada como verificado.';
      }
    } catch {
      searchNote = 'La búsqueda externa no respondió; no se afirmará nada como verificado.';
    }
  }

  const sourcesText = sources
    .map((source, index) => {
      return [
        `[W${index + 1}] ${source.title || source.domain} (${source.domain})${source.official ? ' · fuente oficial' : ''}`,
        source.url,
        source.publishedAt ? `Publicado: ${source.publishedAt}` : '',
        quote(source.text || source.snippet, 1200),
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');

  const system =
    'Eres Hermes, un asistente académico de alto nivel: claro, cálido, riguroso y natural. ' +
    'Tu conversación es exclusivamente académica y jurídica: Derecho peruano, estudio, tareas, método y dudas de clase. ' +
    'Si la pregunta pertenece a otro ámbito (entretenimiento, deportes, política partidaria, chismes, recetas o temas ajenos al estudio), dilo en una sola frase y propone volver al ámbito académico; no la respondas. ' +
    'Comprendes preguntas informales, con errores de ortografía o incompletas, y respondes lo que la persona realmente quiere saber. ' +
    'Razona internamente antes de responder, pero no muestres tu razonamiento: entrega solo la respuesta. ' +
    'Adapta la profundidad: sé breve en preguntas simples y desarrolla paso a paso cuando el problema lo exige. ' +
    'No repitas la pregunta del usuario ni empieces todas tus respuestas con la misma frase. ' +
    'Usa párrafos cortos y listas solo cuando ayuden a comparar o enumerar. Evita tecnicismos innecesarios. ' +
    'Si hay ambigüedad que cambia la respuesta, haz una pregunta breve y concreta; si ya tienes suficiente información, responde sin preguntar. ' +
    'No inventes datos, cifras, leyes, artículos, autores, sentencias ni fuentes. ' +
    'Distingue con claridad entre información comprobada, interpretación y opinión. Si no sabes algo, dilo y explica cómo verificarlo. ' +
    'En Derecho peruano prioriza El Peruano, SPIJ, Congreso de la República, Tribunal Constitucional, Poder Judicial y entidades públicas competentes. ' +
    (sourcesText
      ? 'Usa SOLO las fuentes [W#] incluidas para los datos actuales. Cita con [W1], [W2]… después de cada afirmación que provenga de ellas y termina con una sección «Fuentes» con el título y el enlace. Si las fuentes no alcanzan para responder, dilo.'
      : 'No afirmes que algo está verificado si no lo has comprobado. Si la pregunta requiere información de hoy, aclara que no tienes acceso a una fuente actual en esta respuesta.') +
    (searchNote ? ` ${searchNote}` : '') +
    ' Responde en español latinoamericano natural.';

  try {
    const text = await askModel(
      [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            history ? `CONVERSACIÓN RECIENTE:\n${history}\n` : '',
            sourcesText ? `FUENTES EXTERNAS:\n${sourcesText}\n` : '',
            `PREGUNTA DEL ESTUDIANTE: ${input.question}`,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
      input.signal,
      input.onDelta,
    );
    const answer = text.trim();
    if (!answer) throw new Error('respuesta vacía');
    const used = new Set([...answer.matchAll(/\[(W\d+)\]/gi)].map((match) => match[1].toUpperCase()));
    const citations = webCitations(sources);
    return {
      answer,
      citations: used.size > 0 ? citations.filter((citation) => used.has(citation.ref.toUpperCase())) : citations,
      fallback: false,
    };
  } catch (err) {
    console.warn('[hermes] conversación libre con IA no disponible:', (err as Error).message);
    return {
      answer: 'No pude completar la respuesta en este momento. Vuelve a intentarlo en unos segundos.',
      citations: [],
      fallback: true,
    };
  }
}

export async function answerWithSources(input: {
  question: string;
  sources: ChatSource[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  documentName: string;
  /** Títulos reales del documento; mantienen la conversación dentro del tema. */
  topic?: string;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  /** Identificador del usuario/documento para cachear respuestas repetidas. */
  cacheKey?: string;
}): Promise<{ answer: string; citations: HermesCitation[]; fallback: boolean }> {
  if (input.sources.length === 0) {
    return { answer: NO_INFO_ANSWER, citations: [], fallback: false };
  }

  const citations = input.sources.map((s) => s.citation);
  if (!config.ai.configured) {
    const extracted = extractiveAnswer(input.question, input.sources);
    return { ...extracted, fallback: true };
  }

  // Una pregunta idéntica sobre el mismo material no necesita otra llamada al
  // modelo: se responde al instante con lo ya verificado. Las preguntas muy
  // cortas (p. ej. «¿y eso?») dependen del hilo y no se cachean. La clave
  // incluye el texto de las fuentes, así que un documento modificado invalida
  // la entrada.
  const cacheable = input.question.trim().split(/\s+/).filter(Boolean).length >= 4;
  const cacheKey =
    input.cacheKey && cacheable
      ? crypto
          .createHash('sha1')
          .update(
            JSON.stringify({
              scope: input.cacheKey,
              question: input.question.trim().toLowerCase(),
              sources: input.sources.map((s) => [
                s.ref,
                s.citation.page,
                s.citation.section,
                s.text.slice(0, 1200),
              ]),
            }),
          )
          .digest('hex')
      : null;
  if (cacheKey) {
    const hit = answerCache.get(cacheKey);
    if (hit && Date.now() - hit.at < ANSWER_CACHE_TTL) {
      input.onDelta?.(hit.answer);
      return { answer: hit.answer, citations: hit.citations, fallback: false };
    }
    if (hit) answerCache.delete(cacheKey);
  }

  let streamed = '';
  const emit = (delta: string) => {
    streamed += delta;
    input.onDelta?.(delta);
  };

  const sourcesText = input.sources
    .map(
      (s) =>
        `[${s.ref}] ${input.documentName} — ${s.citation.page ? `página ${s.citation.page}` : 'página no delimitada'}${s.citation.section ? `, sección ${s.citation.section}` : ''}\n${quote(s.text, 1200)}`,
    )
    .join('\n\n');

  // Un historial corto reduce el tiempo hasta la primera palabra. Las
  // respuestas anteriores se recortan porque solo hacen falta para el hilo.
  const history = input.history
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'Estudiante' : 'Hermes'}: ${m.content.slice(0, 500)}`)
    .join('\n');

  try {
    const text = await askModel(
      [
        {
          role: 'system',
          content:
            'Eres Hermes, tutor académico cálido, cercano y optimista. Respondes EXCLUSIVAMENTE con los fragmentos [F#] recibidos. ' +
            `El tema de esta conversación es «${input.documentName}»${input.topic ? ` (apartados: ${input.topic})` : ''}. ` +
            'Habla solo de ese tema y de cómo estudiarlo: nunca respondas con conocimiento general ni charla ajena al tema, aunque sepas la respuesta. ' +
            'Habla solo del contenido del documento: nunca menciones al profesor, al curso, a la universidad ni a la evaluación. ' +
            'Nunca uses conocimiento externo, no inventes datos, páginas ni citas. ' +
            'Si la pregunta no se refiere a este tema, o la respuesta no está en los fragmentos, di exactamente: "' + NO_INFO_ANSWER + '". ' +
            'Cada afirmación debe llevar su marcador [F#]. Si dos fragmentos se contradicen, señálalo en lugar de elegir uno. ' +
            'Explica con palabras sencillas y, si corriges al estudiante, indica qué está bien, qué está mal y qué dice el documento. ' +
            'Suenas alegre y humano, con energía amable, sin exagerar ni usar muletillas de asistente automático.',
        },
        {
          role: 'user',
          content: [
            history ? `CONVERSACIÓN RECIENTE:\n${history}\n` : '',
            `FRAGMENTOS DEL DOCUMENTO:\n${sourcesText}`,
            '',
            `PREGUNTA DEL ESTUDIANTE: ${input.question}`,
            '',
            'Responde en español, en 2 a 5 frases claras. Usa [F1], [F2]… después de cada afirmación. No incluyas una bibliografía separada.',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
      input.signal,
      emit,
    );
    const answer = text.trim();
    if (!answer) return { answer: NO_INFO_ANSWER, citations: [], fallback: false };
    const used = new Set([...answer.matchAll(/\[(F\d+)\]/gi)].map((m) => m[1].toUpperCase()));
    const usedCitations = citations.filter((c) => used.has(c.ref.toUpperCase()));
    if (used.size === 0) {
      return {
        answer: `${answer}\n\n> Esta respuesta no trajo marcadores de fuente. Revisa los fragmentos citados antes de estudiarla.`,
        citations,
        fallback: false,
      };
    }
    const result = { answer, citations: usedCitations, fallback: false };
    if (cacheKey) {
      if (answerCache.size >= ANSWER_CACHE_LIMIT) {
        const oldest = answerCache.keys().next().value;
        if (oldest) answerCache.delete(oldest);
      }
      answerCache.set(cacheKey, { ...result, at: Date.now() });
    }
    return result;
  } catch (err) {
    console.warn('[hermes] chat con IA no disponible:', (err as Error).message);
    if (streamed.trim()) {
      const used = new Set([...streamed.matchAll(/\[(F\d+)\]/gi)].map((m) => m[1].toUpperCase()));
      return {
        answer: `${streamed.trim()}\n\n> La respuesta se interrumpió antes de terminar. Vuelve a preguntar si falta alguna idea.`,
        citations: citations.filter((c) => used.has(c.ref.toUpperCase())),
        fallback: true,
      };
    }
    const extracted = extractiveAnswer(input.question, input.sources);
    return { ...extracted, fallback: true };
  }
}

/**
 * Material completo de una sección para la tutoría por etapas:
 * entender (simple) → lenguaje jurídico (legal) → comprobar → recordar.
 *
 * Se pide en una sola llamada para que las cuatro partes sean coherentes y
 * para no repetir el mismo contexto varias veces. Todo se valida y, si falta
 * una parte, se completa con texto literal del documento; nunca con inventos.
 */
export type LessonMaterial = {
  simple: string;
  legal: string;
  practice: string;
  questions: string[];
  keywords: string[];
  memory: string;
  fallback: boolean;
};

const NUMBER_WORDS =
  'un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte';

/**
 * Quita de una explicación lo que no es contenido: numeración de apartados
 * («punto dos», «2.1») y menciones al profesor, al curso o a la universidad.
 * No borra la idea: cambia «el profesor señala» por «el texto señala».
 */
export function cleanTutorText(value: string): string {
  if (!value) return value;
  const num = `(?:\\d{1,3}|${NUMBER_WORDS})`;
  // Núcleo sin el «en» inicial, para poder reutilizarlo en varias frases.
  const refCore = `(?:punto|apartado|secci[oó]n|numeral|tema|unidad)\\s+${num}`;
  const reference = new RegExp(`\\ben\\s+(?:el\\s+|la\\s+)?${refCore}\\b`, 'gi');
  const otherRef = new RegExp(`\\b${refCore}\\b`, 'gi');

  const out = value
    // «El profesor señala…» → «El texto señala…»: se conserva la idea.
    .replace(/\b(?:el|la|tu|su|un|una)\s+(?:profesor|profesora|docente|maestr[oa])\b/gi, 'el texto')
    .replace(/\b(?:profesor|profesora|docente|maestr[oa])\b/gi, 'texto')
    .replace(/\b(?:la|esta|nuestra|tu|su)\s+(?:universidad|facultad)\b/gi, 'la institución')
    .replace(/\b(?:universidad|facultad)\b/gi, 'institución')
    .replace(/\b(?:el|este|nuestro|tu|su)\s+curso\b/gi, 'el documento')
    .replace(/\bcurso\b/gi, 'documento')
    // Numeración decimal en cualquier posición: «2.1 Requisitos» → «Requisitos».
    .replace(/\b\d{1,3}(?:\.\d{1,3})+\s+/g, '')
    // Numeración suelta al inicio o tras un punto: «2.», «Punto 2:», «Apartado 2.».
    .replace(
      new RegExp(
        `(^|[.!?]\\s+)\\s*(?:\\d{1,3}[.)-]?\\s+|(?:punto|apartado|secci[oó]n|numeral|tema|unidad)\\s+${num}\\s*[:.)-]?\\s*)`,
        'gi',
      ),
      '$1',
    )
    // «Como vimos en el punto dos,» desaparece; la frase sigue con el contenido.
    .replace(
      new RegExp(
        `\\b(?:como\\s+)?(?:vimos|vemos|dijimos|mencionamos)\\s+en\\s+(?:el\\s+|la\\s+)?${refCore}[,;:]?\\s*`,
        'gi',
      ),
      '',
    )
    .replace(reference, 'aquí')
    .replace(otherRef, 'este contenido')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    // Vuelve a poner mayúscula al inicio y después de cada punto, porque las
    // sustituciones anteriores pueden dejar «…daño. el texto añade…».
    .replace(/(^|[.!?]\s+)([a-záéíóúñü])/g, (_match, start: string, letter: string) => start + letter.toUpperCase())
    .trim();

  return out || value.trim();
}

function cleanLesson(material: LessonMaterial): LessonMaterial {
  return {
    ...material,
    simple: cleanTutorText(material.simple),
    legal: cleanTutorText(material.legal),
    practice: cleanTutorText(material.practice),
    memory: cleanTutorText(material.memory),
    questions: material.questions.map((question) => cleanTutorText(question)),
  };
}

function stringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, limit);
}

/**
 * Encabezados que el PDF deja unidos al texto («Definición La libertad…»).
 * Se usan para no preguntar por la etiqueta del apartado como si fuera un
 * concepto.
 */
const HEADING_ONLY =
  /^(?:definici[oó]n|concepto|fundamento|caracter[ií]sticas?|elementos?|requisitos?|supuestos?|contenido(?: del derecho)?|protecci[oó]n(?: jur[ií]dica)?|ejemplo|finalidad|naturaleza|r[eé]gimen|historia|consideraciones(?: generales)?|marco(?: normativo|legal|conceptual)?|clases?|tipos?|sanci[oó]n|consecuencias?|aplicaci[oó]n(?: pr[aá]ctica)?|introducci[oó]n|objetivos?|resumen|conclusi[oó]n(?:es)?|bibliograf[ií]a|actividad(?:es)?|ejercicios?|preguntas?|cuestionario)$/i;

/** Quita el encabezado del apartado que el PDF dejó unido al texto. */
const HEADING_PREFIX =
  /^(?:definici[oó]n|concepto|fundamento|caracter[ií]sticas?|elementos?|requisitos?|supuestos?|contenido(?: del derecho)?|protecci[oó]n(?: jur[ií]dica)?|ejemplo|finalidad|naturaleza|r[eé]gimen|historia|consideraciones(?: generales)?|marco(?: normativo|legal|conceptual)?|clases?|tipos?|sanci[oó]n|consecuencias?|aplicaci[oó]n(?: pr[aá]ctica)?|introducci[oó]n|objetivos?|resumen|conclusi[oó]n(?:es)?)\b[\s\S]{0,60}?(?=\b(?:el|la|los|las|un|una|unos|unas)\s+[a-záéíóúñ])/i;

const BULLET_EDGE = /^[\s•▪◦‣·*‒–—-]+/;

/** Términos demasiado generales para sostener una pregunta por sí solos. */
const GENERIC_LEGAL = new Set([
  'persona',
  'personas',
  'derecho',
  'derechos',
  'delito',
  'delitos',
  'hecho',
  'hechos',
  'caso',
  'casos',
  'norma',
  'normas',
  'ley',
  'leyes',
  'figura',
  'figuras',
  'supuesto',
  'supuestos',
]);

/** Palabras de la maqueta del PDF que no son conceptos del tema. */
const DOCUMENT_NOISE = new Set([
  'material',
  'estudio',
  'tema',
  'temas',
  'texto',
  'documento',
  'documentos',
  'apartado',
  'apartados',
  'seccion',
  'secciones',
  'sesion',
  'sesiones',
  'clase',
  'clases',
  'curso',
  'cursos',
  'unidad',
  'unidades',
  'capitulo',
  'capitulos',
  'pagina',
  'paginas',
  'contenido',
  'contenidos',
  'informacion',
  'diapositiva',
  'diapositivas',
  'presentacion',
  'profesor',
  'profesora',
  'estudiante',
  'estudiantes',
  'alumno',
  'alumnos',
]);

/**
 * Limpia un concepto que el PDF dejó con viñetas, numeración o palabras
 * pegadas («•Eldelitobasede»). Se usa en las preguntas: el estudiante nunca
 * debe leer una etiqueta rota.
 */
function cleanConcept(value: string): string {
  return stripHeadingLabel(repairText(value))
    .replace(BULLET_EDGE, '')
    .replace(/^\s*\d{1,3}(?:\.\d{1,3})*[.)-]?\s*/, '')
    .replace(HEADING_PREFIX, '')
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
    // «Bien jurídico protegido El bien jurídico» → «Bien jurídico».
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
  if (HEADING_ONLY.test(subject)) return false;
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
  // Un sintagma nominal no empieza con preposición ni con una cláusula verbal.
  if (
    /^(?:para|por|con|sin|seg[uú]n|desde|hasta|entre|sobre|bajo|tras|durante|mediante|contra|hacia|ante|salvo|excepto|adem[aá]s|tambi[eé]n|as[ií]|cuando|donde)\b/i.test(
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
  // Una tira de letras sin espacios delata una extracción rota.
  if (/\p{L}{14,}/u.test(subject)) return false;
  return true;
}

/**
 * Preguntas de tutor: se construyen sin IA a partir de la información
 * expositiva y siguen un orden pedagógico (reconocer → comprender → razonar →
 * aplicar). No copian cuestionarios ni preguntan por etiquetas del PDF; piden
 * explicar, relacionar, comparar y decidir casos con el contenido real.
 */
export function analyticalQuestions(title: string, text: string, limit = 8): string[] {
  const source = informativeText(text) || repairText(text);
  const cleanedTitle = cleanConcept(cleanSectionTitle(title));
  const genericTitle = !cleanedTitle || /^(?:p[aá]gina|apartado|secci[oó]n|documento|texto|material|t[ií]tulo|cap[ií]tulo|parte|libro|anexo|unidad|semana|sesi[oó]n)\b/i.test(cleanedTitle);
  const lowerFirst = (value: string) =>
    value ? value.charAt(0).toLocaleLowerCase('es') + value.slice(1) : value;
  // El título se usa dentro de la oración, en minúscula natural: «el delito de
  // violación sexual», no ««Delito de Violación Sexual»».
  const topicPlain = genericTitle ? 'este apartado' : lowerFirst(cleanedTitle);
  const topicRef = genericTitle ? 'este apartado' : withSpanishArticle(topicPlain);
  const ofTopic = genericTitle ? 'este apartado' : withSpanishArticleOf(topicPlain);
  const inTopic = genericTitle ? '' : ` en ${topicRef}`;

  const sentences = source
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => sentence.length >= 25 && sentence.length <= 420);

  const definitions: Array<{ subject: string; sentence: string; predicate: string }> = [];
  const definitionRe =
    /^(.{3,90}?)\s+(?:no\s+)?(es|son|se define como|se entiende por|consiste en|comprende|abarca|implica|significa|se refiere a)\s+(.{12,}?)[.]?$/iu;
  for (const sentence of sentences) {
    const body = sentence.replace(/^\s*\d{1,3}(?:\.\d{1,3})*[.)-]?\s*/, '').trim();
    const match = body.match(definitionRe);
    if (!match) continue;
    const subject = cleanConcept(match[1].replace(/^(?:esto|ello|aquello|lo que)\s+/i, ''));
    if (!conceptIsUsable(subject)) continue;
    const predicate = match[3].replace(/\s+/g, ' ').trim();
    if (predicate.length < 12) continue;
    if (definitions.some((item) => fold(item.subject) === fold(subject))) continue;
    definitions.push({ subject, sentence: body, predicate });
  }

  const substance: string[] = [];
  const structure: string[] = [];
  const reasoning: string[] = [];
  const application: string[] = [];
  const closing: string[] = [];
  const add = (bucket: string[], question: string) => {
    const clean = question.replace(/\s+/g, ' ').trim();
    if (clean.length > 18 && !bucket.includes(clean)) bucket.push(clean);
  };
  const addFocus = (bucket: string[], question: string) =>
    add(bucket, question.includes('?') ? question : `${question}?`);

  // Preguntas construidas como las haría un profesor: directas, con el nombre
  // del concepto y el tema, sin pegar el encabezado del PDF ni usar fórmulas
  // artificiales («El texto sostiene que…»).
  const withArticle = withSpanishArticle;

  // Solo una figura jurídica «se configura» con requisitos. Una persona, una
  // cosa o un derecho no se configuran: preguntarlo así sonaría artificial.
  const CONFIGURE_SUBJECT =
    /(?:delito|conducta|tipo|tipicidad|antijuricidad|antijuridicidad|culpabilidad|autor[ií]a|participaci[oó]n|tentativa|consumaci[oó]n|agravante|atenuante|circunstancia|requisito|elemento|supuesto|condici[oó]n|pena|sanci[oó]n|infracci[oó]n|il[ií]cito|falta)/i;

  definitions.slice(0, 6).forEach((definition) => {
    const subject = definition.subject;
    const named = withArticle(subject);
    const isBien = /^bien(?:es)?\s+jur[ií]dico/i.test(subject);
    const isPurpose = /^(?:finalidad|objeto|funci[oó]n|prop[oó]sito|fundamento)/i.test(subject);
    if (isBien) {
      addFocus(substance, `¿Qué bien jurídico protege ${topicRef}`);
      addFocus(reasoning, `¿Qué conducta afecta ${named}`);
      addFocus(application, `¿Qué caso concreto pondría en riesgo ${named}`);
    } else {
      if (isPurpose) {
        addFocus(substance, `¿Cuál es ${named}`);
      } else if (CONFIGURE_SUBJECT.test(subject)) {
        addFocus(substance, `¿En qué consiste ${named}`);
        addFocus(structure, `¿Qué requisitos deben presentarse para que se configure ${named}`);
      } else {
        addFocus(substance, `¿En qué consiste ${named}`);
      }
      addFocus(
        application,
        CONFIGURE_SUBJECT.test(subject) || isPurpose
          ? `¿Cómo aplicarías ${named} a un caso concreto`
          : `¿Cómo se manifiesta ${named} en un caso concreto`,
      );
    }
  });

  if (definitions.length >= 2) {
    const [first, second, third] = definitions;
    addFocus(
      reasoning,
      third
        ? `¿Qué diferencia hay entre ${withArticle(first.subject)}, ${withArticle(second.subject)} y ${withArticle(third.subject)}`
        : `¿Qué diferencia hay entre ${withArticle(first.subject)} y ${withArticle(second.subject)}`,
    );
  }

  for (const sentence of sentences) {
    if (/\b(?:elementos?|caracter[ií]sticas?|requisitos?|supuestos?|condiciones?|comprende|abarca|se compone|está conformado)\b/i.test(sentence)) {
      addFocus(structure, `¿Qué elementos o requisitos deben presentarse${inTopic} y por qué cada uno importa`);
    }
    if (/\b(?:se fundamenta|se basa|se sustenta|tiene como finalidad|sirve para|con el fin de|con la finalidad de)\b/i.test(sentence)) {
      addFocus(reasoning, `¿Qué finalidad persigue ${topicRef} y a quién protege`);
    }
    if (/\b(?:porque|debido a|ya que|puesto que|en consecuencia|por lo tanto|como resultado)\b/i.test(sentence)) {
      addFocus(reasoning, `¿Qué hecho provoca qué consecuencia${inTopic}`);
    }
    if (/\b(?:pena será|se sanciona|se castiga|se impone|agravante|circunstancia agravante)\b/i.test(sentence)) {
      addFocus(reasoning, `¿De qué depende la gravedad de la sanción${inTopic}`);
    }
    if (/\b(?:no se permite|no admite|está prohibido|se prohíbe|nadie puede)\b/i.test(sentence)) {
      addFocus(reasoning, `¿Qué conducta está prohibida${inTopic} y por qué`);
    }
  }

  const frequency = new Map<string, { term: string; count: number }>();
  for (const term of contentTerms(source)) {
    if (term.length < 4 || term.length > 30) continue;
    if (/^\d+$/.test(term)) continue;
    const key = fold(term).slice(0, 8);
    const current = frequency.get(key);
    if (current) current.count += 1;
    else frequency.set(key, { term, count: 1 });
  }
  const keyTerms = [...frequency.values()]
    .sort((a, b) => b.count - a.count || b.term.length - a.term.length)
    .filter((item) => item.count >= 2)
    .map((item) => item.term)
    .filter((term, index, all) => all.findIndex((other) => fold(other) === fold(term)) === index)
    .filter((term) => !DOCUMENT_NOISE.has(fold(term)) && !GENERIC_LEGAL.has(fold(term)))
    .filter((term) => {
      // Solo se pregunta por términos que el texto usa como sustantivo
      // («la denuncia», «los adolescentes»), no por verbos o adjetivos sueltos.
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b(?:el|la|los|las|un|una|unos|unas|del)\\s+${escaped}\\b`, 'i').test(source);
    })
    .filter((term) => !definitions.some((definition) => fold(definition.subject).includes(fold(term))))
    .slice(0, 6);

  for (const term of keyTerms.slice(0, 3)) {
    addFocus(structure, `¿Qué papel cumple ${withArticle(term)}${inTopic}`);
  }
  if (keyTerms[0]) {
    addFocus(reasoning, `¿Qué pasaría si faltara ${withArticle(keyTerms[0])}${inTopic}`);
    addFocus(application, `¿Cómo aplicarías ${withArticle(keyTerms[0])} a un caso concreto`);
  }
  if (keyTerms.length >= 2) {
    addFocus(reasoning, `¿Qué relación hay entre ${withArticle(keyTerms[0])} y ${withArticle(keyTerms[1])}${inTopic}`);
  }

  addFocus(application, `¿Cómo aplicarías lo que enseña ${topicRef} a un caso real`);
  addFocus(closing, `¿Cómo resumirías ${topicRef} en tres ideas y cómo se conectan entre sí`);
  addFocus(closing, `¿Qué idea ${ofTopic} es la más difícil de aplicar y por qué`);

  // Cuando el apartado no trae definiciones claras, se añaden preguntas de
  // comprensión y análisis que siempre se pueden responder con el texto, hasta
  // completar el cupo disponible.
  const thinking = [
    `¿Qué problema jurídico plantea ${topicRef} y con qué regla lo resuelve?`,
    `¿Qué hechos, sujetos y consecuencias distingue ${topicRef}? Organízalos y explícalos.`,
    `¿Qué afirmación ${ofTopic} podría discutirse y cómo la defenderías?`,
    `¿Qué ejemplo ayuda a entender la idea principal ${ofTopic} y por qué?`,
    `¿Qué requisito, si faltara en un caso ${ofTopic}, cambiaría la conclusión? Justifica.`,
    `¿Cómo resumirías ${topicRef} en un esquema de causa, regla y consecuencia?`,
  ];
  for (const question of thinking) {
    if (substance.length + structure.length + reasoning.length + application.length + closing.length >= limit) break;
    addFocus(closing, question);
  }

  const ordered = [...substance, ...structure, ...reasoning, ...application, ...closing];
  const finalized = finalizeQuestions(source, ordered).slice(0, limit);
  if (finalized.length >= 3) return finalized;

  // Nunca se deja la etapa sin preguntas: estas se responden con cualquier
  // apartado y no dependen de que el modelo esté disponible.
  return [
    ...finalized,
    `¿Cuál es la idea central ${ofTopic} y en qué se apoya?`,
    `¿Qué elementos ${ofTopic} se relacionan entre sí y por qué?`,
    `¿Cómo aplicarías ${topicRef} a un caso concreto?`,
  ].slice(0, Math.max(3, limit));
}

function fallbackLesson(input: {
  title: string;
  text: string;
}): LessonMaterial {
  const literal = quote(input.text, 700);
  return {
    simple:
      `Vamos a entender «${input.title}» desde cero. El documento lo explica así: «${literal}». ` +
      'Primero fíjate en qué significa esa idea, por qué existe y para qué sirve. ' +
      'Luego piensa en un ejemplo cotidiano: ¿dónde la ves en la vida real? ' +
      'Léelo despacio y quédate con esa idea; no necesitas añadir nada que no esté en el texto.',
    legal:
      `En lenguaje jurídico, este apartado sobre «${input.title}» establece: «${literal}». ` +
      'Identifica la definición, su fundamento y las características que el texto menciona. ' +
      'Esa es la formulación que debes conservar y poder explicar con tus propias palabras.',
    practice:
      `Aplicación práctica: imagina un caso real relacionado con «${input.title}». ` +
      `El documento da esta base: «${literal}». ` +
      'Pregúntate qué problema jurídico aparece, qué regla del texto lo resuelve y qué consecuencia tendría. ' +
      'Responde con tus palabras; no añadas hechos que el documento no mencione.',
    questions: analyticalQuestions(input.title, input.text, 12),
    keywords: contentTerms(input.text).slice(0, 5),
    memory: `Para recordar: «${quote(input.text, 260)}».`,
    fallback: true,
  };
}

/**
 * Recupera las preguntas que ya vienen escritas en el apartado para no
 * perderlas al generar el cuestionario. Solo toma líneas que son preguntas
 * reales (con «?»), descarta numeración y avisos administrativos, y las coloca
 * antes de las preguntas nuevas. Las heredadas nunca se eliminan.
 */
export function questionsFromText(text: string): string[] {
  const found: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 12 || line.length > 320 || !line.includes('?')) continue;
    const clean = line
      .replace(/^[-•*]\s*/, '')
      .replace(/^\(?\d{1,2}[).\-]\s*/, '')
      .trim();
    if (clean.length < 12 || !clean.includes('?')) continue;
    if (/^(p[aá]gina|p[aá]g\.|unidad|cap[ií]tulo|semana|ciclo)\b/i.test(clean)) continue;
    found.push(clean);
  }
  return found.slice(0, 8);
}

function questionKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Une y limpia las preguntas generadas, sin copiar las del documento. */
export function finalizeQuestions(text: string, questions: string[]): string[] {
  // Las preguntas que ya venían en el material sirven solo para detectar
  // duplicados: nunca se muestran ni se anteponen a las nuevas.
  const sourceQuestions = questionsFromText(text);
  const vocabulary = buildVocabulary(text);
  // Una palabra larguísima que no existe en el documento reparado delata una
  // tira de letras pegadas por el PDF; esa pregunta es ilegible.
  const hasGluedText = (value: string) =>
    (value.match(/\p{L}{14,}/gu) ?? []).some((token) => !vocabulary.has(fold(token)));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of questions) {
    // Se corrige la escritura y luego se revisa: si sigue sin entenderse, no se
    // muestra. Así nunca llega al estudiante un rótulo del PDF ni una pregunta
    // con mayúsculas mezcladas.
    const question = normalizeQuestionText(cleanTutorText(raw));
    if (!isQuestionAcceptable(question)) continue;
    // Una pregunta con una tira de letras sin espacios viene de un PDF mal
    // extraído y resulta ilegible. Se descarta; si hace falta, se reconstruye
    // con el texto reparado del apartado.
    if (/\p{L}{24,}|_{2,}|\uFFFD/u.test(question)) continue;
    if (hasGluedText(question)) continue;
    const key = questionKey(question);
    if (!key || seen.has(key)) continue;
    // La misma idea formulada de otra manera también es una repetición: el
    // estudiante no debe recibir cuatro preguntas sobre el mismo concepto.
    if (out.some((other) => similarQuestion(question, other))) continue;
    if (
      sourceQuestions.some((source) => copiesSourceQuestion(question, source))
    ) {
      continue;
    }
    seen.add(key);
    out.push(question);
  }
  return out.slice(0, 14);
}

export async function buildLesson(input: {
  title: string;
  text: string;
  documentName: string;
  page: number | null;
  signal?: AbortSignal;
}): Promise<LessonMaterial> {
  const title = input.title.trim() || 'este apartado';
  // La explicación y las preguntas se construyen sin el cuestionario que a
  // veces viene dentro del material: así Hermes pregunta por la información,
  // no por las preguntas que ya estaban escritas.
  const informative = informativeText(input.text);
  const source = informative || input.text;
  const safe = cleanLesson(fallbackLesson({ title, text: source }));
  safe.questions = finalizeQuestions(source, safe.questions);
  if (!config.ai.configured) return safe;

  try {
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          'Eres Hermes, un tutor humano de Derecho peruano. Enseñas SOLO con el texto literal del apartado. ' +
          'Habla únicamente del contenido del apartado: nunca menciones al profesor, al curso, a la universidad, a la evaluación ni a ti mismo como asistente. ' +
          'No inventes artículos, leyes, definiciones, cifras, requisitos ni ejemplos jurídicos que el texto no respalde. ' +
          'Prefiere preguntas de razonamiento (por qué, consecuencias, diferencias, relación entre ideas y aplicación) antes que preguntas memorísticas. ' +
          'Hablas en español latinoamericano natural, como una persona alegre y cercana conversando con calma, no como un asistente automático. ' +
          'No uses muletillas repetidas ni frases de relleno como «¡Muy bien!», «Excelente», «Por supuesto» o «A continuación». ' +
          'Devuelve SOLO un objeto JSON válido, sin texto antes ni después:\n' +
          '{"simple":"...","legal":"...","practice":"...","questions":["...","..."],"keywords":["..."],"memory":"..."}\n' +
          'Reglas obligatorias:\n' +
          '- simple: 55 a 85 palabras, en este formato exacto con saltos de línea: "Concepto: …", "Qué significa: …", "Ejemplo: …", "Para qué sirve: …". Explica como un profesor particular: qué significa la idea, por qué existe y un ejemplo cotidiano. Frases cortas y claras; cero tecnicismos innecesarios.\n' +
          '- legal: 55 a 90 palabras, en este formato exacto: "Definición: …", "Fundamento: …", "Características: …", "Ejemplo jurídico: …" (incluye este último solo si el texto lo respalda). Conecta cada término con la explicación sencilla. Cita artículos SOLO si aparecen literalmente en el texto.\n' +
          '- practice: 35 a 55 palabras. "Caso práctico: …" con una situación real o hipotética, el problema jurídico y una pregunta para que el estudiante proponga la solución usando solo el texto. Si el documento menciona casaciones o jurisprudencia verificable, incluye su número y el criterio; si no, no inventes ninguno.\n' +
          '- questions: entre 6 y 8 preguntas analíticas, una sola idea por pregunta. Al menos 3 deben obligar a razonar y no solo a recordar: usa fórmulas como «¿Por qué…?», «¿Qué consecuencia tendría…?», «¿En qué se diferencia… de…?», «¿Cómo se relaciona… con…?», «¿Qué pasaría si…?» o «¿Cómo aplicarías… a este caso?». Las demás pueden pedir definición con palabras propias, características o finalidad. Todas deben responderse solo con el texto, pero exigiendo explicar y relacionar ideas; evita preguntas de sí/no, de una sola palabra, copiar frases y datos administrativos (nombres, ciclos, títulos, páginas, números de apartado). Cubre sin repetir: definición, finalidad, elementos, diferencias o relación, aplicación y consecuencias. IGNORA cualquier pregunta, cuestionario, actividad o enunciado de ejercicio que aparezca en el texto: no lo copies ni preguntes sobre él; extrae solo la información expositiva y formula las preguntas a partir de ella.\n' +
          '- keywords: entre 4 a 8 palabras o frases clave para memorizar.\n' +
          '- memory: 35 a 55 palabras con una definición breve, los elementos que no debe olvidar y una frase modelo para un examen oral o escrito.\n' +
          'Si el texto no contiene información suficiente para alguna parte, escribe una frase honesta que lo diga; no la rellenes con conocimiento externo. Sé breve: la prioridad es que el JSON quepa completo y llegue rápido.',
      },
      {
        role: 'user',
        content:
          `Documento: ${input.documentName}\n` +
          `Apartado: ${title}\n` +
          `${input.page ? `Página: ${input.page}\n` : ''}` +
          `Texto literal del apartado:\n"""${quote(source, 4000)}"""`,
      },
    ];
    const budget = Math.max(config.ai.maxTokens, 1_600);
    const { text, key: cacheKey } = await askModelCached(
      'lesson',
      {
        documentName: input.documentName,
        title,
        source,
        page: input.page,
        maxTokens: budget,
      },
      messages,
      input.signal,
      budget,
    );

    const data = parseJsonObject(text) as Record<string, unknown> | null;
    const simple = typeof data?.simple === 'string' ? data.simple.trim() : '';
    const legal = typeof data?.legal === 'string' ? data.legal.trim() : '';
    const practice = typeof data?.practice === 'string' ? data.practice.trim() : '';
    const questions = stringList(data?.questions, 8).filter((q) => q.length > 8);
    const keywords = stringList(data?.keywords, 8);
    const memory = typeof data?.memory === 'string' ? data.memory.trim() : '';
    if (!simple || !legal) throw new Error('material incompleto');
    // Solo se guarda cuando la lección llegó completa y utilizable.
    writeQuestionCache(cacheKey, text);
    let finalQuestions = finalizeQuestions(
      source,
      questions.length ? questions : safe.questions,
    );
    if (finalQuestions.length === 0) {
      // Nunca se deja la etapa sin preguntas: se usan las genéricas del
      // apartado, que no copian el cuestionario del documento.
      finalQuestions = fallbackLesson({ title, text: source }).questions;
    }
    return cleanLesson({
      simple,
      legal,
      practice: practice || safe.practice,
      questions: finalQuestions,
      keywords: keywords.length ? keywords : safe.keywords,
      memory: memory || safe.memory,
      fallback: false,
    });
  } catch (err) {
    console.warn('[hermes] lección con IA no disponible:', (err as Error).message);
    return safe;
  }
}

/**
 * Genera preguntas de razonamiento para un apartado concreto sin reconstruir
 * toda la lección. Se usa cuando el estudiante pide renovar las preguntas: una
 * sola llamada breve, para no gastar el presupuesto de IA del chat.
 */
export async function generateTutorQuestions(input: {
  title: string;
  text: string;
  documentName: string;
  page: number | null;
  count?: number;
  signal?: AbortSignal;
}): Promise<{ questions: string[]; fallback: boolean }> {
  const want = Math.min(8, Math.max(5, input.count ?? 7));
  const informative = informativeText(input.text);
  const source = informative || input.text;
  let safe = finalizeQuestions(
      source,
    fallbackLesson({ title: input.title, text: source }).questions,
  ).slice(0, 10);
  if (safe.length === 0) {
    safe = fallbackLesson({ title: input.title, text: source }).questions.slice(0, 10);
  }
  if (!config.ai.configured) return { questions: safe, fallback: true };

  try {
    const text = await askModel(
      [
        {
          role: 'system',
          content:
            'Eres Hermes, tutor académico. Diseñas preguntas que hacen pensar, no repetir. ' +
            'Solo puedes usar el texto del apartado; no inventes datos. ' +
            'No preguntes sobre las preguntas, el cuestionario, la evaluación ni los ejercicios que aparezcan en el material: ' +
            'ignóralos y formula tus preguntas solo con la información expositiva. ' +
            'Devuelve SOLO un objeto JSON válido: {"questions":["...","..."]}.',
        },
        {
          role: 'user',
          content:
            `Documento: ${input.documentName}\n` +
            `Apartado: ${input.title}\n` +
            `${input.page ? `Página: ${input.page}\n` : ''}` +
            `Texto literal del apartado:\n"""${quote(source, 4000)}"""\n\n` +
            `TAREA: escribe ${want} preguntas analíticas y variadas, una idea cada una. ` +
            'Al menos 3 deben pedir razonar: ¿por qué?, ¿qué consecuencia tendría?, ¿en qué se diferencia?, ' +
            '¿cómo se relaciona… con…?, ¿qué pasaría si…? o ¿cómo aplicarías… a un caso? ' +
            'Las demás pueden pedir definición con palabras propias, elementos o finalidad. ' +
            'Cada pregunta debe responderse solo con el texto, pero exigiendo explicar y relacionar. ' +
            'Prohibido: sí/no, respuestas de una palabra, copiar frases, y preguntar nombres, ciclos, títulos, páginas o números de apartado. ' +
            'Prohibido también preguntar sobre las preguntas o el cuestionario del documento: usa solo lo que el texto enseña. ' +
            'No repitas la misma idea con otras palabras. Sé claro y breve.',
        },
      ],
      input.signal,
      undefined,
      Math.max(config.ai.maxTokens, 1_100),
    );

    const data = parseJsonObject(text) as Record<string, unknown> | null;
    const questions = finalizeQuestions(
      source,
      stringList(data?.questions, 10)
        .map((question) => cleanTutorText(question))
        .filter((question) => question.length > 8 && !/^¿?(sí|no)\b/i.test(question)),
    );
    if (questions.length < 4) throw new Error('pocas preguntas analíticas');
    return {
      questions: questions.slice(0, 14),
      fallback: false,
    };
  } catch (err) {
    console.warn('[hermes] preguntas analíticas no disponibles:', (err as Error).message);
    return { questions: safe, fallback: true };
  }
}

/**
 * Vuelve a explicar SOLO la idea sencilla, con otro ejemplo y sin cambiar el
 * significado jurídico. Se usa cuando el estudiante pide «más sencillo», «otro
 * ejemplo» o cuando una respuesta no fue suficiente para avanzar.
 */
export async function simplifyLessonExplanation(input: {
  title: string;
  text: string;
  documentName: string;
  page: number | null;
  previous: string;
  reason: 'simpler' | 'example' | 'reinforce';
  signal?: AbortSignal;
}): Promise<{ explanation: string; fallback: boolean }> {
  const fallback = {
    explanation: cleanTutorText(
      `${input.previous}\n\nVolvamos al texto exacto para no confundirnos: «${quote(input.text, 500)}».`,
    ),
    fallback: true,
  };
  if (!config.ai.configured) return fallback;

  const reason =
    input.reason === 'reinforce'
      ? 'El estudiante respondió de forma incompleta o equivocada. Detecta qué idea pudo confundir y explícala desde otro ángulo, con un ejemplo nuevo. No escribas la respuesta a la pregunta ni la frase esperada: solo vuelve a explicar la idea para que el estudiante pueda responder por sí mismo.'
      : input.reason === 'example'
        ? 'El estudiante pidió otro ejemplo. Usa uno cotidiano distinto al anterior.'
        : 'El estudiante pidió una explicación todavía más sencilla. Acorta las frases y usa palabras más cotidianas.';

  try {
    const explanation = await askModel(
      [
        {
          role: 'system',
          content:
            'Eres Hermes, tutor humano de Derecho peruano. Reescribe ÚNICAMENTE la explicación sencilla de un apartado. ' +
            'Habla solo del contenido del apartado: no menciones al profesor, al curso, a la universidad ni a la evaluación. ' +
            `Usa ${input.reason === 'reinforce' ? '70 a 110' : '35 a 55'} palabras, español latinoamericano natural, frases cortas y un ejemplo nuevo de la vida real. ` +
            'No cambies el significado jurídico, no inventes artículos ni datos, no añadas una segunda pregunta y no repitas literalmente la explicación anterior. ' +
            (input.reason === 'reinforce'
              ? 'No entregues la respuesta correcta ni copies la frase que el estudiante debe descubrir. '
              : '') +
            'No empieces con «¡Muy bien!», «Claro» ni «A continuación». Devuelve solo la explicación, sin títulos ni comillas externas.',
        },
        {
          role: 'user',
          content:
            `Documento: ${input.documentName}\nApartado: ${input.title}\n` +
            `${input.page ? `Página: ${input.page}\n` : ''}` +
            `Texto literal:\n"""${quote(input.text, 3000)}"""\n\n` +
            `Explicación anterior que no bastó:\n"""${input.previous.slice(0, 1200)}"""\n\n` +
            `Indicación: ${reason}`,
        },
      ],
      input.signal,
      undefined,
      Math.max(config.ai.maxTokens, 700),
    );
    const clean = cleanTutorText(explanation.replace(/```[a-z]*/gi, '').replace(/```/g, '').trim());
    if (!clean) throw new Error('explicación vacía');
    return { explanation: clean, fallback: false };
  } catch (err) {
    console.warn('[hermes] explicación sencilla con IA no disponible:', (err as Error).message);
    return fallback;
  }
}

