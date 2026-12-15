/**
 * Examen final de la tutoría de Hermes.
 *
 * Se habilita cuando el estudiante ya recorrió todos los subtemas del
 * documento. Las preguntas se construyen sobre el texto real de todas las
 * secciones (no de una sola), no repiten las preguntas de clase y se corrigen
 * una por una sin mostrar la nota hasta el final. La nota final se expresa
 * sobre 20 y se acompaña de un desglose y recomendaciones para repasar.
 *
 * Se guarda en las mismas tablas de exámenes (`hermes_exams`) con el modo
 * `tutor-final`, así que sobrevive a recargas y no necesita tablas nuevas.
 */
import { db, uuid } from '../../db/index.js';
import { config } from '../../config.js';
import {
  type HermesChunk,
  type HermesCitation,
  type HermesQuestion,
  type HermesQuestionKind,
} from './grounding.js';
import { generateQuestions, gradeOpenAnswer, withoutRepeats } from './questions.js';
import { ensureSections } from './tutor.js';
import { bankHash, bankQuestionsForExam, documentBankSections, saveBankQuestions } from './bank.js';

const FINAL_MODE = 'tutor-final';

type DocRow = { id: string; name: string; pages: number | null };

type SectionRow = {
  id: string;
  position: number;
  title: string;
  page: number | null;
  status: string;
  source_text: string;
  check_questions_json: string;
  start_chunk: number;
};

