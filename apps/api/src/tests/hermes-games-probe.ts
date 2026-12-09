/**
 * Sonda de la actualización avanzada: codificación de nombres, análisis
 * reutilizable y juegos comprobados contra el documento.
 */
import assert from 'node:assert/strict';
import { db, uuid } from '../db/index.js';
import { repairMojibake, safeFileName } from '../lib/filenames.js';
import { getAnalysis } from '../modules/hermes/analysis.js';
import { coverageStatus, takeNextCoverageQuestion } from '../modules/hermes/coverage.js';
import { checkGame, gameHistory, startGame } from '../modules/hermes/games.js';

// 1. Codificación de nombres.
assert.equal(repairMojibake('SESIÃ“N'), 'SESIÓN');
assert.equal(repairMojibake('CapÃ\xadtulo'), 'Capítulo');
assert.equal(repairMojibake('constituciÃ³n'), 'constitución');
assert.equal(repairMojibake('Documento normal'), 'Documento normal');
assert.equal(safeFileName('..\\SESIÃ“N.pdf'), '..-SESIÓN.pdf');

// 2. Documento de prueba con títulos y definiciones reales.
const userId = uuid();
db.prepare('INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)')
  .run(userId, `${userId.slice(0, 8)}@prueba.local`, 'hash-de-prueba', 'Estudiante Juegos');

const documentId = uuid();
const sections = [
  {
    section: 'La Constitución',
    text: 'La Constitución es la norma fundamental del ordenamiento jurídico peruano y organiza los poderes del Estado. ' +
      'La Constitución prevalece sobre las demás normas y garantiza los derechos fundamentales de las personas.',
  },
  {
    section: 'La ley',
    text: 'La ley es una norma jurídica general, obligatoria y abstracta aprobada por el Congreso de la República. ' +
      'La ley desarrolla los mandatos de la Constitución y regula la convivencia social.',
  },
  {
    section: 'El reglamento',
    text: 'El reglamento es una norma de menor jerarquía que la ley y la desarrolla sin contradecirla. ' +
      'El reglamento precisa los procedimientos necesarios para aplicar una ley.',
  },
  {
    section: 'La costumbre',
    text: 'La costumbre es una práctica repetida y aceptada como obligatoria por una comunidad. ' +
      'La costumbre solo tiene valor jurídico cuando la ley lo reconoce expresamente.',
  },
  {
    section: 'La jurisprudencia',
    text: 'La jurisprudencia es el conjunto de decisiones reiteradas de los tribunales sobre un mismo tema. ' +
      'La jurisprudencia orienta la interpretación de las normas en casos similares.',
  },
  {
    section: 'La doctrina',
    text: 'La doctrina es el conjunto de estudios y opiniones de juristas sobre el Derecho. ' +
      'La doctrina no es obligatoria, pero ayuda a interpretar las normas jurídicas.',
  },
];
const extracted = sections.map((item) => `${item.section}\n${item.text}`).join('\n\n');

const documentName = repairMojibake('SESIÃ“N de Derecho.pdf');
db.prepare(
  `INSERT INTO ai_documents (id, user_id, name, mime, size, path, extracted, pages)
   VALUES (?, ?, ?, 'application/pdf', ?, ?, ?, 6)`,
).run(documentId, userId, documentName, extracted.length, '/tmp/prueba.pdf', extracted);

