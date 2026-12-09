/**
 * «Jugando con Hermes»: actividades educativas generadas con el contenido real
 * del archivo. El análisis del documento se reutiliza; las soluciones se
 * guardan en el servidor y se comprueban una por una para no revelarlas antes
 * del intento.
 */
import crypto from 'node:crypto';
import { db, uuid } from '../../db/index.js';
import { badRequest, notFound } from '../../lib/http.js';
import { fold, gradeWithDocument } from './grounding.js';
import { getAnalysis, loadDocument } from './analysis.js';
import { generateQuestions } from './questions.js';
export const GAME_TYPES = ['wordsearch', 'sudoku', 'quiz', 'crossword', 'whoami', 'mystery'];
export const GAME_DIFFICULTIES = ['facil', 'intermedio', 'dificil'];
const normalizeLetters = (value) => value
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-ZÑ]/g, '');
const shortTerm = (value, max = 18) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
/** Recorta una definición en un límite de frase para que la opción se lea bien. */
const optionText = (value, max = 170) => {
    const clean = value.replace(/\s+/g, ' ').trim();
    if (clean.length <= max)
        return clean;
    const cut = clean.slice(0, max);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(': '));
    return stop >= 60 ? cut.slice(0, stop + 1) : `${cut.trimEnd()}…`;
};
/**
 * Opción de la pregunta: una idea real del documento que además nombra el
 * término encontrado. Si el término aparece al final de una frase larga, se
 * muestra el tramo que lo contiene para que la respuesta correcta sea visible.
 */
