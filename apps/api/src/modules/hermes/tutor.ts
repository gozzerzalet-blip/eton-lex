/**
 * Tutoría guiada de Hermes por etapas.
 *
 * El documento no se resume: se divide en secciones reales a partir de
 * `document_chunks` (texto, página y sección originales) y cada sección guarda
 * su avance. Toda sección recorre el mismo camino:
 *
 *   1. simple   — idea desde cero, palabras cotidianas y un ejemplo real.
 *   2. legal    — misma idea con terminología jurídica correcta.
 *   3. check    — preguntas cortas, una por una; no se avanza sin entender.
 *   4. memory   — definición breve, palabras clave y frase modelo de examen.
 *
 * Todo queda en SQLite, así que se puede cerrar la página y continuar en el
 * mismo punto sin volver a generar (ni pagar) el material ya construido.
 */
import { db, uuid } from '../../db/index.js';
import { config } from '../../config.js';
import { aiHealth } from '../ai/health.js';
import { aiUnavailableMessage } from '../ai/diagnosis.js';
import {
  bestQuote,
  contentTerms,
  fold,
  quote,
  splitSentences,
  type GradeResult,
  type HermesCitation,
} from './grounding.js';
import {
  analyticalQuestions,
  buildLesson,
  cleanTutorText,
  finalizeQuestions,
  generateTutorQuestionsWithAI,
  gradeOpenAnswer,
  informativeText,
  simplifyLessonExplanation,
  type LessonMaterial,
} from './questions.js';
import { buildVocabulary, repairText } from '../../lib/text.js';
import {
  bankPromptsForSection,
  documentBankHash,
  documentBankSections,
  warmDocumentBank,
} from './bank.js';

const MAX_SECTION_CHARS = 2400;
const LESSON_TIMEOUT_MS = 65_000;
const GRADE_TIMEOUT_MS = 22_000;
const RETEACH_TIMEOUT_MS = 40_000;

export type TutorStage = 'simple' | 'legal' | 'practice' | 'check' | 'memory';
export type TutorSectionStatus = 'pending' | 'evaluating' | 'understood' | 'needs_review' | 'skipped';
export type ExplainStep = TutorStage | 'reinforce' | 'simpler' | 'example';

type DocRow = { id: string; name: string; pages: number | null };

type SectionRow = {
  id: string;
  position: number;
  title: string;
  page: number | null;
  status: TutorSectionStatus;
  stage: TutorStage;
  attempts: number;
  check_index: number;
  check_attempts: number;
  simple_explanation: string | null;
  legal_explanation: string | null;
  practice_explanation: string | null;
  check_questions_json: string;
  keywords_json: string;
  memory_tip: string | null;
  last_explanation: string | null;
  last_question: string | null;
  last_verdict: string | null;
  chars: number;
  start_chunk: number;
  end_chunk: number;
  updated_at: string | null;
};

type ChunkRow = { chunk_index: number; page: number | null; section: string | null; text: string };

function parseList(json: string | null): string[] {
  if (!json) return [];
  try {
    const value = JSON.parse(json);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      : [];
  } catch {
    return [];
  }
}