sections.forEach((item, index) => {
  db.prepare(
    `INSERT INTO document_chunks
       (id, document_id, user_id, chunk_index, page, char_offset, section, label, text, chars)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uuid(),
    documentId,
    userId,
    index,
    index + 1,
    index * 200,
    item.section,
    `${item.section} · página ${index + 1}`,
    item.text,
    item.text.length,
  );
});

// 3. Análisis reutilizable: extractivo sin IA, cacheado y estable.
const first = await getAnalysis(userId, documentId);
assert.equal(first.documentName, 'SESIÓN de Derecho.pdf', 'el nombre se repara al analizar');
assert.ok(first.concepts.length >= 4, 'se extraen conceptos del texto real');
assert.ok(first.outline.children.length >= 2, 'el esquema tiene ramas reales');
assert.equal(first.generatedBy, 'fallback');

const second = await getAnalysis(userId, documentId);
assert.equal(second.updatedAt, first.updatedAt, 'el análisis se reutiliza desde la caché');
assert.equal(second.outline.id, first.outline.id);

// 3b. Cobertura del chat: recorre todas las ideas sin repetir y sin IA.
const coverage = coverageStatus(userId, documentId);
assert.ok(coverage.total >= 4, 'el documento tiene ideas por cubrir');
assert.equal(coverage.asked, 0);
const seenTerms = new Set<string>();
for (let index = 0; index < coverage.total; index += 1) {
  const next = takeNextCoverageQuestion(userId, documentId);
  assert.ok(next, 'queda una pregunta de cobertura');
  assert.ok(next!.question.includes(next!.term), 'la pregunta nombra la idea');
  assert.ok(next!.question.length > 60, 'la pregunta de cobertura está elaborada');
  assert.ok(!seenTerms.has(next!.term), 'no repite la misma idea');
  seenTerms.add(next!.term);
}
assert.equal(takeNextCoverageQuestion(userId, documentId), null, 'al cubrir todo deja de preguntar');
const covered = coverageStatus(userId, documentId);
assert.equal(covered.remaining, 0);
assert.equal(covered.asked, covered.total);


// 4. Juegos: se generan, se guardan y se comprueban sin revelar soluciones.
const sudoku = await startGame(userId, documentId, 'sudoku');
assert.equal(sudoku.type, 'sudoku');
assert.equal(sudoku.payload.kind, 'sudoku');
assert.equal((sudoku as any).payload.symbols.length, 4);
assert.ok(!('solution' in (sudoku as any)), 'la partida pública no incluye la solución');

const wrongGrid = Array.from({ length: 4 }, () => Array<number | null>(4).fill(null));
const sudokuCheck = checkGame(userId, sudoku.id, { grid: wrongGrid });
assert.notEqual(sudokuCheck.verdict, 'correct');
assert.equal(sudokuCheck.progress.answered, 1);
assert.equal(sudokuCheck.progress.completed, false, 'un sudoku incompleto no se marca como terminado');

const whoami = await startGame(userId, documentId, 'whoami');
assert.equal(whoami.payload.kind, 'whoami');
const whoQuestion = (whoami as any).payload.questions[0];
const whoCheck = checkGame(userId, whoami.id, { itemId: whoQuestion.id, index: 0 });
assert.ok(['correct', 'incorrect'].includes(whoCheck.verdict));
assert.ok(whoCheck.feedback.length > 10);

const crossword = await startGame(userId, documentId, 'crossword');
assert.equal(crossword.payload.kind, 'crossword');
assert.ok((crossword as any).payload.entries.length >= 4);
const crosswordCheck = checkGame(userId, crossword.id, {
  letters: Array.from({ length: (crossword as any).payload.rows }, () =>
    Array<string>((crossword as any).payload.cols).fill(''),
  ),
});
assert.notEqual(crosswordCheck.verdict, 'correct');
assert.ok(crosswordCheck.progress.answered >= 4);
assert.equal(crosswordCheck.progress.completed, false, 'un crucigrama sin resolver no se marca como terminado');

const wordsearch = await startGame(userId, documentId, 'wordsearch');
assert.equal(wordsearch.payload.kind, 'wordsearch');
assert.ok((wordsearch as any).payload.grid.length >= 12);
const words = (wordsearch as any).payload.words as Array<{
  id: string;
  display: string;
  question: string;
  options: string[];
}>;
assert.ok(words.length >= 4);

// Cada palabra encontrada plantea una pregunta elaborada y anclada al
// documento, no el texto genérico «explica con tus palabras».
for (const word of words) {
  assert.ok(word.question.length > 60, `pregunta elaborada para «${word.display}»`);
  assert.ok(
    word.question.replace(/\s+/g, ' ').toLowerCase().includes(word.display.toLowerCase()),
    `la pregunta menciona «${word.display}»`,
  );
  if (word.options.length > 0) {
    assert.equal(word.options.length, 4, 'cuatro opciones por pregunta');
    const hits = word.options.filter((option) => option.toLowerCase().includes(word.display.toLowerCase()));
    assert.equal(hits.length, 1, 'solo la opción correcta nombra el término');
    const correctIndex = word.options.indexOf(hits[0]);
    const answer = checkGame(userId, wordsearch.id, { itemId: word.id, index: correctIndex });
    assert.equal(answer.verdict, 'correct', 'la opción correcta se califica bien');
  }
}

// La sopa fácil también debe traer preguntas con opciones, no letras sueltas.
const easySearch = await startGame(userId, documentId, 'wordsearch', 'facil');
assert.equal(easySearch.payload.kind, 'wordsearch');
const easyWords = (easySearch as any).payload.words as Array<{ question: string; options: string[] }>;
assert.ok(easyWords.length >= 4, 'la sopa fácil tiene al menos cuatro palabras');
for (const word of easyWords) {
  assert.ok(word.question.length > 60, 'pregunta elaborada en la sopa fácil');
  assert.ok([0, 4].includes(word.options.length), 'opciones completas o pregunta abierta de respaldo');
}

// 5. Aislamiento: otra cuenta no puede abrir la partida.
const otherId = uuid();
db.prepare('INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)')
  .run(otherId, `${otherId.slice(0, 8)}@prueba.local`, 'hash-de-prueba', 'Otra cuenta');
assert.throws(() => checkGame(otherId, sudoku.id, { grid: wrongGrid }), /no te pertenece|no existe/i);
assert.equal(gameHistory(otherId).length, 0, 'el historial no mezcla cuentas');
assert.ok(gameHistory(userId).length >= 4, 'el historial guarda las partidas propias');

console.log(JSON.stringify({
  ok: true,
  concepts: first.concepts.length,
  outlineChildren: first.outline.children.length,
  games: gameHistory(userId).length,
  cacheReused: second.updatedAt === first.updatedAt,
}));
