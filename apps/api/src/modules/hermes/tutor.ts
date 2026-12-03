/**
 * Tutoría guiada de Hermes.
 *
 * El documento no se resume: se divide en secciones reales a partir de
 * `document_chunks` (texto, página y sección originales) y cada sección guarda
 * su estado. Hermes explica una sección, espera la respuesta, la evalúa contra
 * el texto y solo entonces permite avanzar. Todo queda en SQLite, así que se
 * puede cerrar la página y continuar después en el mismo punto.
 */
import { db, uuid } from '../../db/index.js';
import { bestQuote, quote, type HermesCitation } from './grounding.js';
import { explainSection, gradeOpenAnswer } from './questions.js';

const MAX_SECTION_CHARS = 2400;

export type TutorSectionStatus = 'pending' | 'evaluating' | 'understood' | 'needs_review' | 'skipped';

type DocRow = { id: string; name: string; pages: number | null };

type SectionRow = {
  id: string;
  position: number;
  title: string;
  page: number | null;
  status: TutorSectionStatus;
  attempts: number;
  last_explanation: string | null;
  last_question: string | null;
  last_verdict: string | null;
  chars: number;
  start_chunk: number;
  end_chunk: number;
};

type ChunkRow = { chunk_index: number; page: number | null; section: string | null; text: string };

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
  if (existing.c > 0) return doc;

  const chunks = db
    .prepare(
      'SELECT chunk_index, page, section, text FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index',
    )
    .all(documentId, userId) as ChunkRow[];

  const pieces: Array<{ index: number; page: number | null; section: string; text: string }> = [];
  for (const chunk of chunks) {
    const text = (chunk.text ?? '').trim();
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

  return doc;
}

function sectionsOf(userId: string, documentId: string): SectionRow[] {
  return db
    .prepare(
      `SELECT id, position, title, page, status, attempts, last_explanation, last_question,
              last_verdict, chars, start_chunk, end_chunk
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

export type TutorState = ReturnType<typeof tutorState>;

export function tutorState(userId: string, documentId: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const progress = progressOf(sections);
  const current = currentOf(sections);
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

  return {
    document: { id: doc.id, name: doc.name, pages: doc.pages },
    sections: sections.map((s) => ({
      id: s.id,
      position: s.position,
      title: s.title,
      page: s.page,
      status: s.status,
      attempts: s.attempts,
      chars: s.chars,
      question: s.last_question,
    })),
    current: current
      ? {
          id: current.id,
          position: current.position,
          title: current.title,
          page: current.page,
          status: current.status,
          attempts: current.attempts,
          explanation: current.last_explanation,
          question: current.last_question,
          verdict: current.last_verdict,
        }
      : null,
    progress,
    messages,
    finished: progress.total > 0 && progress.understood === progress.total,
    weak: sections
      .filter((s) => s.status === 'needs_review' || s.status === 'skipped' || s.status === 'pending')
      .map((s) => ({ id: s.id, position: s.position, title: s.title, page: s.page, status: s.status })),
  };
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

export async function explainFor(
  userId: string,
  documentId: string,
  options: { sectionId?: string; simpler?: boolean; example?: boolean } = {},
) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section =
    (options.sectionId ? sections.find((s) => s.id === options.sectionId) : null) ?? currentOf(sections);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  const source = db
    .prepare('SELECT source_text FROM hermes_tutor_sections WHERE id = ? AND user_id = ?')
    .get(section.id, userId) as { source_text: string };

  const result = await explainSection({
    title: section.title,
    text: source.source_text,
    documentName: doc.name,
    page: section.page,
    simpler: options.simpler,
    example: options.example,
  });

  db.prepare(
    `UPDATE hermes_tutor_sections
        SET status = 'evaluating', attempts = attempts + 1,
            last_explanation = ?, last_question = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(result.explanation, result.question, section.id, userId);

  addMessage(
    userId,
    documentId,
    section.id,
    'assistant',
    `${result.explanation}\n\n${result.question}`,
    'explanation',
  );

  return {
    done: false as const,
    section: { id: section.id, title: section.title, page: section.page, position: section.position },
    explanation: result.explanation,
    question: result.question,
    fallback: result.fallback,
    state: tutorState(userId, documentId),
  };
}

export async function answerFor(userId: string, documentId: string, answerText: string) {
  const doc = ensureSections(userId, documentId);
  if (!doc) return null;
  const sections = sectionsOf(userId, documentId);
  const section = currentOf(sections);
  if (!section) return { done: true as const, state: tutorState(userId, documentId) };

  const row = db
    .prepare('SELECT source_text FROM hermes_tutor_sections WHERE id = ? AND user_id = ?')
    .get(section.id, userId) as { source_text: string };
  const expected = bestQuote(row.source_text, section.title) || quote(row.source_text, 260);
  const citation = citationFor(doc, section);

  // La corrección con IA no debe dejar la clase colgada: si tarda, se usa la
  // evaluación léxica contra el texto, que ya está calculada.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22_000);
  let grade: Awaited<ReturnType<typeof gradeOpenAnswer>>;
  try {
    grade = await gradeOpenAnswer({
      question: {
        kind: 'open',
        prompt: section.last_question || `¿Qué significa «${section.title}»?`,
        expected,
        sourceText: row.source_text,
        page: section.page,
        section: section.title,
        citations: [citation],
        options: [],
        correctIndex: null,
      },
      answerText,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  const status: TutorSectionStatus = grade.verdict === 'correct' ? 'understood' : 'needs_review';
  db.prepare(
    `UPDATE hermes_tutor_sections
        SET status = ?, last_verdict = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`,
  ).run(status, grade.verdict, section.id, userId);

  addMessage(userId, documentId, section.id, 'user', answerText, 'answer');

  const closing =
    grade.verdict === 'correct'
      ? '¡Muy bien! Has comprendido la idea principal. Podemos pasar a la siguiente parte.'
      : grade.verdict === 'partial'
        ? 'Vas por buen camino, pero falta precisión. Puedes reintentar o pedirme que te lo explique más sencillo.'
        : 'No te preocupes: repasemos esta parte. Puedes pedirme otra explicación, otro ejemplo o saltar la pregunta.';
  addMessage(userId, documentId, section.id, 'assistant', `${grade.feedback}\n\n${closing}`, 'feedback');

  const updated = sectionsOf(userId, documentId);
  return {
    done: false as const,
    verdict: grade.verdict,
    score: grade.score,
    feedback: grade.feedback,
    missing: grade.missing,
    citation,
    section: { id: section.id, title: section.title, position: section.position, status },
    next: grade.verdict === 'correct' ? nextAfter(updated, section) : section,
    state: tutorState(userId, documentId),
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
    state: tutorState(userId, documentId),
  };
}