function getDoc(userId: string, documentId: string): DocRow | null {
  return (
    (db
      .prepare('SELECT id, name, pages FROM ai_documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as DocRow | undefined) ?? null
  );
}

function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [text];
  const out: string[] = [];
  let buffer = '';
  for (const sentence of sentences) {
    const next = buffer ? `${buffer} ${sentence}` : sentence;
    if (next.trim().length > max && buffer) {
      out.push(buffer.trim());
      buffer = sentence;
    } else {
      buffer = next;
    }
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out;
}

/** Crea (una sola vez) las secciones del documento a partir de sus fragmentos. */
export function ensureSections(userId: string, documentId: string): DocRow | null {
  const doc = getDoc(userId, documentId);
  if (!doc) return null;

  const existing = db
    .prepare('SELECT COUNT(*) AS c FROM hermes_tutor_sections WHERE document_id = ? AND user_id = ?')
    .get(documentId, userId) as { c: number };
  if (existing.c > 0) {
    // El banco pudo invalidarse al cambiar las reglas de redacción. Al abrir la
    // tutoría se regenera en segundo plano lo que falte, también para los
    // documentos que ya tenían secciones de versiones anteriores.
    warmDocumentBank(userId, documentId, doc.name, documentBankSections(userId, documentId));
    return doc;
  }

  const chunks = db
    .prepare(
      'SELECT chunk_index, page, section, text FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index',
    )
    .all(documentId, userId) as ChunkRow[];

  const vocabulary = buildVocabulary(chunks.map((chunk) => chunk.text ?? '').join('\n'));
  const pieces: Array<{ index: number; page: number | null; section: string; text: string }> = [];
  for (const chunk of chunks) {
    const text = repairText((chunk.text ?? '').trim(), vocabulary).trim();
    if (!text) continue;
    for (const part of splitLong(text, MAX_SECTION_CHARS)) {
      pieces.push({
        index: chunk.chunk_index,
        page: chunk.page ?? null,
        section: (chunk.section ?? '').trim(),
        text: part,
      });
    }
  }
  if (pieces.length === 0) return doc;

  type Group = {
    title: string;
    label: string;
    page: number | null;
    start: number;
    end: number;
    parts: string[];
  };

  const groups: Group[] = [];
  let current: Group | null = null;

  for (const piece of pieces) {
    if (!current) {
      current = {
        title: piece.section || (piece.page ? `Página ${piece.page}` : `Apartado ${groups.length + 1}`),
        label: piece.section,
        page: piece.page,
        start: piece.index,
        end: piece.index,
        parts: [piece.text],
      };
      continue;
    }
    const size = current.parts.reduce((total, part) => total + part.length + 2, 0);
    const sameSection = piece.section !== '' && piece.section === current.label;
    const fits = (sameSection || piece.section === '') && size + piece.text.length <= MAX_SECTION_CHARS;
    if (fits) {
      current.parts.push(piece.text);
      current.end = piece.index;
      if (current.page === null && piece.page !== null) current.page = piece.page;
      continue;
    }
    groups.push(current);
    current = {
      title: piece.section || (piece.page ? `Página ${piece.page}` : `Apartado ${groups.length + 1}`),
      label: piece.section,
      page: piece.page,
      start: piece.index,
      end: piece.index,
      parts: [piece.text],
    };
  }
  if (current) groups.push(current);

  const insert = db.prepare(
    `INSERT INTO hermes_tutor_sections
      (id, user_id, document_id, position, title, page, start_chunk, end_chunk, source_text, chars)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const save = () => {
    db.exec('BEGIN');
    try {
      groups.forEach((group, index) => {
        const text = group.parts.join('\n\n');
        insert.run(
          uuid(),
          userId,
          documentId,
          index,
          group.title.slice(0, 180),
          group.page,
          group.start,
          group.end,
          text,
          text.length,
        );
      });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  save();

  // Mientras el estudiante lee el primer apartado, se preparan en segundo plano
  // las preguntas del siguiente. Así «Comprobar» ya encuentra el lote de IA y el
  // mismo material no se vuelve a generar en cada sesión (caché compartida).
  prewarmUpcomingSections(userId, documentId, 0);
  // Además, la IA redacta el banco del documento por subtemas. El examen final
  // y los cuestionarios reutilizan ese banco: no se repiten preguntas ni se
  // vuelve a pagar por el mismo contenido.
  warmDocumentBank(userId, documentId, doc.name, documentBankSections(userId, documentId));

  return doc;
}

function sectionsOf(userId: string, documentId: string): SectionRow[] {
  return db
    .prepare(
      `SELECT id, position, title, page, status, stage, attempts, check_index, check_attempts,
              simple_explanation, legal_explanation, practice_explanation, check_questions_json,
              keywords_json, memory_tip,
              last_explanation, last_question, last_verdict, chars, start_chunk, end_chunk, updated_at
         FROM hermes_tutor_sections
        WHERE document_id = ? AND user_id = ?
        ORDER BY position`,
    )
    .all(documentId, userId) as SectionRow[];
}

function progressOf(sections: SectionRow[]) {
  const total = sections.length;
  const understood = sections.filter((s) => s.status === 'understood').length;
  const taught = sections.filter((s) => s.status !== 'pending').length;
  const percent = total ? Math.round((understood / total) * 100) : 0;
  const covered = total ? Math.round((taught / total) * 100) : 0;
  return { total, understood, taught, percent, covered };
}

function currentOf(sections: SectionRow[]): SectionRow | null {
  return (
    sections.find((s) => s.status === 'evaluating') ??
    sections.find((s) => s.status === 'needs_review') ??
    sections.find((s) => s.status === 'pending') ??
    null
  );
}

function nextAfter(sections: SectionRow[], section: SectionRow): SectionRow | null {
  const index = sections.findIndex((s) => s.id === section.id);
  const rest = index >= 0 ? sections.slice(index + 1) : sections;
  return (
    rest.find((s) => s.status === 'pending') ??
    rest.find((s) => s.status === 'needs_review') ??
    rest.find((s) => s.status === 'evaluating') ??
    null
  );
}

function addMessage(
  userId: string,
  documentId: string,
  sectionId: string | null,
  role: 'user' | 'assistant',
  content: string,
  kind = 'text',
) {
  db.prepare(
    `INSERT INTO hermes_tutor_messages (id, user_id, document_id, section_id, role, kind, content)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(uuid(), userId, documentId, sectionId, role, kind, content);
}

const documentVocabularies = new Map<string, Set<string>>();

function vocabularyForDocument(userId: string, documentId: string): Set<string> {
  const cached = documentVocabularies.get(documentId);
  if (cached) return cached;
  const rows = db
    .prepare('SELECT text FROM document_chunks WHERE document_id = ? AND user_id = ?')
    .all(documentId, userId) as Array<{ text: string }>;
  const vocabulary = buildVocabulary(rows.map((row) => row.text ?? '').join('\n'));
  if (documentVocabularies.size > 80) documentVocabularies.clear();
  documentVocabularies.set(documentId, vocabulary);
  return vocabulary;
}

function sourceTextOf(userId: string, sectionId: string): string {
  const row = db
    .prepare('SELECT source_text, document_id FROM hermes_tutor_sections WHERE id = ? AND user_id = ?')
    .get(sectionId, userId) as { source_text: string; document_id: string } | undefined;
  if (!row) return '';
  // Las secciones creadas antes de la corrección pueden tener palabras pegadas
  // («Silavíctima…»). Se reparan al leerlas, sin volver a subir el documento.
  return repairText(row.source_text ?? '', vocabularyForDocument(userId, row.document_id));
}

function questionAt(section: SectionRow, index = section.check_index): string {
  const questions = parseList(section.check_questions_json);
  return questions[index] ?? questions[questions.length - 1] ?? section.last_question ?? '';
}

/** Clave tolerante a la morfología española (vulnerar/vulnera, situación/situaciones). */
const termKey = (value: string) => fold(value).slice(0, 6);

/**
 * Elige la oración del apartado que mejor responde a una pregunta. `bestQuote`
 * compara palabras completas y falla con verbos conjugados; aquí se comparan
 * prefijos para que «¿qué situaciones pueden vulnerar…?» encuentre la oración
 * que empieza con «Se vulnera cuando…».
 */
function sentenceForQuestion(source: string, seed: string): string {
  const sentences = splitSentences(source);
  if (sentences.length === 0) return quote(source);
  const seedKeys = new Set(contentTerms(seed).map(termKey));
  let best = sentences[0];
  let bestScore = -1;
  for (const sentence of sentences) {
    const overlap = contentTerms(sentence).filter((term) => seedKeys.has(termKey(term))).length;
    if (overlap > bestScore) {
      bestScore = overlap;
      best = sentence;
    }
  }
  return quote(best);
}

/** Proporción de ideas de la oración más cercana que el estudiante sí expresó. */
function lexicalSupport(source: string, answer: string): number {
  const sentence = sentenceForQuestion(source, answer);
  const terms = contentTerms(sentence);
  if (terms.length === 0) return 0;
  const answerKeys = new Set(contentTerms(answer).map(termKey));
  const covered = terms.filter((term) => answerKeys.has(termKey(term))).length;
  return covered / terms.length;
}

/** Cuántas palabras clave de la pregunta aparecen en la respuesta. */
function questionOverlap(question: string, answer: string): number {
  const questionKeys = new Set(contentTerms(question).map(termKey));
  const seen = new Set<string>();
  let count = 0;
  for (const term of contentTerms(answer)) {
    const key = termKey(term);
    if (questionKeys.has(key) && !seen.has(key)) {
      seen.add(key);
      count += 1;
    }
  }
  return count;
}

/** Ideas propias de la respuesta que no venían ya en la pregunta. */
function novelTerms(question: string, answer: string): number {
  const questionKeys = new Set(contentTerms(question).map(termKey));
  const seen = new Set<string>();
  let count = 0;
  for (const term of contentTerms(answer)) {
    const key = termKey(term);
    if (questionKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    count += 1;
  }
  return count;
}

/**
 * Pista que orienta sin revelar la respuesta: nombra una o dos ideas del texto
 * que la respuesta todavía no menciona. Nunca escribe la frase esperada.
 */
function hintFor(question: string, source: string, answer: string, missing: string[]): string {
  const answerKeys = new Set(contentTerms(answer).map(termKey));
  const candidates = [
    ...missing,
    ...contentTerms(sentenceForQuestion(source, `${question} ${answer}`)),
  ]
    .map((term) => term.replace(/[.,;:]/g, '').trim())
    .filter((term) => term.length > 3 && !answerKeys.has(termKey(term)));
  const picks = [...new Set(candidates.map((term) => term.toLowerCase()))].slice(0, 2);
  if (picks.length === 0) {
    return 'Vuelve a leer el apartado y piensa en la idea principal antes de responder.';
  }
  return `Pista: fíjate en cómo el texto trata ${picks.map((term) => `«${term}»`).join(' y ')}. No copies la frase: explícalo con tus palabras.`;
}

function citationFor(doc: DocRow, section: SectionRow): HermesCitation {
  return {
    ref: `S${section.position + 1}`,
    label: `${doc.name}${section.page ? ` · pág. ${section.page}` : ''}${section.title ? ` · ${section.title}` : ''}`,
    kind: 'userdoc',
    url: null,
    normId: null,
    articleId: null,
    newsId: null,
    slug: null,
    articleNumber: null,
    official: null,
    publishedAt: null,
    documentId: doc.id,
    documentName: doc.name,
    page: section.page,
    charOffset: 0,
    section: section.title,
    chunkIndex: section.start_chunk,
  };
}

export type TutorState = ReturnType<typeof tutorState>;

export function tutorState(userId: string, documentId: string, focusSectionId?: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);

  // Solo un apartado puede estar «en curso». Si quedaron varios abiertos por
  // versiones anteriores, se conserva el más reciente (o el que se acaba de
  // explicar) y los demás vuelven a pendientes. Así «Continuar» y la pantalla
  // siempre muestran el mismo apartado que se está trabajando.
  const focus = focusSectionId ? sections.find((section) => section.id === focusSectionId) ?? null : null;
  const evaluating = sections.filter((section) => section.status === 'evaluating');
  if (evaluating.length > 1) {
    const keep =
      focus && focus.status === 'evaluating'
        ? focus
        : [...evaluating].sort(
            (a, b) =>
              String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')) || a.position - b.position,
          )[0];
    if (keep) {
      db.prepare(
        `UPDATE hermes_tutor_sections
            SET status = 'pending'
          WHERE document_id = ? AND user_id = ? AND id <> ? AND status = 'evaluating'`,
      ).run(documentId, userId, keep.id);
      for (const section of sections) {
        if (section.status === 'evaluating' && section.id !== keep.id) section.status = 'pending';
      }
    }
  }

  const progress = progressOf(sections);
  // El apartado enfocado manda mientras siga en curso; si ya se completó o se
  // omitió, la pantalla debe avanzar al siguiente.
  const current =
    focus && (focus.status === 'evaluating' || focus.status === 'needs_review') ? focus : currentOf(sections);
  let questions = current ? parseList(current.check_questions_json) : [];

  // Las secciones creadas antes de esta corrección guardaban también las
  // preguntas que ya traía el documento. Se limpian al abrir la tutoría para
  // que Hermes pregunte por la información y no por el cuestionario, sin que
  // el estudiante tenga que regenerar nada ni reinstalar la app. Si al limpiar
  // no queda ninguna, se crean preguntas analíticas al instante: la pantalla
  // nunca se queda sin pregunta.
  if (current && questions.length > 0) {
    const source = sourceTextOf(userId, current.id);
    let sanitized = finalizeQuestions(source, questions);
    if (sanitized.length === 0) sanitized = finalizeQuestions(source, analyticalQuestions(current.title, source, 12));
    // El índice también se ajusta: si el estudiante estaba en la pregunta 5 y
    // la limpieza deja 3, se muestra la última en lugar de una pantalla vacía.
    const index = Math.min(Math.max(0, current.check_index), Math.max(0, sanitized.length - 1));
    const changed =
      index !== current.check_index ||
      sanitized.length !== questions.length ||
      sanitized.some((question, currentQuestion) => question !== questions[currentQuestion]);
    if (changed) {
      questions = sanitized;
      const first = cleanTutorText(questions[index] ?? '');
      db.prepare(
        `UPDATE hermes_tutor_sections
            SET check_questions_json = ?, check_index = ?, last_question = ?,
                updated_at = datetime('now')
          WHERE id = ? AND user_id = ?`,
      ).run(JSON.stringify(questions), index, first, current.id, userId);
      current.check_questions_json = JSON.stringify(questions);
      current.check_index = index;
      current.last_question = first;
    }
  }

  // Si por cualquier motivo la etapa «Comprobar» quedó sin preguntas (por
  // ejemplo, un apartado antiguo cuyo cuestionario se descartó), se crean al
  // instante para que la pantalla nunca aparezca en blanco.
  if (current && current.stage === 'check' && questions.length === 0) {
    const ensured = ensureSectionQuestions(userId, documentId, current);
    questions = ensured.questions;
    current.check_index = ensured.index;
    current.last_question = ensured.question;
  }
  // Si la etapa «Aplicación práctica» quedó abierta sin texto (versiones
  // anteriores no guardaban la columna o la lectura la omitía), se construye y
  // guarda al instante: el estudiante ve el caso práctico sin pulsar nada.
  if (current && current.stage === 'practice' && !cleanTutorText(current.practice_explanation ?? '')) {
    const practice = fallbackPracticeText(current, sourceTextOf(userId, current.id));
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET practice_explanation = ?, last_explanation = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(practice, practice, current.id, userId);
    current.practice_explanation = practice;
    current.last_explanation = practice;
  }

  const messages = (
    db
      .prepare(
        `SELECT id, role, kind, content, section_id, created_at
           FROM hermes_tutor_messages
          WHERE document_id = ? AND user_id = ?
          ORDER BY created_at DESC, rowid DESC
          LIMIT 60`,
      )
      .all(documentId, userId) as Array<{
      id: string;
      role: 'user' | 'assistant';
      kind: string;
      content: string;
      section_id: string | null;
      created_at: string;
    }>
  ).reverse();

  // Preparar la clase mientras el estudiante lee la pantalla: si el material
  // aún no existe, se empieza a generar en segundo plano. Al pulsar «Comenzar
  // clase» la petición ya está en marcha (o terminada) y la espera se reduce.
  if (
    current &&
    (!current.simple_explanation ||
      !current.legal_explanation ||
      parseList(current.check_questions_json).length === 0)
  ) {
    void materialFor(userId, doc, current).catch(() => undefined);
  }

  return {
    document: { id: doc.id, name: doc.name, pages: doc.pages },
    sections: sections.map((s) => ({
      id: s.id,
      position: s.position,
      title: s.title,
      page: s.page,
      status: s.status,
      stage: s.stage,
      attempts: s.attempts,
      chars: s.chars,
      question: cleanTutorText(s.last_question ?? '') || null,
    })),
    current: current
      ? {
          id: current.id,
          position: current.position,
          title: current.title,
          page: current.page,
          status: current.status,
          stage: current.stage,
          attempts: current.attempts,
          simple: current.simple_explanation ? cleanTutorText(current.simple_explanation) : null,
          legal: current.legal_explanation ? cleanTutorText(current.legal_explanation) : null,
          practice: current.practice_explanation ? cleanTutorText(current.practice_explanation) : null,
          question: cleanTutorText(questionAt(current) || '') || null,
          checkIndex: current.check_index,
          checkTotal: questions.length,
          checkAttempts: current.check_attempts,
          keywords: parseList(current.keywords_json),
          memory: current.memory_tip ? cleanTutorText(current.memory_tip) : null,
          verdict: current.last_verdict,
        }
      : null,
    progress,
    messages,
    finished: progress.total > 0 && progress.understood === progress.total,
    weak: sections
      .filter((s) => s.status === 'needs_review' || s.status === 'skipped' || s.status === 'pending')
      .map((s) => ({
        id: s.id,
        position: s.position,
        title: s.title,
        page: s.page,
        status: s.status,
        stage: s.stage,
      })),
  };
}

/**
 * Construye (o recupera) el material completo de una sección. Se guarda en la
 * fila para que la clase se reanude sin repetir la llamada al modelo.
 */
const materialBuilds = new Map<string, Promise<LessonMaterial>>();

/**
 * «Más simple» y «otro ejemplo» se repiten mucho. La respuesta ya generada se
 * guarda en memoria para que el segundo toque sea instantáneo y no dependa del
 * proveedor de IA. La clave incluye el texto anterior: si la explicación cambia,
 * se genera una variante nueva.
 */
const reteachCache = new Map<string, string>();
const RETEACH_CACHE_LIMIT = 160;

function reteachKey(sectionId: string, reason: string, previous: string): string {
  return `${sectionId}:${reason}:${previous.length}:${previous.slice(0, 80)}`;
}

function rememberReteach(key: string, explanation: string) {
  if (reteachCache.size >= RETEACH_CACHE_LIMIT) {
    const oldest = reteachCache.keys().next().value;
    if (oldest) reteachCache.delete(oldest);
  }
  reteachCache.set(key, explanation);
}

async function materialFor(
  userId: string,
  doc: DocRow,
  section: SectionRow,
  signal?: AbortSignal,
): Promise<LessonMaterial> {
  const storedQuestions = finalizeQuestions(
    sourceTextOf(userId, section.id),
    parseList(section.check_questions_json),
  );
  if (section.simple_explanation && section.legal_explanation && storedQuestions.length > 0) {
    return {
      simple: section.simple_explanation,
      legal: section.legal_explanation,
      practice: section.practice_explanation ?? '',
      questions: storedQuestions,
      keywords: parseList(section.keywords_json),
      memory: section.memory_tip ?? '',
      fallback: false,
    };
  }

  // Dos pantallas pueden pedir el mismo material a la vez (preparar la clase y
  // pulsar «Comenzar»). Comparten una sola generación en vez de duplicar la IA.
  const running = materialBuilds.get(section.id);
  if (running) return running;

  const job = (async (): Promise<LessonMaterial> => {
    const material = await buildLesson({
      title: section.title,
      text: sourceTextOf(userId, section.id),
      documentName: doc.name,
      page: section.page,
      signal,
    });

    // Solo se guardan los materiales pedagógicos. La etapa, el último mensaje y
    // los intentos NO se tocan aquí: preparar la clase por adelantado jamás debe
    // reiniciar «Continuar clase» ni simular un intento del estudiante.
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET simple_explanation = ?, legal_explanation = ?, practice_explanation = ?,
              check_questions_json = CASE
                WHEN check_questions_json IS NULL OR check_questions_json IN ('', '[]')
                THEN ? ELSE check_questions_json END,
              keywords_json = ?, memory_tip = ?,
              status = CASE WHEN status = 'pending' THEN 'evaluating' ELSE status END,
              updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(
      material.simple,
      material.legal,
      material.practice,
      JSON.stringify(material.questions),
      JSON.stringify(material.keywords),
      material.memory,
      section.id,
      userId,
    );

    return material;
  })();

  materialBuilds.set(section.id, job);
  try {
    return await job;
  } finally {
    materialBuilds.delete(section.id);
  }
}

async function timed<T>(ms: number, run: (signal: AbortSignal) => Promise<T>, fallback: () => T): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } catch {
    return fallback();
  } finally {
    clearTimeout(timer);
  }
}

function fallbackPracticeText(section: SectionRow, source: string): string {
  return cleanTutorText(
    `Caso práctico: piensa en una situación real relacionada con «${section.title}». ` +
      `El documento dice: «${quote(informativeText(source) || source, 500)}». ` +
      'Identifica el problema jurídico, la regla que lo resuelve y la consecuencia. ' +
      'Explícalo con tus palabras usando solo lo que dice el texto.',
  );
}

/** Guarda las preguntas del apartado y devuelve la que toca mostrar. */
function storeQuestions(userId: string, section: SectionRow, questions: string[]) {
  const index = Math.min(Math.max(0, section.check_index), Math.max(0, questions.length - 1));
  const question = cleanTutorText(questions[index] ?? questions[0] ?? '');
  const json = JSON.stringify(questions);
  if (json !== section.check_questions_json || index !== section.check_index) {
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET check_questions_json = ?, check_index = ?, last_question = ?,
              updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(json, index, question, section.id, userId);
  }
  section.check_questions_json = json;
  section.check_index = index;
  section.last_question = question;
  return { questions, index, question };
}

/**
 * Garantiza que el apartado tenga preguntas antes de abrir «Comprobar».
 * Primero respeta las que ya existen; si estaban vacías o solo traían el
 * cuestionario del documento, crea preguntas analíticas al instante con el
 * texto real. Así nunca aparece una pantalla de preguntas en blanco ni hay que
 * esperar a que el proveedor de IA responda.
 */
function ensureSectionQuestions(
  userId: string,
  documentId: string,
  section: SectionRow,
  preferred?: string[],
) {
  const source = sourceTextOf(userId, section.id);
  let questions = finalizeQuestions(
    source,
    preferred && preferred.length > 0 ? preferred : parseList(section.check_questions_json),
  );
  // Si el banco ya tiene preguntas de este subtema, se usan antes que el
  // generador local: las redactó la IA y están aprobadas por la revisión final.
  if (questions.length === 0) {
    const bank = bankPromptsForSection(userId, documentId, documentBankHash(userId, documentId), section.position);
    if (bank.length >= 3 && !looksDeterministic(bank)) {
      questions = finalizeQuestions(source, bank);
    }
  }
  if (questions.length === 0) questions = finalizeQuestions(source, analyticalQuestions(section.title, source, 12));
  if (questions.length === 0) {
    const rawTitle = cleanTutorText(section.title).replace(/[«»"“”]/g, '').trim();
    const topic = rawTitle
      ? rawTitle.charAt(0).toLocaleLowerCase('es') + rawTitle.slice(1)
      : 'este apartado';
    questions = finalizeQuestions(source, [
      `¿Qué problema jurídico plantea ${topic} y cómo lo resuelve?`,
      `¿Qué requisitos o elementos deben presentarse en ${topic}?`,
      `¿Cómo aplicarías ${topic} a un caso concreto?`,
    ]);
  }
  if (questions.length === 0) {
    // Último recurso: preguntas claras que se responden con cualquier apartado.
    questions = [
      '¿Qué problema jurídico plantea este apartado y cómo lo resuelve?',
      '¿Qué requisitos o elementos deben presentarse?',
      '¿Cómo aplicarías esta idea a un caso concreto?',
    ];
  }
  return storeQuestions(userId, section, questions);
}

/**
 * ¿Este lote lo construyó el generador local? Se usa para saber si conviene
 * pedir a la IA un lote mejor sin pisar preguntas que el estudiante ya está
 * respondiendo.
 */
function looksDeterministic(questions: string[]): boolean {
  if (questions.length === 0) return true;
  const stems = [
    /^El texto sostiene que/,
    /^¿Cómo le explicarías a un compañero/,
    /^¿Qué es «/,
    /^¿Qué significa «/,
    /^¿Cuál es el bien jurídico/,
    /^¿Qué bien jurídico protege /,
    /^¿En qué consiste /,
    /^¿Cuál es (?:el|la) /,
    /^¿Qué requisitos deben presentarse/,
    /^¿Por qué es importante /,
    /^¿Qué diferencia hay entre /,
    /^¿Qué elementos o requisitos deben presentarse/,
    /^¿Qué finalidad persigue /,
    /^¿Qué hecho provoca qué consecuencia/,
    /^¿De qué depende la gravedad/,
    /^¿Qué conducta está prohibida/,
    /^¿Qué conducta afecta /,
    /^¿Cómo se vulnera /,
    /^¿Qué caso (?:concreto )?pondría en riesgo /,
    /^¿Qué consecuencia (?:jurídica )?se deriva /,
    /^¿Qué consecuencias? produce /,
    /^¿Qué rasgos permiten reconocer /,
    /^¿Qué papel cumple/,
    /^¿Qué problema jurídico/,
    /^¿Qué hechos, sujetos y consecuencias/,
    /^¿Qué afirmación /,
    /^¿Qué afirmación del texto/,
    /^¿Qué ejemplo /,
    /^¿Qué requisito, si faltara/,
    /^¿Cómo resumirías/,
    /^¿Qué idea de /,
    /^¿Cuál es la idea central/,
    /^¿Cómo aplicarías/,
    /^¿Qué relación hay entre /,
    /^¿Qué pasaría si faltara /,
    /^¿Cómo se manifiesta /,
    /^¿Qué se indica sobre /,
    /^¿Cuál de estas afirmaciones describe mejor /,
    /^¿Qué elementos permiten identificar /,
    /^¿Qué características /,
  ];
  return (
    questions.filter((question) => stems.some((stem) => stem.test(question))).length >=
    Math.ceil(questions.length / 2)
  );
}

const aiWarmups = new Set<string>();

/**
 * Preguntas del paso actual. Si el apartado todavía tiene el lote local, se
 * pide a la IA un lote mejor con una espera corta; si responde, se usa desde la
 * primera pregunta. Si falla o tarda demasiado, se muestra el lote local sin
 * dejar la pantalla vacía. Cuando el estudiante ya está en una pregunta
 * avanzada, nunca se reordena la lista bajo sus pies.
 */
async function questionsForStep(
  userId: string,
  documentId: string,
  section: SectionRow,
  source: string,
) {
  const stored = finalizeQuestions(source, parseList(section.check_questions_json));
  const canReplace = section.stage !== 'check' || section.check_index === 0;
  if (!canReplace || (stored.length >= 3 && !looksDeterministic(stored))) {
    return {
      ...ensureSectionQuestions(userId, documentId, section, stored.length > 0 ? stored : undefined),
      aiNote: null,
    };
  }
  // El banco del documento se consulta antes de llamar de nuevo a la IA.
  const bank = bankPromptsForSection(userId, documentId, documentBankHash(userId, documentId), section.position);
  if (bank.length >= 3 && !looksDeterministic(bank)) {
    const fromBank = finalizeQuestions(source, bank);
    if (fromBank.length >= 3) return { ...storeQuestions(userId, section, fromBank), aiNote: null };
  }
  const ai = await generateTutorQuestionsWithAI({
    title: section.title,
    text: source,
    count: 8,
    signal: AbortSignal.timeout(25_000),
  });
  if (ai.length >= 3) return { ...storeQuestions(userId, section, ai), aiNote: null };
  // Si hay un proveedor configurado y no redactó nada, el lote local no es una
  // respuesta de la IA: se avisa con la causa real en lugar de mostrarlo como si
  // lo hubiera escrito el modelo.
  const aiNote = config.ai.configured && aiHealth().lastError ? aiUnavailableMessage() : null;
  return {
    ...ensureSectionQuestions(userId, documentId, section, stored.length > 0 ? stored : undefined),
    aiNote,
  };
}

/**
 * Mejora en segundo plano las preguntas del apartado con el modelo. La
 * respuesta al estudiante ya salió con el lote local; cuando la IA termina, se
 * guarda para las siguientes preguntas. Nunca se cambia la pregunta que ya se
 * está mostrando: si está en «Comprueba», se conserva al inicio de la lista.
 *
 * El reintento ante el límite del plan gratuito se activa solo aquí: es trabajo
 * de fondo, así que puede esperar el turno sin retrasar la pantalla.
 */
async function warmQuestionsWithAI(
  userId: string,
  documentId: string,
  section: SectionRow,
  source: string,
): Promise<void> {
  if (aiWarmups.has(section.id)) return;
  if (section.stage === 'check' && section.check_index > 0) return;
  if (!looksDeterministic(parseList(section.check_questions_json))) return;
  aiWarmups.add(section.id);
  try {
    const ai = await generateTutorQuestionsWithAI({
      title: section.title,
      text: source,
      count: 10,
      signal: AbortSignal.timeout(75_000),
      retryOnLimit: true,
    });
    if (ai.length < 3) return;
    const fresh = sectionsOf(userId, documentId).find((item) => item.id === section.id);
    if (!fresh || !looksDeterministic(parseList(fresh.check_questions_json))) return;
    if (fresh.stage === 'check' && fresh.check_index > 0) return;
    const current = cleanTutorText(fresh.last_question ?? '');
    const list =
      fresh.stage === 'check' && current
        ? [current, ...ai.filter((question) => question !== current)]
        : ai;
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET check_questions_json = ?, check_index = 0,
              last_question = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(JSON.stringify(list), list[0] ?? current, section.id, userId);
  } catch (err) {
    console.warn(
      '[hermes] no se pudieron mejorar las preguntas en segundo plano:',
      (err as Error).message,
    );
  } finally {
    aiWarmups.delete(section.id);
  }
}

/**
 * Precalienta las preguntas del apartado siguiente mientras el estudiante lee
 * el actual. Se hace en serie para no agotar el cupo gratuito y se apoya en la
 * caché compartida: si otro estudiante ya generó ese contenido, responde al
 * instante sin llamar a la IA. Nunca bloquea la pantalla.
 */
const PREWARM_AHEAD = 1;
const prewarmedSections = new Set<string>();
let prewarmQueue: Promise<void> = Promise.resolve();

function prewarmUpcomingSections(userId: string, documentId: string, afterPosition: number): void {
  if (!config.ai.configured) return;
  if (prewarmedSections.size > 500) prewarmedSections.clear();
  const upcoming = sectionsOf(userId, documentId)
    .filter(
      (section) =>
        section.position > afterPosition && section.position <= afterPosition + PREWARM_AHEAD,
    )
    .filter((section) => !prewarmedSections.has(section.id));
  for (const section of upcoming) {
    prewarmedSections.add(section.id);
    prewarmQueue = prewarmQueue
      .then(async () => {
        const fresh = sectionsOf(userId, documentId).find((item) => item.id === section.id);
        if (!fresh) return;
        await warmQuestionsWithAI(userId, documentId, fresh, sourceTextOf(userId, fresh.id));
      })
      .catch((err) => {
        console.warn(
          '[hermes] no se pudieron precalentar las preguntas:',
          (err as Error).message,
        );
      });
  }
}

export async function explainFor(
  userId: string,
  documentId: string,
  options: { sectionId?: string; step?: ExplainStep } = {},
) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const explicit = options.sectionId ? sections.find((s) => s.id === options.sectionId) : null;
  const section = explicit ?? currentOf(sections);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  // Si el estudiante elige una sección ya cerrada o saltada, se reabre desde la
  // explicación sencilla conservando el material que ya estaba guardado.
  const reopen = Boolean(explicit) && (section.status === 'skipped' || section.status === 'understood');
  if (reopen) {
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET status = 'evaluating', stage = 'simple', check_index = 0, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(section.id, userId);
  }

  const requested = options.step ?? (reopen ? 'simple' : section.stage ?? 'simple');
  const step: ExplainStep = reopen && !options.step ? 'simple' : requested;

  // Según avanza el estudiante, el siguiente apartado se prepara solo. Es un
  // trabajo de fondo: nunca retrasa la respuesta de esta pantalla.
  prewarmUpcomingSections(userId, documentId, section.position);

  // La respuesta siempre se refiere al apartado que se acaba de explicar,
  // aunque queden otros apartados abiertos de versiones anteriores.
  const stateFor = () => tutorState(userId, documentId, section.id);

  // «Aplicación práctica» responde al instante con el contenido del documento.
  // «Comprobar» consulta primero el banco y, si aún no hay preguntas de la IA,
  // espera un máximo de 25 s antes de mostrar el lote local como respaldo.
  if (step === 'practice') {
    const source = sourceTextOf(userId, section.id);
    const storedPractice = cleanTutorText(section.practice_explanation ?? '');
    const practice = storedPractice || fallbackPracticeText(section, source);
    const { questions, index, question, aiNote } = await questionsForStep(userId, documentId, section, source);
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET stage = 'practice', status = 'evaluating', practice_explanation = ?, last_explanation = ?,
              check_questions_json = ?, check_index = ?, last_question = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(practice, practice, JSON.stringify(questions), index, question, section.id, userId);
    addMessage(userId, documentId, section.id, 'assistant', practice, 'practice');
    section.stage = 'practice';
    section.check_index = index;
    section.last_question = question;
    void warmQuestionsWithAI(userId, documentId, section, source);
    if (!section.simple_explanation || !section.legal_explanation) {
      void materialFor(userId, doc, section).catch(() => undefined);
    }
    return {
      done: false as const,
      stage: 'practice' as const,
      section: { id: section.id, title: section.title, page: section.page, position: section.position },
      practice,
      fallback: !storedPractice,
      aiNote,
      state: stateFor(),
    };
  }

  if (step === 'check') {
    const { questions, index, question, aiNote } = await questionsForStep(
      userId,
      documentId,
      section,
      sourceTextOf(userId, section.id),
    );
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET stage = 'check', status = 'evaluating', check_questions_json = ?, check_index = ?,
              last_question = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(JSON.stringify(questions), index, question, section.id, userId);
    addMessage(userId, documentId, section.id, 'assistant', question, 'check');
    section.stage = 'check';
    section.check_index = index;
    section.last_question = question;
    void warmQuestionsWithAI(userId, documentId, section, sourceTextOf(userId, section.id));
    return {
      done: false as const,
      stage: 'check' as const,
      section: { id: section.id, title: section.title, page: section.page, position: section.position },
      question,
      checkIndex: index,
      checkTotal: questions.length,
      fallback: false,
      aiNote,
      state: stateFor(),
    };
  }

  const lesson = await timed(
    LESSON_TIMEOUT_MS,
    (signal) => materialFor(userId, doc, section, signal),
    () => ({
      simple: section.simple_explanation ?? '',
      legal: section.legal_explanation ?? '',
      practice: section.practice_explanation ?? '',
      questions: finalizeQuestions(
        sourceTextOf(userId, section.id),
        parseList(section.check_questions_json),
      ),
      keywords: parseList(section.keywords_json),
      memory: section.memory_tip ?? '',
      fallback: true,
    }),
  );
  // También se limpia el material guardado antes de esta corrección: así una
  // explicación antigua tampoco menciona al profesor ni numera apartados.
  lesson.simple = cleanTutorText(lesson.simple);
  lesson.legal = cleanTutorText(lesson.legal);
  lesson.practice = cleanTutorText(lesson.practice);
  lesson.memory = cleanTutorText(lesson.memory);
  lesson.questions = lesson.questions.map((question) => cleanTutorText(question));

  // Las secciones creadas antes de la etapa práctica no tienen ese texto. Se
  // construye una aplicación práctica con el texto literal, sin inventar nada.
  if (!lesson.practice) {
    const source = sourceTextOf(userId, section.id);
    lesson.practice = cleanTutorText(
      `Caso práctico: piensa en una situación real relacionada con «${section.title}». ` +
        `El documento dice: «${quote(informativeText(source) || source, 500)}». ` +
        'Identifica el problema jurídico, la regla que lo resuelve y la consecuencia. ' +
        'Explícalo con tus palabras usando solo lo que dice el texto.',
    );
  }

  if (step === 'simpler' || step === 'example' || step === 'reinforce') {
    const previous = cleanTutorText(section.simple_explanation || lesson.simple);
    const key = reteachKey(section.id, step, previous);
    const cached = reteachCache.get(key);
    const result = cached
      ? { explanation: cached, fallback: false }
      : await timed(
          RETEACH_TIMEOUT_MS,
          (signal) =>
            simplifyLessonExplanation({
              title: section.title,
              text: sourceTextOf(userId, section.id),
              documentName: doc.name,
              page: section.page,
              previous,
              reason: step,
              signal,
            }),
          () => ({
            explanation: cleanTutorText(
              `${previous}\n\nVolvamos al texto exacto para no confundirnos: «${quote(sourceTextOf(userId, section.id), 500)}».`,
            ),
            fallback: true,
          }),
        );
    result.explanation = cleanTutorText(result.explanation);
    if (!cached && !result.fallback) rememberReteach(key, result.explanation);

    db.prepare(
      `UPDATE hermes_tutor_sections
          SET stage = 'simple', simple_explanation = ?, last_explanation = ?,
              status = 'evaluating', check_attempts = check_attempts + 1,
              updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(result.explanation, result.explanation, section.id, userId);
    addMessage(userId, documentId, section.id, 'assistant', result.explanation, 'simple');

    return {
      done: false as const,
      stage: 'simple' as const,
      section: { id: section.id, title: section.title, page: section.page, position: section.position },
      simple: result.explanation,
      fallback: result.fallback,
      state: stateFor(),
    };
  }

  if (step === 'legal') {
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET stage = 'legal', status = 'evaluating', last_explanation = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(lesson.legal, section.id, userId);
    addMessage(userId, documentId, section.id, 'assistant', lesson.legal, 'legal');
    return {
      done: false as const,
      stage: 'legal' as const,
      section: { id: section.id, title: section.title, page: section.page, position: section.position },
      legal: lesson.legal,
      fallback: lesson.fallback,
      state: stateFor(),
    };
  }

  if (step === 'memory') {
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET stage = 'memory', status = 'evaluating', memory_tip = ?, keywords_json = ?,
              updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(lesson.memory, JSON.stringify(lesson.keywords), section.id, userId);
    addMessage(
      userId,
      documentId,
      section.id,
      'assistant',
      `${lesson.memory}\n\nPalabras clave: ${lesson.keywords.join(', ')}`,
      'memory',
    );
    return {
      done: false as const,
      stage: 'memory' as const,
      section: { id: section.id, title: section.title, page: section.page, position: section.position },
      memory: lesson.memory,
      keywords: lesson.keywords,
      fallback: lesson.fallback,
      state: stateFor(),
    };
  }

  // Etapa inicial: explicación desde cero.
  db.prepare(
    `UPDATE hermes_tutor_sections
        SET stage = 'simple', status = 'evaluating', last_explanation = ?, last_question = ?,
            attempts = attempts + 1, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(lesson.simple, lesson.questions[0] ?? '', section.id, userId);
  addMessage(userId, documentId, section.id, 'assistant', lesson.simple, 'simple');
  return {
    done: false as const,
    stage: 'simple' as const,
    section: { id: section.id, title: section.title, page: section.page, position: section.position },
    simple: lesson.simple,
    fallback: lesson.fallback,
    state: stateFor(),
  };
}

/**
 * Renueva las preguntas del apartado actual (o del indicado) con un enfoque
 * analítico. Responde al instante con preguntas construidas a partir del texto
 * real, sin esperar al proveedor de IA ni cambiar la pregunta que el estudiante
 * ya está respondiendo.
 */
export async function regenerateQuestionsFor(userId: string, documentId: string, sectionId?: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section = (sectionId ? sections.find((s) => s.id === sectionId) : currentOf(sections)) ?? null;
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  const source = sourceTextOf(userId, section.id);
  // «Mejorar preguntas» sí usa el modelo: el estudiante pidió expresamente
  // preguntas nuevas y acepta una espera breve. Si el proveedor falla, se
  // conserva el generador analítico local para no dejar la pantalla vacía.
  const ai = await generateTutorQuestionsWithAI({
    title: section.title,
    text: source,
    count: 10,
    signal: AbortSignal.timeout(25_000),
  });
  const questions = finalizeQuestions(
    source,
    ai.length >= 3 ? ai : analyticalQuestions(section.title, source, 12),
  );
  const first = cleanTutorText(questions[0] ?? '');
  const json = JSON.stringify(questions);
  db.prepare(
    `UPDATE hermes_tutor_sections
        SET check_questions_json = ?, check_index = 0, check_attempts = 0,
            stage = 'check', status = 'evaluating', last_question = ?, last_verdict = NULL,
            updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(json, first, section.id, userId);
  addMessage(userId, documentId, section.id, 'assistant', first, 'check');

  return {
    done: false as const,
    questions,
    fallback: ai.length < 3,
    aiNote:
      ai.length < 3 && config.ai.configured && aiHealth().lastError
        ? aiUnavailableMessage()
        : null,
    state: tutorState(userId, documentId, section?.id),
  };
}

export async function answerFor(userId: string, documentId: string, answerText: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section = sections.find((s) => s.id === currentOf(sections)?.id);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  const questions = parseList(section.check_questions_json);
  const question = questionAt(section);
  const source = sourceTextOf(userId, section.id);
  // La respuesta esperada se busca con las palabras de la pregunta (no solo
  // con el título): así la comparación apunta al fragmento que de verdad
  // responde lo que se preguntó, aunque el verbo esté conjugado.
  const expected =
    sentenceForQuestion(source, `${question} ${section.title}`) || bestQuote(source, section.title);
  const citation = citationFor(doc, section);

  // La corrección con IA no debe dejar la clase colgada: si tarda, se usa la
  // evaluación léxica contra el texto, que ya está calculada.
  const grade = await timed<GradeResult>(
    GRADE_TIMEOUT_MS,
    (signal) =>
      gradeOpenAnswer({
        question: {
          kind: 'open',
          prompt: question,
          expected,
          sourceText: source,
          page: section.page,
          section: section.title,
          citations: [citation],
          options: [],
          correctIndex: null,
        },
        answerText,
        signal,
      }),
    () => ({
      verdict: 'partial',
      score: 0.5,
      feedback: 'No pude revisar la respuesta con calma. Vuelve a intentarlo con una frase completa.',
      missing: [],
      expected,
      sourceText: source,
      page: section.page,
      section: section.title,
      citation,
    }),
  );

  addMessage(userId, documentId, section.id, 'user', answerText, 'answer');

  // Si el modelo no responde, se corta o exige palabras literales, la
  // comprobación no puede castigar una respuesta correcta: se mide su respaldo
  // real en el texto y su ajuste a lo que preguntó el apartado.
  let effective = grade;
  const words = answerText.split(/\s+/).filter(Boolean).length;
  if (effective.verdict !== 'correct' && words >= 5) {
    const support = lexicalSupport(source, answerText);
    const focus = questionOverlap(question, answerText);
    const answerTerms = contentTerms(answerText).length;
    const novel = novelTerms(question, answerText);
    const novelRatio = novel / Math.max(answerTerms, 1);
    // Correcta si el texto la respalda, o si responde a la pregunta con ideas
    // propias (no solo repite la pregunta con relleno) y se apoya en el texto.
    const precise = support >= 0.7 || (focus >= 2 && novel >= 2 && novelRatio >= 0.4 && support >= 0.35);
    if (precise) {
      effective = {
        ...effective,
        verdict: 'correct',
        score: 1,
        missing: [],
        feedback: `Correcto. Tu respuesta recoge lo que dice el documento: «${sentenceForQuestion(source, answerText).slice(0, 240)}».`,
      };
    } else if ((support >= 0.35 || focus >= 2) && effective.verdict === 'incorrect') {
      effective = { ...effective, verdict: 'partial', score: 0.5 };
    }
  }

  if (effective.verdict === 'correct') {
    const nextIndex = section.check_index + 1;
    if (nextIndex < questions.length) {
      const nextQuestion = questions[nextIndex];
      db.prepare(
        `UPDATE hermes_tutor_sections
            SET status = 'evaluating', stage = 'check', check_index = ?, check_attempts = 0,
                last_verdict = ?, last_question = ?, updated_at = datetime('now')
          WHERE id = ? AND user_id = ?`,
      ).run(nextIndex, effective.verdict, nextQuestion, section.id, userId);
      addMessage(userId, documentId, section.id, 'assistant', `${effective.feedback}\n\n${nextQuestion}`, 'feedback');

      return {
        done: false as const,
        verdict: effective.verdict,
        score: effective.score,
        feedback: effective.feedback,
        missing: effective.missing,
        citation,
        stage: 'check' as const,
        question: nextQuestion,
        checkIndex: nextIndex,
        checkTotal: questions.length,
        section: { id: section.id, title: section.title, position: section.position, status: 'evaluating' },
        next: section,
        state: tutorState(userId, documentId, section?.id),
      };
    }

    // Última pregunta correcta: se pasa a fijar lo aprendido.
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET status = 'evaluating', stage = 'memory', check_index = ?, check_attempts = 0,
              last_verdict = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(nextIndex, effective.verdict, section.id, userId);
    const memory = section.memory_tip ?? '';
    const keywords = parseList(section.keywords_json);
    addMessage(
      userId,
      documentId,
      section.id,
      'assistant',
      `${effective.feedback}\n\n${memory}\n\nPalabras clave: ${keywords.join(', ')}`,
      'memory',
    );

    return {
      done: false as const,
      verdict: effective.verdict,
      score: effective.score,
      feedback: effective.feedback,
      missing: effective.missing,
      citation,
      stage: 'memory' as const,
      memory,
      keywords,
      checkIndex: nextIndex,
      checkTotal: questions.length,
      section: { id: section.id, title: section.title, position: section.position, status: 'evaluating' },
      next: nextAfter(sections, section),
      state: tutorState(userId, documentId, section?.id),
    };
  }

  // Respuesta incompleta o equivocada: se explica qué falta y se da una pista.
  // La misma pregunta se mantiene. Solo después de dos fallos seguidos se vuelve
  // a explicar el apartado desde otro ángulo, siempre sin revelar la respuesta.
  const attempts = effective.verdict === 'unclear' ? section.check_attempts : section.check_attempts + 1;
  const hint = hintFor(question, source, answerText, effective.missing);
  const missingText =
    effective.missing.length > 0
      ? ` Te falta considerar: ${effective.missing.slice(0, 3).join('; ')}.`
      : '';
  const diagnosis =
    effective.verdict === 'unclear'
      ? 'No terminé de entender tu respuesta.'
      : effective.verdict === 'partial'
        ? `Vas por buen camino, pero la idea todavía no está completa.${missingText}`
        : `Tu respuesta se aleja de lo que explica el documento.${missingText}`;

  let reteach: string | null = null;
  if (attempts >= 2 && effective.verdict !== 'unclear') {
    const previous = section.simple_explanation || '';
    const result = await timed(
      RETEACH_TIMEOUT_MS,
      (signal) =>
        simplifyLessonExplanation({
          title: section.title,
          text: source,
          documentName: doc.name,
          page: section.page,
          previous,
          reason: 'reinforce',
          signal,
        }),
      () => ({
        explanation: `${previous}\n\nVolvamos al texto exacto: «${quote(source, 500)}».`,
        fallback: true,
      }),
    );
    reteach = result.explanation;
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET last_explanation = ?, status = 'evaluating', stage = 'check', check_attempts = ?,
              last_verdict = ?, last_question = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(reteach, attempts, effective.verdict, question, section.id, userId);
    addMessage(userId, documentId, section.id, 'assistant', reteach, 'simple');
  } else {
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET status = 'evaluating', stage = 'check', check_attempts = ?,
              last_verdict = ?, last_question = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(attempts, effective.verdict, question, section.id, userId);
  }

  const feedback = `${diagnosis}\n\n${hint}`;
  const closing =
    attempts >= 2
      ? 'Te lo explico de otra forma. Ahora intenta responder la misma pregunta con tus palabras.'
      : 'Piénsalo un momento y vuelve a intentarlo con la misma pregunta.';
  addMessage(
    userId,
    documentId,
    section.id,
    'assistant',
    `${feedback}${reteach ? `\n\n${reteach}` : ''}\n\n${closing}`,
    'feedback',
  );

  return {
    done: false as const,
    verdict: effective.verdict,
    score: effective.score,
    feedback,
    missing: effective.missing,
    citation,
    stage: 'check' as const,
    reteach,
    question,
    checkIndex: section.check_index,
    checkTotal: questions.length,
    section: { id: section.id, title: section.title, position: section.position, status: 'evaluating' },
    next: section,
    state: tutorState(userId, documentId, section?.id),
  };
}

/** Cierra la sección cuando el estudiante ya fijó la definición y la frase modelo. */
export function completeFor(userId: string, documentId: string, sectionId?: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section = (sectionId ? sections.find((s) => s.id === sectionId) : null) ?? currentOf(sections);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  db.prepare(
    `UPDATE hermes_tutor_sections
        SET status = 'understood', stage = 'memory', last_verdict = 'understood',
            updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(section.id, userId);

  addMessage(
    userId,
    documentId,
    section.id,
    'assistant',
    `«${section.title}» queda aprendido. Ya puedes explicarlo con palabras sencillas, con el término jurídico y con una respuesta de examen.`,
    'done',
  );

  const updated = sectionsOf(userId, documentId);
  const next = nextAfter(updated, section);
  return {
    done: false as const,
    completed: { id: section.id, title: section.title, position: section.position },
    next: next ? { id: next.id, title: next.title, position: next.position, status: next.status } : null,
    state: tutorState(userId, documentId, section?.id),
  };
}

export function skipFor(userId: string, documentId: string, sectionId?: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section = (sectionId ? sections.find((s) => s.id === sectionId) : null) ?? currentOf(sections);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  db.prepare(
    `UPDATE hermes_tutor_sections
        SET status = 'skipped', last_verdict = 'skipped', updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(section.id, userId);

  addMessage(
    userId,
    documentId,
    section.id,
    'assistant',
    `Dejamos «${section.title}» para después. Queda anotado en “Lo que te falta” para retomarlo cuando quieras.`,
    'skip',
  );

  const updated = sectionsOf(userId, documentId);
  return {
    done: false as const,
    skipped: { id: section.id, title: section.title, position: section.position },
    next: nextAfter(updated, section),
    state: tutorState(userId, documentId, section?.id),
  };
}

/**
 * Salta solo la pregunta actual. El subtema sigue abierto y queda anotado que
 * esa pregunta no se respondió; si era la última, se pasa a la fijación.
 */
export function skipQuestionFor(userId: string, documentId: string, sectionId?: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section = (sectionId ? sections.find((s) => s.id === sectionId) : null) ?? currentOf(sections);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  const questions = parseList(section.check_questions_json);
  const nextIndex = section.check_index + 1;

  if (nextIndex < questions.length) {
    const nextQuestion = questions[nextIndex];
    db.prepare(
      `UPDATE hermes_tutor_sections
          SET status = 'evaluating', stage = 'check', check_index = ?, check_attempts = 0,
              last_verdict = 'skipped', last_question = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`,
    ).run(nextIndex, nextQuestion, section.id, userId);
    addMessage(
      userId,
      documentId,
      section.id,
      'assistant',
      `Saltaste esta pregunta. Siguiente pregunta: ${nextQuestion}`,
      'check',
    );
    return {
      done: false as const,
      skipped: true as const,
      stage: 'check' as const,
      question: nextQuestion,
      checkIndex: nextIndex,
      checkTotal: questions.length,
      section: { id: section.id, title: section.title, position: section.position, status: 'evaluating' },
      state: tutorState(userId, documentId, section?.id),
    };
  }

  db.prepare(
    `UPDATE hermes_tutor_sections
        SET status = 'evaluating', stage = 'memory', check_index = ?, check_attempts = 0,
            last_verdict = 'skipped', updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(nextIndex, section.id, userId);
  const memory = section.memory_tip ?? '';
  const keywords = parseList(section.keywords_json);
  addMessage(
    userId,
    documentId,
    section.id,
    'assistant',
    `Saltaste la última pregunta.\n\n${memory}${keywords.length ? `\n\nPalabras clave: ${keywords.join(', ')}` : ''}`,
    'memory',
  );
  return {
    done: false as const,
    skipped: true as const,
    stage: 'memory' as const,
    memory,
    keywords,
    checkIndex: nextIndex,
    checkTotal: questions.length,
    section: { id: section.id, title: section.title, position: section.position, status: 'evaluating' },
    state: tutorState(userId, documentId, section?.id),
  };
}
