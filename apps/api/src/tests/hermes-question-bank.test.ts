/**
 * El banco de preguntas es lo que evita que la IA vuelva a redactar lo mismo en
 * cada intento y que el estudiante vea preguntas repetidas. Estas pruebas
 * comprueban que guarda, reutiliza, descarta duplicados y reparte el uso.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.AI_PROVIDER = 'none';
process.env.AI_MODEL = '';
process.env.AI_FALLBACK_PROVIDER = 'none';
process.env.AI_FALLBACK_MODEL = '';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-question-bank-'));
process.env.DATABASE_PATH = path.join(process.env.DATA_DIR, 'prueba.db');
process.env.BACKUP_DIR = path.join(process.env.DATA_DIR, 'backups');

const { db } = await import('../db/index.js');
const {
  bankHash,
  bankPromptsForSection,
  bankQuestionsForExam,
  saveBankQuestions,
} = await import('../modules/hermes/bank.js');
const { analyticalQuestions } = await import('../modules/hermes/questions.js');

type BankSection = {
  position: number;
  title: string;
  page: number | null;
  sourceText: string;
  chunkIndex: number;
};

const userId = 'user-banco';
const documentId = 'doc-banco';

db.prepare('INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)').run(
  userId,
  'banco@example.com',
  'x',
  'Estudiante',
);
db.prepare(
  `INSERT INTO ai_documents (id, user_id, name, mime, size, path, extracted)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
).run(documentId, userId, 'Sesión 14', 'application/pdf', 100, '/tmp/sesion-14.pdf', 'texto');

const sections: BankSection[] = [
  {
    position: 0,
    title: 'Violación sexual mediante engaño',
    page: 3,
    chunkIndex: 0,
    sourceText:
      'El que mediante engaño practica actos sexuales con una persona mayor de catorce años. ' +
      'La pena será de cuatro a ocho años de privación de la libertad.',
  },
  {
    position: 1,
    title: 'Bien jurídico protegido',
    page: 3,
    chunkIndex: 1,
    sourceText:
      'El bien jurídico protegido es la libertad sexual. ' +
      'La libertad sexual es el derecho de toda persona a decidir sobre su propio cuerpo.',
  },
];

const hash = bankHash(sections);

function question(prompt: string, section = 0) {
  return {
    kind: 'reasoning' as const,
    prompt,
    options: [],
    correctIndex: null,
    expected: 'Respuesta basada en el texto.',
    explanation: 'Explicación basada en el texto.',
    sourceText: sections[section].sourceText,
    page: sections[section].page,
    section: sections[section].title,
    chunkIndex: sections[section].chunkIndex,
    citations: [],
  };
}

test('guarda las preguntas por subtema y las devuelve al examen', () => {
  const saved = saveBankQuestions(userId, documentId, hash, sections[0], [
    question('¿Por qué el engaño excluye el consentimiento en este delito?'),
    question('¿Qué consecuencia tiene que la víctima sea mayor de catorce años?'),
  ]);
  assert.equal(saved, 2);

  saveBankQuestions(userId, documentId, hash, sections[1], [
    question('¿Qué bien jurídico protege el delito de violación sexual?', 1),
    question('¿Qué diferencia hay entre libertad sexual e indemnidad sexual?', 1),
  ]);

  const prompts = bankPromptsForSection(userId, documentId, hash, 1);
  assert.equal(prompts.length, 2);
  assert.ok(prompts.every((prompt) => /sexual/i.test(prompt)));

  const exam = bankQuestionsForExam(userId, documentId, hash, 10);
  assert.equal(exam.length, 4);
  assert.ok(exam.every((item) => item.prompt.endsWith('?')));
});

test('no guarda dos veces la misma idea ni preguntas repetidas', () => {
  saveBankQuestions(userId, documentId, hash, sections[0], [
    question('¿Por qué el engaño excluye el consentimiento en este delito?'),
    question('¿Cómo se vulnera el bien jurídico protegido también en el artículo 175°. Violación Sexual mediante Engaño?'),
  ]);
  const rows = db
    .prepare(
      'SELECT prompt FROM hermes_question_bank WHERE user_id = ? AND document_id = ? AND content_hash = ?',
    )
    .all(userId, documentId, hash) as Array<{ prompt: string }>;
  assert.equal(rows.length, 4, 'el duplicado exacto no se inserta');
  assert.ok(rows.every((row) => !/art[ií]culo\s*175/i.test(row.prompt)), 'no se guarda un título incrustado');
});

test('el examen prefiere las preguntas menos usadas y respeta el subtema pedido', () => {
  const first = bankQuestionsForExam(userId, documentId, hash, 2);
  assert.equal(first.length, 2);

  const second = bankQuestionsForExam(userId, documentId, hash, 2);
  assert.equal(second.length, 2);
  assert.ok(
    second.every((item) => !first.some((used) => used.prompt === item.prompt)),
    'dos intentos seguidos no repiten las mismas preguntas',
  );

  const onlyBiology = bankQuestionsForExam(userId, documentId, hash, 5, [], ['Bien jurídico protegido']);
  assert.ok(onlyBiology.length > 0);
  assert.ok(onlyBiology.every((item) => item.section === 'Bien jurídico protegido'));
});

test('las preguntas de respaldo del tutor también pasan el filtro del banco', () => {
  const text = sections[1].sourceText;
  const fallback = analyticalQuestions(sections[1].title, text, 8);
  assert.ok(fallback.length > 0);
  for (const prompt of fallback) {
    assert.doesNotMatch(prompt, /art[ií]culo\s*175/i);
  }
});