function optionFor(term, definition) {
    const key = fold(term);
    if (!key)
        return null;
    for (const clause of definition.split(/(?<=[.;:])\s+/)) {
        const folded = fold(clause);
        if (!folded.includes(key))
            continue;
        if (folded.length <= 170)
            return clause.replace(/\s+/g, ' ').trim();
        const at = folded.indexOf(key);
        const start = Math.max(0, at - 60);
        return `${start > 0 ? '…' : ''}${clause.slice(start, start + 170).replace(/\s+/g, ' ').trim()}…`;
    }
    return null;
}
const redactTerm = (definition, term) => {
    const words = term.split(/\s+/).filter((word) => word.length >= 4);
    let out = definition;
    for (const word of words) {
        out = out.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '____');
    }
    return out;
};
function randomPick(items) {
    return items[crypto.randomInt(items.length)];
}
function shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}
// ── Sopa de letras ─────────────────────────────────────────────
const DIRECTIONS = [
    [0, 1], [1, 0], [1, 1], [1, -1], [0, -1], [-1, 0], [-1, -1], [-1, 1],
];
function buildWordSearch(concepts, difficulty) {
    const maxWords = difficulty === 'facil' ? 6 : difficulty === 'dificil' ? 9 : 8;
    const minLength = difficulty === 'dificil' ? 5 : 4;
    const maxLength = difficulty === 'facil' ? 10 : 14;
    const candidates = concepts
        .map((concept) => ({
        concept,
        answer: normalizeLetters(concept.term),
    }))
        .filter((item) => item.answer.length >= minLength && item.answer.length <= maxLength)
        // La definición debe nombrar el término; la opción se construye después
        // para que la respuesta correcta siempre quede visible.
        .filter((item) => fold(item.concept.definition).includes(fold(item.concept.term)));
    const unique = new Map();
    const seenDefinitions = new Set();
    for (const item of candidates) {
        if (unique.has(item.answer))
            continue;
        // Preguntas distintas: no repetir el mismo concepto con otra palabra.
        const definitionKey = fold(item.concept.definition).slice(0, 60);
        if (definitionKey && seenDefinitions.has(definitionKey))
            continue;
        if (definitionKey)
            seenDefinitions.add(definitionKey);
        unique.set(item.answer, item);
        if (unique.size >= maxWords)
            break;
    }
    if (unique.size < 4) {
        throw badRequest('El documento no tiene suficientes conceptos claros para una sopa de letras. Prueba con otro archivo.');
    }
    const words = [...unique.values()];
    const padding = difficulty === 'facil' ? 4 : difficulty === 'dificil' ? 6 : 5;
    const size = Math.max(difficulty === 'facil' ? 11 : 12, Math.min(18, Math.max(...words.map((word) => word.answer.length)) + padding));
    const grid = Array.from({ length: size }, () => Array(size).fill(''));
    const placed = [];
    // En el nivel básico las palabras solo se esconden en horizontal y vertical.
    const directions = difficulty === 'facil' ? DIRECTIONS.slice(0, 2) : DIRECTIONS;
    for (const item of words) {
        let done = false;
        for (let attempt = 0; attempt < 400 && !done; attempt += 1) {
            const [dr, dc] = randomPick(directions);
            const row = crypto.randomInt(size);
            const col = crypto.randomInt(size);
            const endRow = row + dr * (item.answer.length - 1);
            const endCol = col + dc * (item.answer.length - 1);
            if (endRow < 0 || endRow >= size || endCol < 0 || endCol >= size)
                continue;
            const cells = [];
            let fits = true;
            for (let i = 0; i < item.answer.length; i += 1) {
                const r = row + dr * i;
                const c = col + dc * i;
                const current = grid[r][c];
                if (current && current !== item.answer[i]) {
                    fits = false;
                    break;
                }
                cells.push([r, c]);
            }
            if (!fits)
                continue;
            for (let i = 0; i < item.answer.length; i += 1) {
                const [r, c] = cells[i];
                grid[r][c] = item.answer[i];
            }
            placed.push({
                id: `w${placed.length + 1}`,
                word: item.answer,
                display: item.concept.term.toUpperCase(),
                concept: item.concept,
                cells,
            });
            done = true;
        }
    }
    if (placed.length < 4) {
        throw badRequest('No se pudo construir la sopa de letras con este documento. Inténtalo de nuevo en unos segundos.');
    }
    const alphabet = 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';
    for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
            if (!grid[r][c])
                grid[r][c] = alphabet[crypto.randomInt(alphabet.length)];
        }
    }
    const items = placed.map((entry) => {
        const concept = entry.concept;
        const correctOption = optionFor(concept.term, concept.definition);
        const blocked = new Set([fold(concept.term), ...(correctOption ? [fold(correctOption).slice(0, 50)] : [])]);
        const distractors = [];
        for (const other of shuffle(concepts.filter((item) => fold(item.term) !== fold(concept.term)))) {
            const option = optionText(other.definition);
            const key = fold(option);
            if (!key || key.length < 40 || blocked.has(key))
                continue;
            if (blocked.has(key.slice(0, 50)))
                continue;
            // Un distractor no debe contener el término preguntado: delataría la respuesta.
            if (key.includes(fold(concept.term)))
                continue;
            blocked.add(key);
            blocked.add(key.slice(0, 50));
            distractors.push(option);
            if (distractors.length >= 3)
                break;
        }
        const where = concept.page ? `El documento lo ubica en la página ${concept.page} y lo respalda así` : 'El documento lo respalda así';
        const explanation = `${where}: «${concept.quote}».`;
        const base = {
            expected: concept.definition,
            explanation,
            sourceText: concept.quote,
            page: concept.page,
            section: concept.category,
            citations: [],
            term: concept.term,
            definition: concept.definition,
        };
        if (correctOption && distractors.length === 3) {
            const options = shuffle([correctOption, ...distractors]);
            const correctIndex = options.findIndex((option) => fold(option) === fold(correctOption));
            return {
                ...base,
                kind: 'multiple',
                prompt: `Encontraste «${concept.term}». Para demostrar que lo comprendiste, ` +
                    `según el documento, ¿cuál de estas ideas corresponde a «${concept.term}»?`,
                options,
                correctIndex,
            };
        }
        return {
            ...base,
            kind: 'open',
            prompt: `Encontraste «${concept.term}». Explica con tus palabras qué significa según el documento.`,
            options: [],
            correctIndex: null,
        };
    });
    return {
        payload: {
            kind: 'wordsearch',
            size,
            grid,
            words: placed.map((entry, index) => ({
                id: entry.id,
                display: entry.display,
                guess: entry.word,
                question: items[index].prompt,
                options: items[index].options,
                page: entry.concept.page,
            })),
            note: 'Toca la primera y la última letra de cada palabra. Al encontrarla, responderás una pregunta del documento.',
        },
        solution: {
            positions: placed.map((entry) => ({ id: entry.id, cells: entry.cells })),
            items: Object.fromEntries(items.map((item, index) => [`w${index + 1}`, item])),
        },
        total: items.length,
    };
}
// ── Sudoku de conocimientos ────────────────────────────────────
function buildSudoku(concepts, difficulty) {
    if (concepts.length < 4) {
        throw badRequest('Se necesitan al menos cuatro conceptos para el sudoku de conocimientos.');
    }
    const chosen = concepts.slice(0, 4);
    const symbols = chosen.map((concept, index) => ({
        key: index,
        label: shortTerm(concept.term, 22),
        term: concept.term,
        definition: concept.definition,
        page: concept.page,
    }));
    const rowOrder = shuffle([0, 1, 2, 3]);
    const colOrder = shuffle([0, 1, 2, 3]);
    const labels = shuffle([0, 1, 2, 3]);
    const grid = Array.from({ length: 4 }, (_, r) => Array.from({ length: 4 }, (_, c) => labels[(rowOrder[r] + colOrder[c]) % 4]));
    const givens = grid.map((row) => row.map(() => null));
    const givenCount = difficulty === 'facil' ? 12 : difficulty === 'dificil' ? 7 : 9;
    const cells = shuffle(Array.from({ length: 16 }, (_, index) => [Math.floor(index / 4), index % 4])).slice(0, givenCount);
    for (const [r, c] of cells)
        givens[r][c] = grid[r][c];
    return {
        payload: {
            kind: 'sudoku',
            size: 4,
            givens,
            symbols,
            note: 'Cada fila y cada columna deben contener los cuatro conceptos una sola vez, sin repetir.',
        },
        solution: {
            grid,
            explanation: symbols.map((symbol) => `${symbol.label}: ${symbol.definition}`).join('\n'),
        },
        total: 1,
    };
}
// ── Preguntas y respuestas / casos ────────────────────────────
function publicQuestion(question, id) {
    return {
        id,
        kind: question.kind,
        prompt: question.prompt,
        options: question.options,
        page: question.page,
        section: question.section,
        citations: question.citations,
    };
}
function questionSolution(question) {
    return {
        kind: question.kind === 'match' || question.kind === 'reasoning' ? 'open' : question.kind,
        prompt: question.prompt,
        options: question.options,
        correctIndex: question.correctIndex,
        expected: question.expected,
        explanation: question.explanation,
        sourceText: question.sourceText,
        page: question.page,
        section: question.section,
        citations: question.citations,
    };
}
async function buildQuiz(userId, documentId, difficulty) {
    const doc = loadDocument(userId, documentId);
    const count = difficulty === 'facil' ? 6 : difficulty === 'dificil' ? 10 : 8;
    const generated = await generateQuestions({
        chunks: doc.chunks,
        documentId: doc.id,
        documentName: doc.name,
        count: count + 2,
        difficulty,
        mode: 'repaso',
        types: ['multiple', 'truefalse', 'definition', 'cloze'],
    });
    const questions = generated.questions.slice(0, count);
    if (questions.length === 0) {
        throw badRequest('No se pudieron generar preguntas con este documento. Prueba con un archivo con más texto.');
    }
    const items = {};
    questions.forEach((question, index) => {
        items[`q${index + 1}`] = questionSolution(question);
    });
    return {
        payload: {
            kind: 'quiz',
            generatedBy: generated.generatedBy,
            questions: questions.map((question, index) => publicQuestion(question, `q${index + 1}`)),
        },
        solution: { items },
        total: questions.length,
    };
}
function buildWhoAmI(concepts) {
    if (concepts.length < 4)
        throw badRequest('El documento necesita al menos cuatro conceptos para este juego.');
    const chosen = concepts.slice(0, 6);
    const allTerms = concepts.map((concept) => concept.term);
    const items = {};
    const questions = chosen.map((concept, index) => {
        const distractors = shuffle(allTerms.filter((term) => fold(term) !== fold(concept.term))).slice(0, 3);
        const options = shuffle([concept.term, ...distractors]);
        const correctIndex = options.findIndex((option) => fold(option) === fold(concept.term));
        const clue = redactTerm(concept.definition, concept.term);
        const id = `w${index + 1}`;
        items[id] = {
            kind: 'multiple',
            prompt: `¿Quién soy? ${clue}`,
            options,
            correctIndex,
            expected: concept.term,
            explanation: `Es «${concept.term}». El documento lo respalda así: «${concept.quote}».`,
            sourceText: concept.quote,
            page: concept.page,
            section: concept.category,
            citations: [],
            term: concept.term,
        };
        return {
            id,
            prompt: items[id].prompt,
            options,
            page: concept.page,
            citations: [],
        };
    });
    return {
        payload: { kind: 'whoami', questions },
        solution: { items },
        total: questions.length,
    };
}
function buildMystery(concepts) {
    if (concepts.length < 4)
        throw badRequest('El documento necesita al menos cuatro conceptos para los casos misteriosos.');
    const chosen = concepts.slice(0, 5);
    const allTerms = concepts.map((concept) => concept.term);
    const items = {};
    const cases = chosen.map((concept, index) => {
        const distractors = shuffle(allTerms.filter((term) => fold(term) !== fold(concept.term))).slice(0, 3);
        const options = shuffle([concept.term, ...distractors]);
        const correctIndex = options.findIndex((option) => fold(option) === fold(concept.term));
        const situation = redactTerm(concept.definition, concept.term);
        const id = `m${index + 1}`;
        items[id] = {
            kind: 'multiple',
            prompt: `Caso misterioso. Un supuesto práctico encaja en esta descripción: «${situation}».\n\n` +
                '¿Qué concepto del documento permite resolverlo?',
            options,
            correctIndex,
            expected: concept.term,
            explanation: `Corresponde a «${concept.term}». El documento lo respalda así: «${concept.quote}».`,
            sourceText: concept.quote,
            page: concept.page,
            section: concept.category,
            citations: [],
            term: concept.term,
        };
        return { id, prompt: items[id].prompt, options, page: concept.page, citations: [] };
    });
    return {
        payload: { kind: 'mystery', cases },
        solution: { items },
        total: cases.length,
    };
}
function buildCrossword(concepts, difficulty) {
    const maxWords = difficulty === 'facil' ? 6 : difficulty === 'dificil' ? 10 : 8;
    const candidates = concepts
        .map((concept) => ({ concept, answer: normalizeLetters(concept.term) }))
        .filter((item) => item.answer.length >= 4 && item.answer.length <= 13);
    const unique = new Map();
    for (const item of candidates) {
        if (!unique.has(item.answer))
            unique.set(item.answer, item);
        if (unique.size >= maxWords)
            break;
    }
    const words = [...unique.values()].sort((a, b) => b.answer.length - a.answer.length);
    if (words.length < 4) {
        throw badRequest('El documento no tiene suficientes términos para el crucigrama. Prueba con otro archivo.');
    }
    const cell = new Map();
    const placements = [];
    const keyOf = (r, c) => `${r},${c}`;
    const placeFirst = words[0];
    const startRow = 20;
    const startCol = 20;
    placeFirst.answer.split('').forEach((letter, i) => cell.set(keyOf(startRow, startCol + i), letter));
    placements.push({
        id: 'a1',
        answer: placeFirst.answer,
        clue: placeFirst.concept.definition,
        direction: 'across',
        row: startRow,
        col: startCol,
        concept: placeFirst.concept,
    });
    const fits = (word, row, col, direction) => {
        const dr = direction === 'down' ? 1 : 0;
        const dc = direction === 'across' ? 1 : 0;
        const before = cell.get(keyOf(row - dr, col - dc));
        const after = cell.get(keyOf(row + dr * word.length, col + dc * word.length));
        if (before || after)
            return false;
        let intersections = 0;
        for (let i = 0; i < word.length; i += 1) {
            const r = row + dr * i;
            const c = col + dc * i;
            if (r < 0 || c < 0 || r > 40 || c > 40)
                return false;
            const current = cell.get(keyOf(r, c));
            if (current) {
                if (current !== word[i])
                    return false;
                intersections += 1;
            }
            else {
                // Evita palabras paralelas pegadas que no forman parte del crucigrama.
                if (direction === 'across' && (cell.get(keyOf(r - 1, c)) || cell.get(keyOf(r + 1, c))))
                    return false;
                if (direction === 'down' && (cell.get(keyOf(r, c - 1)) || cell.get(keyOf(r, c + 1))))
                    return false;
            }
        }
        return intersections > 0;
    };
    for (const item of words.slice(1)) {
        let best = null;
        for (const existing of placements) {
            for (let i = 0; i < existing.answer.length && !best; i += 1) {
                const letter = existing.answer[i];
                for (let j = 0; j < item.answer.length && !best; j += 1) {
                    if (item.answer[j] !== letter)
                        continue;
                    const direction = existing.direction === 'across' ? 'down' : 'across';
                    const row = direction === 'down' ? existing.row + i - j : existing.row;
                    const col = direction === 'across' ? existing.col + i - j : existing.col;
                    if (fits(item.answer, row, col, direction))
                        best = { row, col, direction };
                }
            }
            if (best)
                break;
        }
        if (!best)
            continue;
        const dr = best.direction === 'down' ? 1 : 0;
        const dc = best.direction === 'across' ? 1 : 0;
        item.answer.split('').forEach((letter, i) => {
            cell.set(keyOf(best.row + dr * i, best.col + dc * i), letter);
        });
        placements.push({
            id: `a${placements.length + 1}`,
            answer: item.answer,
            clue: item.concept.definition,
            direction: best.direction,
            row: best.row,
            col: best.col,
            concept: item.concept,
        });
    }
    // Si el cruce no prosperó, cada término se presenta en una fila propia.
    if (placements.length < 4) {
        placements.length = 0;
        cell.clear();
        words.slice(0, 8).forEach((item, index) => {
            const row = index * 2;
            item.answer.split('').forEach((letter, i) => cell.set(keyOf(row, i), letter));
            placements.push({
                id: `a${index + 1}`,
                answer: item.answer,
                clue: item.concept.definition,
                direction: 'across',
                row,
                col: 0,
                concept: item.concept,
            });
        });
    }
    const rows = [...cell.keys()].map((key) => Number(key.split(',')[0]));
    const cols = [...cell.keys()].map((key) => Number(key.split(',')[1]));
    const minRow = Math.min(...rows);
    const minCol = Math.min(...cols);
    const maxRow = Math.max(...rows);
    const maxCol = Math.max(...cols);
    const height = maxRow - minRow + 1;
    const width = maxCol - minCol + 1;
    const numbers = new Map();
    let nextNumber = 1;
    const sorted = [...placements].sort((a, b) => (a.row - b.row) || (a.col - b.col));
    for (const entry of sorted) {
        const key = keyOf(entry.row, entry.col);
        if (!numbers.has(key))
            numbers.set(key, nextNumber++);
        entry.row -= minRow;
        entry.col -= minCol;
    }
    const cells = Array.from({ length: height }, () => Array.from({ length: width }, () => null));
    for (let r = 0; r < height; r += 1) {
        for (let c = 0; c < width; c += 1) {
            if (!cell.has(keyOf(r + minRow, c + minCol)))
                continue;
            const number = numbers.get(keyOf(r + minRow, c + minCol)) ?? null;
            cells[r][c] = { number };
        }
    }
    const entries = placements.map((entry) => ({
        id: entry.id,
        number: numbers.get(keyOf(entry.row + minRow, entry.col + minCol)) ?? 1,
        direction: entry.direction,
        clue: redactTerm(entry.clue, entry.concept.term),
        length: entry.answer.length,
        row: entry.row,
        col: entry.col,
    }));
    return {
        payload: {
            kind: 'crossword',
            rows: height,
            cols: width,
            cells,
            entries,
            note: 'Escribe una letra por casilla. Las pistas son definiciones del documento.',
        },
        solution: {
            entries: Object.fromEntries(placements.map((entry) => [entry.id, entry.answer])),
            explanations: Object.fromEntries(placements.map((entry) => [entry.id, `«${entry.concept.term}»: ${entry.concept.quote}`])),
        },
        total: entries.length,
    };
}
// ── Creación y comprobación ────────────────────────────────────
export async function startGame(userId, documentId, type, difficulty = 'intermedio') {
    const doc = loadDocument(userId, documentId);
    const analysis = await getAnalysis(userId, documentId);
    const concepts = analysis.concepts;
    let built;
    switch (type) {
        case 'wordsearch':
            built = buildWordSearch(concepts, difficulty);
            break;
        case 'sudoku':
            built = buildSudoku(concepts, difficulty);
            break;
        case 'quiz':
            built = await buildQuiz(userId, doc.id, difficulty);
            break;
        case 'crossword':
            built = buildCrossword(concepts, difficulty);
            break;
        case 'whoami':
            built = buildWhoAmI(concepts);
            break;
        case 'mystery':
            built = buildMystery(concepts);
            break;
        default:
            throw badRequest('Juego no reconocido.');
    }
    // La dificultad viaja con la partida para que la interfaz pueda mostrarla.
    if (built.payload && typeof built.payload === 'object') {
        built.payload.difficulty = difficulty;
    }
    const id = uuid();
    db.prepare(`INSERT INTO hermes_games (id, user_id, document_id, type, payload_json, solution_json, total)
     VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, userId, documentId, type, JSON.stringify(built.payload), JSON.stringify(built.solution), built.total);
    return publicGame(userId, id);
}
function rowFor(userId, gameId) {
    const row = db
        .prepare('SELECT * FROM hermes_games WHERE id = ? AND user_id = ?')
        .get(gameId, userId);
    if (!row)
        throw notFound('La partida no existe o no te pertenece.');
    return row;
}
function progressOf(row, results) {
    const answered = Object.keys(results).length;
    const score = Object.values(results).reduce((sum, item) => sum + Number(item.score || 0), 0);
    return {
        answered,
        total: row.total,
        score: Math.round(score * 10) / 10,
        percent: row.total ? Math.round((score / row.total) * 100) : 0,
        completed: Boolean(row.completed_at),
    };
}
export function publicGame(userId, gameId) {
    const row = rowFor(userId, gameId);
    const payload = JSON.parse(row.payload_json || '{}');
    const results = JSON.parse(row.results_json || '{}');
    const document = db
        .prepare(`SELECT d.id, d.name, d.course_id AS courseId, c.name AS courseName
         FROM ai_documents d LEFT JOIN ai_courses c ON c.id = d.course_id WHERE d.id = ?`)
        .get(row.document_id);
    return {
        id: row.id,
        type: row.type,
        document: document ?? { id: row.document_id, name: 'Documento', courseId: null, courseName: null },
        payload,
        progress: progressOf(row, results),
        results,
        createdAt: row.created_at,
        completedAt: row.completed_at,
    };
}
export function checkGame(userId, gameId, input) {
    const row = rowFor(userId, gameId);
    const payload = JSON.parse(row.payload_json || '{}');
    const solution = JSON.parse(row.solution_json || '{}');
    const results = JSON.parse(row.results_json || '{}');
    const record = (key, result) => {
        const previous = results[key];
        results[key] = previous && previous.score >= result.score ? previous : result;
    };
    let verdict = 'incorrect';
    let feedback = '';
    let expected;
    let explanation;
    if (row.type === 'sudoku') {
        const given = payload.givens;
        const answer = input.grid ?? [];
        const valueAt = (r, c) => answer[r]?.[c] ?? null;
        let filled = 0;
        let totalCells = 0;
        for (let r = 0; r < 4; r += 1) {
            for (let c = 0; c < 4; c += 1) {
                if (given[r]?.[c] !== null && given[r]?.[c] !== undefined)
                    continue;
                totalCells += 1;
                const value = valueAt(r, c);
                if (value !== null && Number.isInteger(value) && value >= 0 && value < 4)
                    filled += 1;
            }
        }
        // Se acepta cualquier cuadrícula latina válida: no se obliga a repetir la
        // solución interna, porque puede haber más de una respuesta correcta.
        const complete = totalCells > 0 && filled === totalCells;
        let valid = complete;
        if (complete) {
            for (let index = 0; index < 4 && valid; index += 1) {
                const rowValues = new Set();
                const colValues = new Set();
                for (let other = 0; other < 4; other += 1) {
                    rowValues.add(valueAt(index, other));
                    colValues.add(valueAt(other, index));
                }
                if (rowValues.size !== 4 || colValues.size !== 4)
                    valid = false;
            }
        }
        if (valid) {
            for (const rowValues of answer) {
                if (!Array.isArray(rowValues) || rowValues.length !== 4)
                    valid = false;
            }
        }
        verdict = valid ? 'correct' : complete ? 'incorrect' : 'partial';
        const score = valid ? 1 : 0;
        feedback = valid
            ? `Sudoku resuelto. ${solution.explanation ?? ''}`
            : complete
                ? 'La cuadrícula está completa, pero hay conceptos repetidos en una fila o columna. Cada fila y cada columna deben tener los cuatro conceptos una sola vez.'
                : `Casillas completadas: ${filled} de ${totalCells}. Recuerda que cada fila y columna debe tener los cuatro conceptos sin repetir.`;
        explanation = solution.explanation;
        record('grid', { score, verdict, feedback, explanation });
    }
    else if (row.type === 'crossword') {
        const answers = solution.entries;
        const explanations = (solution.explanations ?? {});
        const letters = input.letters ?? [];
        let solved = 0;
        for (const entry of payload.entries) {
            const answer = answers[entry.id] ?? '';
            let correctLetters = 0;
            for (let i = 0; i < answer.length; i += 1) {
                const r = entry.row + (entry.direction === 'down' ? i : 0);
                const c = entry.col + (entry.direction === 'across' ? i : 0);
                const written = normalizeLetters(String(letters[r]?.[c] ?? ''));
                if (written === answer[i])
                    correctLetters += 1;
            }
            const ratio = answer.length ? correctLetters / answer.length : 0;
            if (ratio === 1)
                solved += 1;
            record(entry.id, {
                score: ratio === 1 ? 1 : ratio >= 0.7 ? 0.5 : 0,
                verdict: ratio === 1 ? 'correct' : ratio >= 0.7 ? 'partial' : 'incorrect',
                feedback: ratio === 1
                    ? `Correcto: ${explanations[entry.id] ?? ''}`
                    : `Esa palabra aún no está completa (${correctLetters}/${answer.length} letras).`,
                explanation: explanations[entry.id],
            });
        }
        verdict = solved === payload.entries.length ? 'correct' : solved > 0 ? 'partial' : 'incorrect';
        feedback = solved === payload.entries.length
            ? 'Crucigrama resuelto por completo.'
            : `Palabras completas: ${solved} de ${payload.entries.length}. Revisa las pistas y vuelve a intentarlo.`;
        explanation = 'Cada respuesta es un término que aparece en el documento.';
    }
    else {
        const itemId = input.itemId;
        if (!itemId)
            throw badRequest('Falta indicar qué elemento quieres comprobar.');
        const item = (solution.items ?? {})[itemId];
        if (!item)
            throw badRequest('Ese elemento no pertenece a la partida.');
        if (item.kind === 'multiple' || item.kind === 'truefalse' || item.kind === 'cloze') {
            let chosen = input.index ?? null;
            const text = String(input.text ?? '').trim();
            if (chosen === null && text) {
                chosen = item.options.findIndex((option) => fold(option) === fold(text));
            }
            const correct = chosen !== null && chosen === item.correctIndex;
            const right = item.correctIndex !== null ? item.options[item.correctIndex] : item.expected;
            verdict = correct ? 'correct' : 'incorrect';
            feedback = correct
                ? `Correcto. ${item.explanation}`
                : `No es correcto. La respuesta es «${right}». ${item.explanation}`;
            expected = item.expected;
            explanation = item.explanation;
            record(itemId, { score: correct ? 1 : 0, verdict, feedback, expected, explanation });
        }
        else {
            const graded = gradeWithDocument({
                kind: item.kind,
                options: item.options,
                correctIndex: item.correctIndex,
                expected: item.expected,
                sourceText: item.sourceText,
                page: item.page,
                section: item.section,
                citations: item.citations,
            }, { text: String(input.text ?? ''), index: input.index ?? null });
            let score = graded.score;
            let answerVerdict = graded.verdict;
            let answerFeedback = graded.feedback;
            // En los juegos se reconoce el término aunque la explicación sea breve.
            if (score < 0.5 && item.term && fold(String(input.text ?? '')).includes(fold(item.term))) {
                score = 0.5;
                answerVerdict = 'partial';
                answerFeedback = `Mencionaste el concepto correcto. Precisión: ${item.definition ?? item.expected}`;
            }
            verdict = answerVerdict;
            feedback = answerFeedback;
            expected = item.expected;
            explanation = item.explanation;
            record(itemId, { score, verdict, feedback, expected, explanation });
        }
    }
    const answered = Object.keys(results).length;
    const score = Object.values(results).reduce((sum, item) => sum + Number(item.score || 0), 0);
    // Una partida se considera terminada cuando se responde todo (quiz, casos)
    // o cuando el rompecabezas queda realmente resuelto (sudoku, crucigrama).
    const solved = row.type === 'sudoku'
        ? results.grid?.score === 1
        : row.type === 'crossword'
            ? (payload.entries ?? []).every((entry) => results[entry.id]?.score === 1)
            : row.total > 0 && answered >= row.total;
    const completedAt = row.completed_at ?? (solved ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null);
    db.prepare(`UPDATE hermes_games SET results_json = ?, score = ?, completed_at = ? WHERE id = ? AND user_id = ?`).run(JSON.stringify(results), Math.round(score * 10) / 10, completedAt, row.id, userId);
    const updated = rowFor(userId, gameId);
    return {
        verdict,
        score: Math.round(score * 10) / 10,
        feedback,
        expected: expected ?? null,
        explanation: explanation ?? null,
        progress: progressOf(updated, results),
    };
}
export function gameHistory(userId) {
    const rows = db
        .prepare(`SELECT g.id, g.type, g.score, g.total, g.completed_at AS completedAt, g.created_at AS createdAt,
              d.name AS documentName, d.course_id AS courseId, c.name AS courseName
         FROM hermes_games g
         JOIN ai_documents d ON d.id = g.document_id
         LEFT JOIN ai_courses c ON c.id = d.course_id
        WHERE g.user_id = ? ORDER BY g.created_at DESC LIMIT 40`)
        .all(userId);
    return rows.map((row) => ({
        ...row,
        percent: row.total ? Math.round((Number(row.score) / Number(row.total)) * 100) : 0,
        completed: Boolean(row.completedAt),
    }));
}
export const GAME_INFO = {
    wordsearch: { label: 'Sopa de letras', description: 'Encuentra los conceptos y explica cada uno.' },
    sudoku: { label: 'Sudoku de conocimientos', description: 'Completa la cuadrícula con conceptos sin repetir.' },
    quiz: { label: 'Preguntas y respuestas', description: 'Opción múltiple, verdadero/falso y completar.' },
    crossword: { label: 'Crucigrama', description: 'Resuelve definiciones con las letras del documento.' },
    whoami: { label: '¿Quién soy?', description: 'Adivina el concepto a partir de su definición.' },
    mystery: { label: 'Casos misteriosos', description: 'Identifica la figura jurídica que resuelve el caso.' },
};
//# sourceMappingURL=games.js.map