type QuestionRow = {
  id: string;
  position: number;
  kind: HermesQuestionKind;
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
  answer_text?: string | null;
  answer_index?: number | null;
  verdict?: string | null;
  answer_score?: number | null;
  feedback?: string | null;
  missing_json?: string | null;
};

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function listOf(json: string | null | undefined): string[] {
  const value = parseJson<unknown>(json, []);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function docOf(userId: string, documentId: string): DocRow | null {
  return (
    (db
      .prepare('SELECT id, name, pages FROM ai_documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as DocRow | undefined) ?? null
  );
}

function sectionsOf(userId: string, documentId: string): SectionRow[] {
  return db
    .prepare(
      `SELECT id, position, title, page, status, source_text, check_questions_json, start_chunk
         FROM hermes_tutor_sections
        WHERE document_id = ? AND user_id = ?
        ORDER BY position`,
    )
    .all(documentId, userId) as SectionRow[];
}

function latestExam(userId: string, documentId: string) {
  return (
    (db
      .prepare(
        `SELECT * FROM hermes_exams
          WHERE user_id = ? AND document_id = ? AND study_mode = ?
          ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(userId, documentId, FINAL_MODE) as any) ?? null
  );
}

function activeExam(userId: string, documentId: string) {
  return (
    (db
      .prepare(
        `SELECT * FROM hermes_exams
          WHERE user_id = ? AND document_id = ? AND study_mode = ? AND status = 'active'
          ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(userId, documentId, FINAL_MODE) as any) ?? null
  );
}

/** Toma fragmentos repartidos por todo el documento, no solo del principio. */
function sampleAcross<T>(items: T[], count: number): T[] {
  if (items.length <= count) return [...items];
  const out: T[] = [];
  const step = (items.length - 1) / Math.max(count - 1, 1);
  for (let index = 0; index < count; index += 1) {
    out.push(items[Math.round(index * step)]);
  }
  return out;
}

function chunkOf(section: SectionRow, documentName: string): HermesChunk {
  return {
    id: section.id,
    chunkIndex: section.start_chunk,
    page: section.page,
    section: section.title,
    charOffset: 0,
    text: section.source_text,
    label: `${documentName}${section.page ? ` · pág. ${section.page}` : ''} · ${section.title}`,
  };
}

function publicQuestion(row: QuestionRow) {
  return {
    id: row.id,
    position: row.position,
    kind: row.kind,
    prompt: row.prompt,
    options: parseJson<string[]>(row.options_json, []),
    page: row.page,
    section: row.section,
  };
}

function summary(userId: string, examId: string) {
  const row = db
    .prepare(
      `SELECT COUNT(q.id) AS total,
              COUNT(a.id) AS answered,
              COALESCE(SUM(CASE WHEN a.verdict = 'correct' THEN 1 ELSE 0 END), 0) AS correct,
              COALESCE(SUM(CASE WHEN a.verdict = 'partial' THEN 1 ELSE 0 END), 0) AS partial,
              COALESCE(SUM(CASE WHEN a.verdict = 'incorrect' THEN 1 ELSE 0 END), 0) AS incorrect,
              COALESCE(SUM(CASE WHEN a.verdict = 'unclear' THEN 1 ELSE 0 END), 0) AS unclear,
              COALESCE(SUM(a.score), 0) AS points
         FROM hermes_exam_questions q
         LEFT JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id AND a.user_id = ?
        WHERE q.exam_id = ?`,
    )
    .get(userId, examId) as any;
  const total = Number(row.total);
  const points = Number(row.points);
  return {
    total,
    answered: Number(row.answered),
    correct: Number(row.correct),
    partial: Number(row.partial),
    incorrect: Number(row.incorrect),
    unclear: Number(row.unclear),
    pending: Math.max(0, total - Number(row.answered)),
    percentage: total ? Math.round((points / total) * 100) : 0,
    grade: total ? Math.round((points / total) * 200) / 10 : 0,
  };
}

function nextQuestion(userId: string, examId: string): QuestionRow | null {
  return (
    (db
      .prepare(
        `SELECT q.* FROM hermes_exam_questions q
          LEFT JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id AND a.user_id = ?
          WHERE q.exam_id = ? AND a.id IS NULL
          ORDER BY q.position LIMIT 1`,
      )
      .get(userId, examId) as QuestionRow | undefined) ?? null
  );
}

function examView(userId: string, doc: DocRow, exam: any) {
  const progress = summary(userId, exam.id);
  const next = nextQuestion(userId, exam.id);
  return {
    exam: {
      id: exam.id,
      documentId: doc.id,
      documentName: doc.name,
      title: exam.title,
      status: exam.status as 'active' | 'completed',
      questionCount: exam.question_count,
      score: exam.score === null ? null : Number(exam.score),
      createdAt: exam.created_at,
      completedAt: exam.completed_at,
    },
    progress,
    next: next ? publicQuestion(next) : null,
  };
}

export type FinalExamView = ReturnType<typeof examView>;

export function finalExamState(userId: string, documentId: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const exam = latestExam(userId, documentId);
  return { view: exam ? examView(userId, doc, exam) : null };
}

export async function createFinalExam(userId: string, documentId: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return { status: 'not_found' as const };
  const sections = sectionsOf(userId, documentId);
  if (sections.length === 0) return { status: 'empty' as const };

  // Primero termina la clase: no se examina de lo que todavía no se explicó.
  const remaining = sections
    .filter((section) => section.status === 'pending' || section.status === 'evaluating')
    .map((section) => ({ id: section.id, position: section.position, title: section.title }));
  if (remaining.length > 0) {
    return { status: 'locked' as const, remaining };
  }

  const running = activeExam(userId, documentId);
  if (running) return { status: 'ok' as const, view: examView(userId, doc, running) };

  const count = Math.max(6, Math.min(15, sections.length * 2));
  const avoid = sections.flatMap((section) => listOf(section.check_questions_json));
  const bankSections = documentBankSections(userId, documentId);
  const hash = bankHash(bankSections);
  const fromBank = bankQuestionsForExam(userId, documentId, hash, count, avoid);
  const missing = Math.max(0, count - fromBank.length);

  let generatedQuestions: HermesQuestion[] = [];
  let generatedBy: 'ai' | 'fallback' | 'bank' = 'ai';
  let note: string | null = null;
  if (missing > 0) {
    const chunks = sampleAcross(
      sections.map((section) => chunkOf(section, doc.name)),
      Math.max(missing + 2, 8),
    );
    const generated = await generateQuestions({
      chunks,
      documentId: doc.id,
      documentName: doc.name,
      count: missing,
      difficulty: 'intermedio',
      mode: 'examen',
      types: ['open', 'definition', 'reasoning', 'multiple', 'truefalse'],
      avoid: [...avoid, ...fromBank.map((question) => question.prompt)],
    });
    generatedQuestions = generated.questions;
    generatedBy = generated.generatedBy;
    note = generated.note;
    // Lo que respondió la IA se guarda para los próximos exámenes. El respaldo
    // determinista no entra al banco: es solo una salida de emergencia.
    if (generated.generatedBy === 'ai') {
      for (const question of generatedQuestions) {
        const owner =
          bankSections.find((section) => section.title === question.section) ??
          bankSections.find((section) => section.chunkIndex === question.chunkIndex) ??
          bankSections[0];
        if (owner) saveBankQuestions(userId, documentId, hash, owner, [question]);
      }
    }
  }

  // Con IA configurada, el examen final no se rellena con el generador local:
  // o lo escribió el modelo (o el banco) o se informa que no está disponible.
  if (config.ai.configured && generatedBy !== 'ai') {
    generatedQuestions = [];
    if (fromBank.length === 0) return { status: 'ai_unavailable' as const, note };
  }

  const combined = [...fromBank, ...generatedQuestions];
  const questions = withoutRepeats(combined, avoid).slice(0, count);
  const usable = questions.length > 0 ? questions : combined.slice(0, count);
  if (usable.length === 0) return { status: 'empty' as const };

  const examId = uuid();
  const title = `Examen final · ${doc.name}`;
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO hermes_exams (id, user_id, document_id, title, format, study_mode, difficulty,
        question_count, generated_by, note) VALUES (?, ?, ?, ?, 'written', ?, 'intermedio', ?, ?, ?)`,
    ).run(
      examId,
      userId,
      doc.id,
      title,
      FINAL_MODE,
      usable.length,
      fromBank.length > 0 && missing === 0 ? 'bank' : generatedBy,
      note,
    );
    const insert = db.prepare(
      `INSERT INTO hermes_exam_questions (id, exam_id, position, kind, prompt, options_json,
        correct_json, expected_text, explanation, source_text, page, section, chunk_index, citations_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    usable.forEach((question, index) => {
      insert.run(
        uuid(),
        examId,
        index + 1,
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
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const exam = latestExam(userId, documentId);
  return { status: 'ok' as const, view: examView(userId, doc, exam) };
}

function rowToQuestion(row: QuestionRow): HermesQuestion {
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
    citations: parseJson<HermesCitation[]>(row.citations_json, []),
  };
}

export async function answerFinalExam(
  userId: string,
  documentId: string,
  input: { questionId: string; answerText: string; answerIndex?: number | null },
) {
  const doc = docOf(userId, documentId);
  if (!doc) return { status: 'not_found' as const };
  const exam = activeExam(userId, documentId);
  if (!exam) return { status: 'not_running' as const };

  const row = db
    .prepare('SELECT * FROM hermes_exam_questions WHERE id = ? AND exam_id = ?')
    .get(input.questionId, exam.id) as QuestionRow | undefined;
  if (!row) return { status: 'not_found' as const };
  const existing = db
    .prepare('SELECT 1 FROM hermes_answers WHERE exam_id = ? AND question_id = ? AND user_id = ?')
    .get(exam.id, row.id, userId);
  if (existing) return { status: 'already_answered' as const, view: examView(userId, doc, exam) };

  if (input.answerText.trim().length === 0 && (input.answerIndex === null || input.answerIndex === undefined)) {
    return { status: 'empty_answer' as const };
  }

  const graded = await gradeOpenAnswer({
    question: rowToQuestion(row),
    answerText: input.answerText,
    answerIndex: input.answerIndex ?? null,
  });

  db.prepare(
    `INSERT INTO hermes_answers (id, exam_id, question_id, user_id, answer_text, answer_index,
      verdict, score, feedback, missing_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uuid(),
    exam.id,
    row.id,
    userId,
    input.answerText.trim(),
    input.answerIndex ?? null,
    graded.verdict,
    graded.score,
    graded.feedback,
    JSON.stringify(graded.missing),
  );

  const progress = summary(userId, exam.id);
  if (progress.pending === 0) {
    db.prepare(
      "UPDATE hermes_exams SET status = 'completed', score = ?, completed_at = datetime('now') WHERE id = ?",
    ).run(progress.percentage, exam.id);
  }
  const refreshed = latestExam(userId, documentId);
  return {
    status: 'ok' as const,
    // Sin veredicto ni explicación: en el examen final no se corrige en voz alta.
    view: examView(userId, doc, refreshed),
    finished: progress.pending === 0,
  };
}

export function finishFinalExam(userId: string, documentId: string) {
  const doc = docOf(userId, documentId);
  if (!doc) return { status: 'not_found' as const };
  const exam = latestExam(userId, documentId);
  if (!exam) return { status: 'not_running' as const };
  const progress = summary(userId, exam.id);
  if (progress.pending > 0) {
    return { status: 'unfinished' as const, pending: progress.pending };
  }
  if (exam.status !== 'completed') {
    db.prepare(
      "UPDATE hermes_exams SET status = 'completed', score = ?, completed_at = datetime('now') WHERE id = ?",
    ).run(progress.percentage, exam.id);
  }
  return { status: 'ok' as const, result: resultFor(userId, documentId, doc, latestExam(userId, documentId)) };
}

function resultFor(userId: string, documentId: string, doc: DocRow, exam: any) {
  const rows = db
    .prepare(
      `SELECT q.*, a.answer_text AS answer_text, a.answer_index AS answer_index,
              a.verdict AS verdict, a.score AS answer_score, a.feedback AS feedback,
              a.missing_json AS missing_json
         FROM hermes_exam_questions q
         LEFT JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id AND a.user_id = ?
         WHERE q.exam_id = ? ORDER BY q.position`,
    )
    .all(userId, exam.id) as QuestionRow[];

  const progress = summary(userId, exam.id);
  const sections = sectionsOf(userId, documentId);
  const byTitle = new Map<string, SectionRow>();
  for (const section of sections) {
    if (!byTitle.has(section.title)) byTitle.set(section.title, section);
  }

  const topics = new Map<string, { title: string; total: number; points: number; sectionId: string | null }>();
  const errors: string[] = [];
  for (const row of rows) {
    const title = row.section?.trim() || 'Sin sección';
    const item = topics.get(title) ?? {
      title,
      total: 0,
      points: 0,
      sectionId: byTitle.get(title)?.id ?? null,
    };
    item.total += 1;
    item.points += Number(row.answer_score ?? 0);
    topics.set(title, item);
    if (row.verdict && row.verdict !== 'correct') {
      for (const missing of listOf(row.missing_json)) {
        const clean = missing.replace(/\s+/g, ' ').trim();
        if (clean.length > 3 && !errors.some((item) => item.toLowerCase() === clean.toLowerCase())) {
          errors.push(clean.slice(0, 180));
        }
      }
    }
  }

  const weak = [...topics.values()]
    .map((item) => ({
      title: item.title,
      sectionId: item.sectionId,
      score: item.total ? Math.round((item.points / item.total) * 100) : 0,
      total: item.total,
    }))
    .filter((item) => item.score < 70)
    .sort((a, b) => a.score - b.score);

  const recommendations: string[] = [];
  for (const item of weak.slice(0, 4)) {
    recommendations.push(
      `Repasa «${item.title}»: explícalo primero con palabras sencillas, luego con el término jurídico y vuelve a responder las preguntas de clase.`,
    );
  }
  if (progress.incorrect > 0) {
    recommendations.push(
      'Antes de repetir el examen, vuelve a los subtemas en rojo y escribe una respuesta propia sin mirar el texto.',
    );
  }
  if (progress.partial > 0) {
    recommendations.push(
      'En las respuestas parciales faltó completar la idea: practica cerrando cada explicación con su consecuencia o su finalidad.',
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Buen dominio del documento. Para consolidarlo, explica cada subtema en voz alta sin mirar el texto y compara después con la explicación de la clase.',
    );
  }

  const mastered = sections
    .filter((section) => section.status === 'understood')
    .map((section) => ({ id: section.id, title: section.title }));

  const weakSections = sections
    .filter((section) => section.status !== 'understood')
    .map((section) => ({ id: section.id, title: section.title, status: section.status }));

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      documentId: doc.id,
      documentName: doc.name,
      status: exam.status,
      completedAt: exam.completed_at,
    },
    progress,
    questions: rows.map((row) => ({
      ...publicQuestion(row),
      answerText: row.answer_text ?? null,
      answerIndex: row.answer_index ?? null,
      verdict: row.verdict ?? null,
      score: row.answer_score === null || row.answer_score === undefined ? null : Number(row.answer_score),
      feedback: row.feedback ?? null,
      missing: listOf(row.missing_json),
      expected: row.expected_text,
      sourceText: row.source_text,
    })),
    weak,
    mastered,
    weakSections,
    errors: errors.slice(0, 8),
    recommendations,
  };
}

export function finalExamResult(userId: string, documentId: string) {
  const doc = docOf(userId, documentId);
  if (!doc) return { status: 'not_found' as const };
  const exam = latestExam(userId, documentId);
  if (!exam) return { status: 'not_running' as const };
  return { status: 'ok' as const, result: resultFor(userId, documentId, doc, exam) };
}
