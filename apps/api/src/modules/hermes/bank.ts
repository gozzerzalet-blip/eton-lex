/**
 * Banco de preguntas por documento y subtema.
 *
 * La IA redacta las preguntas una vez y el resultado se guarda con su respuesta
 * esperada, explicación y cita. La tutoría y los cuestionarios lo reutilizan:
 *  - el estudiante no ve dos veces la misma idea;
 *  - el mismo documento no se vuelve a generar en cada intento;
 *  - el banco sobrevive a recargas y reinicios del servidor.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { aiCreditsExhausted } from '../ai/health.js';
import { db, uuid } from '../../db/index.js';
import { areSimilarQuestions, isQuestionAcceptable } from './question-quality.js';
import { generateQuestions } from './questions.js';
import type { HermesChunk, HermesQuestion } from './grounding.js';

export type BankSection = {
  position: number;
  title: string;
  page: number | null;
  sourceText: string;
  chunkIndex: number;
};

type BankRow = {
  id: string;
  section_position: number;
  section_title: string;
  kind: HermesQuestion['kind'];
  prompt: string;
  options_json: string;
  correct_json: string;
  expected_text: string;
  explanation: string;
  source_text: string;
  page: number | null;
  section: string | null;
  chunk_index: number | null;
  citations_json: string;
  used_count: number;
};

// Subir esta versión invalida los bancos anteriores para que se regeneren con
// las reglas nuevas de redacción y deduplicación. La versión 2 descartó los
// bancos que se llenaron con preguntas de plantilla mezcladas con las de la IA.
// La versión 3 regenera con el método de banco de análisis por subtema.
const BANK_VERSION = 3;
const MAX_SECTIONS = 60;

export function bankHash(sections: BankSection[]): string {
  return crypto
    .createHash('sha1')
    .update(
      [
        BANK_VERSION,
        ...sections.map(
          (section) => `${section.position}|${section.title}|${section.sourceText.slice(0, 20_000)}`,
        ),
      ].join('\n'),
    )
    .digest('hex');
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function chunkOf(section: BankSection): HermesChunk {
  return {
    id: `bank-${section.position}`,
    chunkIndex: section.chunkIndex,
    page: section.page,
    section: section.title,
    charOffset: 0,
    text: section.sourceText,
    label: section.title,
  };
}

function toQuestion(row: BankRow): HermesQuestion {
  const correct = parseJson<{ index?: number | null }>(row.correct_json, {});
  return {
    kind: row.kind,
    prompt: row.prompt,
    options: parseJson<string[]>(row.options_json, []),
    correctIndex:
      correct.index === null || correct.index === undefined || !Number.isInteger(Number(correct.index))
        ? null
        : Number(correct.index),
    expected: row.expected_text,
    explanation: row.explanation,
    sourceText: row.source_text,
    page: row.page,
    section: row.section,
    chunkIndex: row.chunk_index ?? 0,
    citations: parseJson(row.citations_json, []),
  };
}

function rowsOf(userId: string, documentId: string, hash: string): BankRow[] {
  return db
    .prepare(
      `SELECT id, section_position, section_title, kind, prompt, options_json, correct_json,
              expected_text, explanation, source_text, page, section, chunk_index, citations_json,
              used_count
         FROM hermes_question_bank
        WHERE user_id = ? AND document_id = ? AND content_hash = ?
        ORDER BY section_position ASC, rowid ASC`,
    )
    .all(userId, documentId, hash) as BankRow[];
}

/** Secciones del tutor, en orden, con el texto que las identifica. */
export function documentBankSections(userId: string, documentId: string): BankSection[] {
  return db
    .prepare(
      `SELECT position, title, page, source_text, start_chunk
         FROM hermes_tutor_sections
        WHERE document_id = ? AND user_id = ?
        ORDER BY position`,
    )
    .all(documentId, userId)
    .map((row) => {
      const item = row as {
        position: number;
        title: string;
        page: number | null;
        source_text: string;
        start_chunk: number;
      };
      return {
        position: item.position,
        title: item.title,
        page: item.page,
        sourceText: item.source_text,
        chunkIndex: item.start_chunk,
      };
    });
}

/** Clave estable del banco de un documento a partir de sus secciones reales. */
export function documentBankHash(userId: string, documentId: string): string {
  return bankHash(documentBankSections(userId, documentId));
}

export function bankPromptsForSection(
  userId: string,
  documentId: string,
  hash: string,
  sectionPosition: number,
): string[] {
  return db
    .prepare(
      `SELECT prompt FROM hermes_question_bank
        WHERE user_id = ? AND document_id = ? AND content_hash = ? AND section_position = ?
          AND kind IN ('open', 'definition', 'reasoning', 'truefalse')
        ORDER BY rowid ASC`,
    )
    .all(userId, documentId, hash, sectionPosition)
    .map((row) => String((row as { prompt: string }).prompt))
    .filter((prompt) => isQuestionAcceptable(prompt, { allowDefinition: true }));
}

/**
 * Preguntas del banco para un examen. Se prefieren las menos usadas y se
 * descartan las que repiten una pregunta ya trabajada en clase.
 */
export function bankQuestionsForExam(
  userId: string,
  documentId: string,
  hash: string,
  count: number,
  avoid: string[] = [],
  /** Si se indica, solo se usan preguntas de esos subtemas. */
  titles: string[] = [],
): HermesQuestion[] {
  const wanted = new Set(titles.map((title) => title.trim().toLowerCase()).filter(Boolean));
  const rows = rowsOf(userId, documentId, hash).filter(
    (row) => wanted.size === 0 || wanted.has(row.section_title.trim().toLowerCase()),
  );
  if (rows.length === 0) return [];
  const ordered = [...rows].sort(
    (a, b) => a.used_count - b.used_count || a.section_position - b.section_position,
  );
  const picked: BankRow[] = [];
  for (const row of ordered) {
    if (picked.length >= count) break;
    const question = toQuestion(row);
    if (!isQuestionAcceptable(question.prompt, {
      allowDefinition: question.kind === 'definition',
      requireQuestionMark: question.kind !== 'cloze' && question.kind !== 'match',
    })) {
      continue;
    }
    if (avoid.some((used) => areSimilarQuestions(question.prompt, used))) continue;
    if (picked.some((other) => areSimilarQuestions(question.prompt, other.prompt))) continue;
    picked.push(row);
  }
  if (picked.length === 0) return [];
  const mark = db.prepare(
    'UPDATE hermes_question_bank SET used_count = used_count + 1 WHERE id = ?',
  );
  picked.forEach((row) => mark.run(row.id));
  return picked.map(toQuestion);
}

export function saveBankQuestions(
  userId: string,
  documentId: string,
  hash: string,
  section: BankSection,
  questions: HermesQuestion[],
): number {
  if (questions.length === 0) return 0;
  const existing = new Set(
    db
      .prepare(
        `SELECT prompt FROM hermes_question_bank
          WHERE user_id = ? AND document_id = ? AND content_hash = ?`,
      )
      .all(userId, documentId, hash)
      .map((row) => String((row as { prompt: string }).prompt)),
  );
  const insert = db.prepare(
    `INSERT INTO hermes_question_bank
       (id, user_id, document_id, content_hash, section_position, section_title, kind, prompt,
        options_json, correct_json, expected_text, explanation, source_text, page, section,
        chunk_index, citations_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let saved = 0;
  for (const question of questions) {
    if (existing.has(question.prompt)) continue;
    if (!isQuestionAcceptable(question.prompt, {
      allowDefinition: question.kind === 'definition',
      requireQuestionMark: question.kind !== 'cloze' && question.kind !== 'match',
    })) {
      continue;
    }
    existing.add(question.prompt);
    insert.run(
      uuid(),
      userId,
      documentId,
      hash,
      section.position,
      section.title,
      question.kind,
      question.prompt,
      JSON.stringify(question.options),
      JSON.stringify({ index: question.correctIndex }),
      question.expected,
      question.explanation,
      question.sourceText,
      question.page,
      question.section,
      question.chunkIndex,
      JSON.stringify(question.citations),
    );
    saved += 1;
  }
  return saved;
}

function forgetOldBank(userId: string, documentId: string, hash: string) {
  db.prepare(
    'DELETE FROM hermes_question_bank WHERE user_id = ? AND document_id = ? AND content_hash <> ?',
  ).run(userId, documentId, hash);
}

const warmups = new Set<string>();
let warmQueue: Promise<void> = Promise.resolve();

/**
 * Genera en segundo plano las preguntas que falten de cada subtema. Se hace en
 * serie para no agotar el cupo gratuito ni saturar la API oficial; la caché
 * compartida evita repetir el trabajo entre usuarios.
 */
export function warmDocumentBank(
  userId: string,
  documentId: string,
  documentName: string,
  sections: BankSection[],
): void {
  if (!config.ai.configured || sections.length === 0) return;
  // Si el proveedor principal se quedó sin saldo, el respaldo gratuito solo
  // permite una respuesta cada 45 s. No se precalienta todo el documento: ese
  // turno se reserva para el examen o la pregunta que el estudiante espera.
  if (aiCreditsExhausted()) return;
  const key = `${userId}:${documentId}`;
  if (warmups.has(key)) return;
  warmups.add(key);
  const hash = bankHash(sections);
  forgetOldBank(userId, documentId, hash);

  // Una sola consulta para saber qué subtemas ya tienen preguntas; antes se
  // hacía una consulta por sección en cada apertura de la tutoría.
  const filled = new Set(
    db
      .prepare(
        `SELECT DISTINCT section_position FROM hermes_question_bank
          WHERE user_id = ? AND document_id = ? AND content_hash = ?`,
      )
      .all(userId, documentId, hash)
      .map((row) => Number((row as { section_position: number }).section_position)),
  );

  const pending = sections
    .filter((section) => section.sourceText.trim().length >= 80)
    .filter((section) => !filled.has(section.position))
    .slice(0, MAX_SECTIONS);

  warmQueue = warmQueue
    .then(async () => {
      for (const section of pending) {
        // Si el primer intento revela que el proveedor no tiene saldo, no se
        // siguen gastando llamadas en los demás subtemas. El respaldo gratuito
        // queda reservado para lo que el estudiante pida en pantalla.
        if (aiCreditsExhausted()) break;
        try {
          const count = Math.max(6, Math.min(10, Math.ceil(section.sourceText.length / 800) + 4));
          const generated = await generateQuestions({
            chunks: [chunkOf(section)],
            documentId,
            documentName,
            count,
            difficulty: 'intermedio',
            mode: 'repaso',
            types: ['open', 'definition', 'reasoning', 'multiple', 'truefalse'],
            signal: AbortSignal.timeout(120_000),
          });
          // El banco es material de la IA. Las preguntas deterministas son solo
          // un respaldo instantáneo y no deben mezclarse con las del modelo.
          if (generated.generatedBy !== 'ai') continue;
          saveBankQuestions(userId, documentId, hash, section, generated.questions);
        } catch (err) {
          console.warn(
            '[hermes] no se pudo preparar el banco de preguntas:',
            (err as Error).message,
          );
        }
      }
    })
    .catch((err) => {
      console.warn('[hermes] banco de preguntas interrumpido:', (err as Error).message);
    })
    .finally(() => {
      warmups.delete(key);
    });
}
