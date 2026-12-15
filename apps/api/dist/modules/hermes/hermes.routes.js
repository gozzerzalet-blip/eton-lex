/**
 * Hermes — rutas reales del tutor académico.
 *
 * Todo lo que devuelve esta API está anclado a `ai_documents` y
 * `document_chunks`, es decir, al texto extraído del PDF/DOCX/TXT que subió el
 * estudiante. No hay respuestas de demostración ni preguntas de ejemplo.
 */
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { db, uuid } from '../../db/index.js';
import { requireAuth } from '../../lib/auth.js';
import { ApiError, asyncHandler, badRequest, conflict, notFound } from '../../lib/http.js';
import { chunkDocument, extractDocument, safeUnlink, uploader } from '../../lib/files.js';
import { safeFileName } from '../../lib/filenames.js';
import { buildVocabulary, repairText } from '../../lib/text.js';
import { chunkToCitation, fold, queryTerms, quote, } from './grounding.js';
import { answerGeneral, answerWithSources, generateQuestions, gradeOpenAnswer, NO_INFO_ANSWER } from './questions.js';
import { coverageStatus, isOffTopicQuestion, takeNextCoverageQuestion } from './coverage.js';
import { coursesRouter } from './courses.routes.js';
import { tutorRouter } from './tutor.routes.js';
import { analysisRouter } from './analysis.routes.js';
import { gamesRouter } from './games.routes.js';
import { meRouter } from './me.routes.js';
import { remindersRouter } from './reminders.routes.js';
import { ensureSections } from './tutor.js';
import { bankHash, bankQuestionsForExam, documentBankSections, saveBankQuestions, } from './bank.js';
export const hermesRouter = Router();
hermesRouter.use(requireAuth);
hermesRouter.use('/courses', coursesRouter);
hermesRouter.use('/tutor', tutorRouter);
hermesRouter.use('/analysis', analysisRouter);
hermesRouter.use('/games', gamesRouter);
hermesRouter.use('/me', meRouter);
hermesRouter.use('/reminders', remindersRouter);
/**
 * La voz está desactivada: Hermes solo responde por texto en pantalla.
 * Se conservan las rutas para que un cliente antiguo reciba una respuesta
 * clara en vez de un error de red.
 */
for (const voicePath of ['/tts', '/tts/status', '/tts/sample', '/tts/prefetch']) {
    hermesRouter.all(voicePath, (_req, res) => {
        res.status(410).json({
            error: 'VOICE_DISABLED',
            message: 'La voz está desactivada. Hermes responde únicamente por texto en pantalla.',
        });
    });
}
const KINDS = ['multiple', 'truefalse', 'cloze', 'open', 'definition', 'reasoning', 'match'];
const MODES = ['socratico', 'examen', 'repaso', 'memorizacion', 'profesor', 'dificil', 'aleatorio'];
function parseJson(value, fallback) {
    if (!value)
        return fallback;
    try {
        return JSON.parse(value);
    }
    catch {
        return fallback;
    }
}
function ownDocument(userId, documentId) {
    const doc = db
        .prepare('SELECT id, name, mime, size, pages, extracted, created_at FROM ai_documents WHERE id = ? AND user_id = ?')
        .get(documentId, userId);
    if (!doc)
        throw notFound('Documento no encontrado o no te pertenece.');
    return doc;
}
function documentChunks(documentId, userId) {
    const rows = db
        .prepare(`SELECT id, chunk_index AS chunkIndex, page, section, char_offset AS charOffset, text, label
       FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index`)
        .all(documentId, userId);
    if (rows.length > 0) {
        // PDFs viejos pueden tener palabras pegadas. Se reparan al leerlos, sin
        // modificar la base de datos ni obligar a volver a subir el archivo.
        const vocabulary = buildVocabulary(rows.map((row) => String(row.text ?? '')).join('\n'));
        return rows.map((row) => ({ ...row, text: repairText(String(row.text ?? ''), vocabulary) }));
    }
    // Documentos muy cortos se guardan completos, sin fragmentos. Se usa el
    // texto extraído como un único fragmento sin inventar número de página.
    const doc = ownDocument(userId, documentId);
    if (!doc.extracted)
        return [];
    const text = repairText(String(doc.extracted));
    return [{
            id: `doc_${doc.id}`,
            chunkIndex: 0,
            page: null,
            section: null,
            charOffset: 0,
            text,
            label: doc.name,
        }];
}
function selectChunks(chunks, section, scope, count) {
    let pool = chunks;
    if (section.trim()) {
        const wanted = fold(section.trim());
        pool = chunks.filter((c) => fold(c.section ?? '').includes(wanted));
        if (pool.length === 0) {
            throw badRequest('No hay fragmentos en la sección indicada. Revisa el nombre de la sección o evalúa todo el documento.');
        }
    }
    const MAX_SOURCES = 12;
    if (pool.length <= MAX_SOURCES)
        return pool;
    // Cobertura de todo el documento: se toman fragmentos repartidos de forma
    // uniforme, incluyendo el primero y el último. Antes se avanzaba con un paso
    // fijo y los apartados finales podían quedar fuera del examen.
    if (scope === 'all') {
        const chosen = [];
        const step = (pool.length - 1) / (MAX_SOURCES - 1);
        for (let index = 0; index < MAX_SOURCES; index += 1) {
            chosen.push(pool[Math.round(index * step)]);
        }
        return chosen;
    }
    const copy = [...pool];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, Math.max(6, Math.min(MAX_SOURCES, count + 2)));
}
function rowToQuestion(row) {
    const correct = parseJson(row.correct_json, {});
    return {
        kind: row.kind,
        prompt: row.prompt,
        options: parseJson(row.options_json, []),
        correctIndex: correct.index === null || correct.index === undefined || !Number.isInteger(Number(correct.index))
            ? null
            : Number(correct.index),
        expected: row.expected_text,
        explanation: row.explanation,
        sourceText: row.source_text,
        page: row.page,
        section: row.section,
        chunkIndex: row.chunk_index,
        citations: parseJson(row.citations_json, []),
    };
}
function publicQuestion(row) {
    const q = rowToQuestion(row);
    return {
        id: row.id,
        position: row.position,
        kind: q.kind,
        prompt: q.prompt,
        options: q.options,
        page: q.page,
        section: q.section,
        sourceLabel: q.citations[0]?.label ?? null,
        citations: q.citations,
    };
}
function examSummary(examId) {
    const row = db
        .prepare(`SELECT COUNT(q.id) AS total,
              COUNT(a.id) AS answered,
              COALESCE(SUM(CASE WHEN a.verdict = 'correct' THEN 1 ELSE 0 END), 0) AS correct,
              COALESCE(SUM(CASE WHEN a.verdict = 'partial' THEN 1 ELSE 0 END), 0) AS partial,
              COALESCE(SUM(CASE WHEN a.verdict = 'incorrect' THEN 1 ELSE 0 END), 0) AS incorrect,
              COALESCE(SUM(CASE WHEN a.verdict = 'unclear' THEN 1 ELSE 0 END), 0) AS unclear,
              COALESCE(SUM(a.score), 0) AS points
       FROM hermes_exam_questions q
       LEFT JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id
       WHERE q.exam_id = ?`)
        .get(examId);
    return {
        total: row.total,
        answered: row.answered,
        correct: row.correct,
        partial: row.partial,
        incorrect: row.incorrect,
        unclear: row.unclear,
        pending: Math.max(0, row.total - row.answered),
        score: row.total ? Math.round((Number(row.points) / row.total) * 100) : 0,
    };
}
function ownedExam(userId, examId) {
    const exam = db.prepare('SELECT * FROM hermes_exams WHERE id = ? AND user_id = ?').get(examId, userId);
    if (!exam)
        throw notFound('Examen no encontrado.');
    return exam;
}
function nextQuestion(examId) {
    return db
        .prepare(`SELECT q.* FROM hermes_exam_questions q
       LEFT JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id
       WHERE q.exam_id = ? AND a.id IS NULL ORDER BY q.position LIMIT 1`)
        .get(examId);
}
function examView(userId, examId) {
    const exam = ownedExam(userId, examId);
    const next = nextQuestion(exam.id);
    const doc = db.prepare('SELECT id, name, pages FROM ai_documents WHERE id = ?').get(exam.document_id);
    return {
        exam: {
            id: exam.id,
            documentId: exam.document_id,
            documentName: doc?.name ?? null,
            documentPages: doc?.pages ?? null,
            title: exam.title,
            format: exam.format,
            studyMode: exam.study_mode,
            difficulty: exam.difficulty,
            questionCount: exam.question_count,
            status: exam.status,
            score: exam.score,
            generatedBy: exam.generated_by,
            note: exam.note,
            createdAt: exam.created_at,
            completedAt: exam.completed_at,
        },
        progress: examSummary(exam.id),
        next: next ? publicQuestion(next) : null,
    };
}
function resultView(userId, examId) {
    const exam = ownedExam(userId, examId);
    const rows = db
        .prepare(`SELECT q.*, a.answer_text AS answerText, a.answer_index AS answerIndex,
              a.verdict, a.score AS answerScore, a.feedback, a.missing_json
       FROM hermes_exam_questions q
       LEFT JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id
       WHERE q.exam_id = ? ORDER BY q.position`)
        .all(exam.id);
    const questions = rows.map((row) => {
        const q = rowToQuestion(row);
        return {
            id: row.id,
            position: row.position,
            kind: q.kind,
            prompt: q.prompt,
            options: q.options,
            correctIndex: q.correctIndex,
            expected: q.expected,
            explanation: q.explanation,
            sourceText: q.sourceText,
            page: q.page,
            section: q.section,
            citations: q.citations,
            answerText: row.answerText ?? null,
            answerIndex: row.answerIndex ?? null,
            verdict: row.verdict ?? null,
            score: row.answerScore === null ? null : Number(row.answerScore),
            feedback: row.feedback ?? null,
            missing: parseJson(row.missing_json, []),
        };
    });
    const summary = examSummary(exam.id);
    const sections = new Map();
    for (const q of questions) {
        const key = q.section ?? 'Sin sección';
        const item = sections.get(key) ?? { section: key, total: 0, points: 0 };
        item.total += 1;
        item.points += q.score ?? 0;
        sections.set(key, item);
    }
    const weakTopics = [...sections.values()]
        .map((s) => ({ section: s.section, score: s.total ? Math.round((s.points / s.total) * 100) : 0, total: s.total }))
        .filter((s) => s.score < 70)
        .sort((a, b) => a.score - b.score);
    return {
        ...examView(userId, exam.id),
        questions,
        weakTopics,
    };
}
// ── Personalización del personaje ─────────────────────────────
const profileSchema = z.object({
    glassesShape: z.enum(['round', 'square', 'oval', 'rectangle']).optional(),
    glassesColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
    glassesThickness: z.enum(['thin', 'medium', 'thick']).optional(),
    accessory: z.enum(['none', 'cap', 'headphones', 'star']).optional(),
    voiceUri: z.string().max(500).nullable().optional(),
    voiceRate: z.number().min(0.6).max(1.4).optional(),
    voicePitch: z.number().min(0.6).max(1.4).optional(),
    voiceLang: z.string().max(20).optional(),
});
function ensureProfile(userId) {
    db.prepare('INSERT OR IGNORE INTO hermes_profiles (user_id) VALUES (?)').run(userId);
    return db.prepare('SELECT * FROM hermes_profiles WHERE user_id = ?').get(userId);
}
function profileView(row) {
    return {
        glassesShape: row.glasses_shape,
        glassesColor: row.glasses_color,
        glassesThickness: row.glasses_thickness,
        accessory: row.accessory,
        voiceUri: row.voice_uri,
        voiceRate: Number(row.voice_rate),
        voicePitch: Number(row.voice_pitch),
        voiceLang: row.voice_lang,
        updatedAt: row.updated_at,
    };
}
/**
 * Los accesorios se ganan con exámenes realmente terminados. El servidor lo
 * comprueba igual que la interfaz: no se puede activar un accesorio bloqueado
 * cambiando la petición a mano.
 */
function canUseAccessory(userId, accessory) {
    if (accessory === 'none' || accessory === 'cap')
        return true;
    const row = db
        .prepare(`SELECT COUNT(*) AS total, COALESCE(AVG(score), 0) AS average
       FROM hermes_exams WHERE user_id = ? AND status = 'completed' AND score IS NOT NULL`)
        .get(userId);
    if (accessory === 'headphones')
        return Number(row.total) >= 3;
    if (accessory === 'star')
        return Number(row.total) >= 8 && Number(row.average) >= 80;
    return false;
}
hermesRouter.get('/profile', asyncHandler(async (req, res) => {
    res.json({ profile: profileView(ensureProfile(req.user.id)) });
}));
hermesRouter.put('/profile', asyncHandler(async (req, res) => {
    const data = profileSchema.parse(req.body ?? {});
    ensureProfile(req.user.id);
    if (data.accessory && !canUseAccessory(req.user.id, data.accessory)) {
        throw badRequest('Ese accesorio todavía está bloqueado. Se desbloquea con exámenes terminados.');
    }
    const map = [
        ['glasses_shape', data.glassesShape],
        ['glasses_color', data.glassesColor],
        ['glasses_thickness', data.glassesThickness],
        ['accessory', data.accessory],
        ['voice_uri', data.voiceUri],
        ['voice_rate', data.voiceRate],
        ['voice_pitch', data.voicePitch],
        ['voice_lang', data.voiceLang],
    ];
    for (const [column, value] of map) {
        if (value === undefined)
            continue;
        db.prepare(`UPDATE hermes_profiles SET ${column} = ?, updated_at = datetime('now') WHERE user_id = ?`)
            .run(value, req.user.id);
    }
    res.json({ profile: profileView(ensureProfile(req.user.id)) });
}));
// ── Documentos de estudio ─────────────────────────────────────
hermesRouter.get('/documents', asyncHandler(async (req, res) => {
    const courseId = typeof req.query.courseId === 'string' && req.query.courseId.trim()
        ? req.query.courseId.trim()
        : null;
    if (courseId) {
        const own = db.prepare('SELECT id FROM ai_courses WHERE id = ? AND user_id = ?').get(courseId, req.user.id);
        if (!own)
            throw notFound('Curso no encontrado.');
    }
    const rows = db
        .prepare(`SELECT d.id, d.name, d.mime, d.size, d.pages, d.created_at, d.course_id,
              c.name AS course_name,
              LENGTH(COALESCE(d.extracted,'')) AS chars,
              (SELECT COUNT(*) FROM document_chunks ch WHERE ch.document_id = d.id) AS chunks
       FROM ai_documents d LEFT JOIN ai_courses c ON c.id = d.course_id
       WHERE d.user_id = ? AND (? IS NULL OR d.course_id = ?)
       ORDER BY d.created_at DESC LIMIT 100`)
        .all(req.user.id, courseId, courseId);
    res.json({
        documents: rows.map((d) => ({
            id: d.id,
            name: d.name,
            mime: d.mime,
            size: d.size,
            pages: d.pages,
            chars: d.chars,
            chunks: d.chunks,
            courseId: d.course_id,
            courseName: d.course_name,
            createdAt: d.created_at,
            status: d.chars > 0 ? 'ready' : 'empty',
            format: d.mime === 'application/pdf'
                ? 'PDF'
                : /wordprocessingml|msword/.test(d.mime)
                    ? 'DOCX'
                    : d.mime.startsWith('text/')
                        ? 'TXT'
                        : d.mime,
        })),
    });
}));
hermesRouter.post('/documents', uploader('ai').array('files', 3), asyncHandler(async (req, res) => {
    const files = (req.files ?? []);
    if (files.length === 0)
        throw badRequest('No se recibió ningún archivo.');
    const requestedCourse = typeof req.body?.courseId === 'string' ? req.body.courseId.trim() : '';
    let courseId = null;
    if (requestedCourse) {
        const course = db
            .prepare('SELECT id FROM ai_courses WHERE id = ? AND user_id = ?')
            .get(requestedCourse, req.user.id);
        if (!course)
            throw badRequest('El curso seleccionado no existe.');
        courseId = requestedCourse;
    }
    const out = [];
    for (const file of files) {
        if (!/pdf|wordprocessingml|msword|text\/plain|text\/markdown/.test(file.mimetype)) {
            safeUnlink(file.path);
            out.push({ name: file.originalname, error: 'Formato no compatible. Sube PDF, DOCX o TXT.' });
            continue;
        }
        const extracted = await extractDocument(file.path, file.mimetype);
        const id = uuid();
        const name = safeFileName(file.originalname);
        db.prepare(`INSERT INTO ai_documents (id, user_id, conversation_id, course_id, name, mime, size, path, extracted, pages)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.user.id, courseId, name, file.mimetype, file.size, file.path, extracted?.text ?? null, extracted?.pages ?? null);
        const chunks = extracted ? chunkDocument(extracted) : [];
        const insert = db.prepare(`INSERT INTO document_chunks (id, document_id, user_id, conversation_id, chunk_index,
        page, char_offset, section, label, text, chars)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`);
        for (const chunk of chunks) {
            insert.run(uuid(), id, req.user.id, chunk.index, chunk.page, chunk.charOffset, chunk.section, name, chunk.text, chunk.text.length);
        }
        out.push({
            id,
            name,
            mime: file.mimetype,
            size: file.size,
            pages: extracted?.pages ?? null,
            chars: extracted?.text.length ?? 0,
            chunks: chunks.length,
            courseId,
            status: extracted?.text ? 'ready' : 'empty',
            note: extracted?.text
                ? chunks.length > 0
                    ? `${chunks.length} fragmento(s) con página/sección listos para estudiar.`
                    : 'El documento es corto; se usará completo.'
                : file.mimetype === 'application/pdf'
                    ? 'No se detectó texto legible. Si es un PDF escaneado, este servidor no tiene OCR configurado; no se inventará su contenido.'
                    : 'No se pudo extraer texto del archivo.',
        });
    }
    res.status(201).json({ documents: out });
}));
hermesRouter.get('/documents/:id/preview', asyncHandler(async (req, res) => {
    const doc = ownDocument(req.user.id, req.params.id);
    const chunks = documentChunks(doc.id, req.user.id);
    const text = String(doc.extracted ?? '');
    res.json({
        document: {
            id: doc.id,
            name: doc.name,
            mime: doc.mime,
            size: doc.size,
            pages: doc.pages,
            chars: text.length,
            createdAt: doc.created_at,
            status: text ? 'ready' : 'empty',
            ocrNote: text
                ? null
                : 'No hay texto legible. El OCR no está configurado en este servidor; no se inventa el contenido.',
        },
        preview: text.slice(0, 14_000),
        truncated: text.length > 14_000,
        chunks: chunks.slice(0, 40).map((c) => ({
            id: c.id,
            index: c.chunkIndex,
            page: c.page,
            section: c.section,
            chars: c.text.length,
            excerpt: quote(c.text, 420),
        })),
        totalChunks: chunks.length,
    });
}));
hermesRouter.patch('/documents/:id/course', asyncHandler(async (req, res) => {
    const { courseId } = z
        .object({ courseId: z.string().uuid().nullable() })
        .parse(req.body ?? {});
    const doc = db
        .prepare('SELECT id FROM ai_documents WHERE id = ? AND user_id = ?')
        .get(req.params.id, req.user.id);
    if (!doc)
        throw notFound('Documento no encontrado.');
    if (courseId) {
        const course = db
            .prepare('SELECT id FROM ai_courses WHERE id = ? AND user_id = ?')
            .get(courseId, req.user.id);
        if (!course)
            throw badRequest('El curso seleccionado no existe.');
    }
    db.prepare('UPDATE ai_documents SET course_id = ? WHERE id = ? AND user_id = ?').run(courseId, req.params.id, req.user.id);
    res.json({ ok: true, courseId });
}));
hermesRouter.delete('/documents/:id', asyncHandler(async (req, res) => {
    const doc = db.prepare('SELECT * FROM ai_documents WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!doc)
        throw notFound('Documento no encontrado.');
    safeUnlink(doc.path);
    db.prepare('DELETE FROM ai_documents WHERE id = ?').run(doc.id);
    res.json({ ok: true });
}));
// ── Exámenes escritos y orales ───────────────────────────────
const createExamSchema = z.object({
    documentId: z.string().uuid(),
    format: z.enum(['written', 'oral']).default('written'),
    studyMode: z.enum(MODES).default('repaso'),
    difficulty: z.enum(['facil', 'intermedio', 'dificil']).default('intermedio'),
    questionCount: z.number().int().min(1).max(20).default(8),
    types: z.array(z.enum(KINDS)).max(7).default([]),
    section: z.string().trim().max(160).default(''),
    scope: z.enum(['all', 'random']).default('all'),
});
hermesRouter.post('/exams', asyncHandler(async (req, res) => {
    const data = createExamSchema.parse(req.body ?? {});
    const doc = ownDocument(req.user.id, data.documentId);
    const chunks = documentChunks(doc.id, req.user.id);
    if (chunks.length === 0 || !doc.extracted) {
        throw badRequest('Este archivo no tiene texto legible. Si es un PDF escaneado, necesitas OCR, que no está configurado en el servidor. Hermes no inventará preguntas sobre contenido que no puede leer.');
    }
    const selected = selectChunks(chunks, data.section, data.scope, data.questionCount);
    // El banco del documento ya tiene preguntas aprobadas. Se usan primero y solo
    // se pide a la IA lo que falte; lo nuevo también se guarda para el próximo
    // cuestionario. Así dos intentos seguidos no repiten las mismas preguntas.
    ensureSections(req.user.id, doc.id);
    const bankSections = documentBankSections(req.user.id, doc.id);
    const hash = bankHash(bankSections);
    const titles = [...new Set(selected.map((chunk) => (chunk.section ?? '').trim()).filter(Boolean))];
    const fromBank = bankSections.length > 0
        ? bankQuestionsForExam(req.user.id, doc.id, hash, data.questionCount, [], titles)
        : [];
    const missing = Math.max(0, data.questionCount - fromBank.length);
    let generated = null;
    if (missing > 0) {
        generated = await generateQuestions({
            chunks: selected,
            documentId: doc.id,
            documentName: doc.name,
            count: missing,
            difficulty: data.difficulty,
            mode: data.studyMode,
            types: data.types,
            avoid: fromBank.map((question) => question.prompt),
        });
        if (generated.generatedBy === 'ai') {
            for (const question of generated.questions) {
                const owner = bankSections.find((section) => section.title === question.section) ??
                    bankSections.find((section) => section.chunkIndex === question.chunkIndex) ??
                    bankSections[0];
                if (owner)
                    saveBankQuestions(req.user.id, doc.id, hash, owner, [question]);
            }
        }
    }
    // Con un proveedor de IA configurado, el cuestionario solo puede contener
    // preguntas escritas por el modelo o aprobadas en el banco. Si la IA falla,
    // se avisa del problema en lugar de entregar preguntas de plantilla.
    const aiAuthored = generated?.generatedBy === 'ai' ? generated.questions : [];
    const questions = config.ai.configured ? [...fromBank, ...aiAuthored] : [...fromBank, ...(generated?.questions ?? [])];
    if (config.ai.configured && fromBank.length === 0 && aiAuthored.length === 0) {
        throw new ApiError(502, 'AI_UNAVAILABLE', generated?.note ??
            'La IA no respondió, así que Hermes no creó el cuestionario con preguntas de plantilla. Revisa la clave y el saldo del proveedor en Suga e inténtalo de nuevo.');
    }
    if (questions.length === 0) {
        throw badRequest('No hay suficiente texto verificable para crear preguntas con este documento. Prueba otra sección o sube un archivo con más contenido legible.');
    }
    const generatedBy = generated && fromBank.length === 0 ? generated.generatedBy : 'bank';
    const note = generated?.note ?? null;
    const examId = uuid();
    const title = `Hermes · ${doc.name}`;
    const inserted = [];
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO hermes_exams (id, user_id, document_id, title, format, study_mode, difficulty,
        question_count, generated_by, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(examId, req.user.id, doc.id, title, data.format, data.studyMode, data.difficulty, questions.length, generatedBy, note);
        const insert = db.prepare(`INSERT INTO hermes_exam_questions (id, exam_id, position, kind, prompt, options_json,
        correct_json, expected_text, explanation, source_text, page, section, chunk_index, citations_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        questions.forEach((q, index) => {
            const id = uuid();
            insert.run(id, examId, index + 1, q.kind, q.prompt, JSON.stringify(q.options), JSON.stringify({ index: q.correctIndex }), q.expected, q.explanation, q.sourceText, q.page, q.section, q.chunkIndex, JSON.stringify(q.citations));
            inserted.push({ id, q });
        });
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    res.status(201).json({
        ...examView(req.user.id, examId),
        note,
        generatedBy,
    });
}));
hermesRouter.get('/exams', asyncHandler(async (req, res) => {
    const rows = db
        .prepare(`SELECT e.*, d.name AS document_name,
              (SELECT COUNT(*) FROM hermes_exam_questions q WHERE q.exam_id = e.id) AS total,
              (SELECT COUNT(*) FROM hermes_answers a WHERE a.exam_id = e.id) AS answered
       FROM hermes_exams e JOIN ai_documents d ON d.id = e.document_id
       WHERE e.user_id = ? ORDER BY e.created_at DESC LIMIT 60`)
        .all(req.user.id);
    res.json({
        exams: rows.map((e) => ({
            id: e.id,
            title: e.title,
            documentId: e.document_id,
            documentName: e.document_name,
            format: e.format,
            studyMode: e.study_mode,
            difficulty: e.difficulty,
            questionCount: e.question_count,
            status: e.status,
            score: e.score,
            total: e.total,
            answered: e.answered,
            createdAt: e.created_at,
            completedAt: e.completed_at,
        })),
    });
}));
hermesRouter.get('/exams/:id', asyncHandler(async (req, res) => {
    res.json(examView(req.user.id, req.params.id));
}));
/**
 * Todas las preguntas de un examen sin las respuestas correctas. Permite el
 * modo "responder todo al final" de los exámenes escritos.
 */
hermesRouter.get('/exams/:id/questions', asyncHandler(async (req, res) => {
    const exam = ownedExam(req.user.id, req.params.id);
    const rows = db
        .prepare('SELECT * FROM hermes_exam_questions WHERE exam_id = ? ORDER BY position')
        .all(exam.id);
    const saved = db
        .prepare('SELECT question_id, answer_text, answer_index, verdict FROM hermes_answers WHERE exam_id = ?')
        .all(exam.id);
    const byQuestion = new Map(saved.map((row) => [row.question_id, row]));
    res.json({
        exam: {
            id: exam.id,
            title: exam.title,
            format: exam.format,
            studyMode: exam.study_mode,
            difficulty: exam.difficulty,
            status: exam.status,
            documentName: db.prepare('SELECT name FROM ai_documents WHERE id = ?').get(exam.document_id)?.name ?? null,
        },
        progress: examSummary(exam.id),
        questions: rows.map((row) => {
            const answer = byQuestion.get(row.id);
            return {
                ...publicQuestion(row),
                saved: answer
                    ? { answerText: answer.answer_text, answerIndex: answer.answer_index, verdict: answer.verdict }
                    : null,
            };
        }),
    });
}));
const answerSchema = z.object({
    questionId: z.string().uuid(),
    answerText: z.string().max(6000).default(''),
    answerIndex: z.number().int().min(0).max(5).nullable().optional(),
    unclear: z.boolean().optional(),
    transcriptConfidence: z.number().min(0).max(1).nullable().optional(),
});
hermesRouter.post('/exams/:id/answers', asyncHandler(async (req, res) => {
    const data = answerSchema.parse(req.body ?? {});
    const userId = req.user.id;
    const exam = ownedExam(userId, req.params.id);
    if (exam.status === 'completed')
        throw conflict('Este examen ya terminó. Abre el resultado o crea uno nuevo.');
    const row = db
        .prepare('SELECT * FROM hermes_exam_questions WHERE id = ? AND exam_id = ?')
        .get(data.questionId, exam.id);
    if (!row)
        throw notFound('Pregunta no encontrada en este examen.');
    if (db.prepare('SELECT 1 FROM hermes_answers WHERE exam_id = ? AND question_id = ?').get(exam.id, data.questionId)) {
        throw conflict('Esta pregunta ya fue respondida.');
    }
    // Si el micrófono no captó bien, no se penaliza: se pide repetir y no se
    // registra ningún intento.
    if (data.unclear) {
        return res.json({
            recorded: false,
            unclear: true,
            message: 'No se registró la respuesta. Repite la respuesta cuando estés listo.',
            progress: examSummary(exam.id),
            next: row ? publicQuestion(row) : null,
        });
    }
    if ((data.answerText.trim().length === 0) && (data.answerIndex === null || data.answerIndex === undefined)) {
        throw badRequest('Escribe o dicta una respuesta antes de continuar.');
    }
    if (data.transcriptConfidence !== null && data.transcriptConfidence !== undefined && data.transcriptConfidence < 0.35 && exam.format === 'oral') {
        return res.json({
            recorded: false,
            unclear: true,
            message: 'La transcripción es poco clara. Repite la respuesta para no calificarla por un fallo del micrófono.',
            progress: examSummary(exam.id),
            next: publicQuestion(row),
        });
    }
    const question = rowToQuestion(row);
    const graded = await gradeOpenAnswer({
        question,
        answerText: data.answerText,
        answerIndex: data.answerIndex ?? null,
        oral: exam.format === 'oral',
    });
    db.prepare(`INSERT INTO hermes_answers (id, exam_id, question_id, user_id, answer_text, answer_index,
      verdict, score, feedback, missing_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid(), exam.id, row.id, userId, data.answerText.trim(), data.answerIndex ?? null, graded.verdict, graded.score, graded.feedback, JSON.stringify(graded.missing));
    const progress = examSummary(exam.id);
    if (progress.pending === 0) {
        db.prepare("UPDATE hermes_exams SET status = 'completed', score = ?, completed_at = datetime('now') WHERE id = ?")
            .run(progress.score, exam.id);
    }
    const reveal = exam.study_mode !== 'examen' || progress.pending === 0;
    const next = nextQuestion(exam.id);
    res.json({
        recorded: true,
        verdict: reveal ? graded.verdict : null,
        score: reveal ? graded.score : null,
        feedback: reveal
            ? graded.feedback
            : 'Respuesta registrada. En modo examen la corrección se muestra al finalizar.',
        missing: reveal ? graded.missing : [],
        expected: reveal ? graded.expected : null,
        sourceText: reveal ? graded.sourceText : null,
        page: reveal ? graded.page : null,
        section: reveal ? graded.section : null,
        citations: reveal ? (graded.citation ? [graded.citation] : []) : [],
        progress,
        next: next ? publicQuestion(next) : null,
        finished: progress.pending === 0,
    });
}));
hermesRouter.post('/exams/:id/skip', asyncHandler(async (req, res) => {
    const { questionId } = z.object({ questionId: z.string().min(1).max(80) }).parse(req.body ?? {});
    const userId = req.user.id;
    const exam = ownedExam(userId, req.params.id);
    if (exam.status === 'completed')
        throw conflict('Este examen ya terminó. Abre el resultado o crea uno nuevo.');
    const row = db
        .prepare('SELECT * FROM hermes_exam_questions WHERE id = ? AND exam_id = ?')
        .get(questionId, exam.id);
    if (!row)
        throw notFound('Pregunta no encontrada en este examen.');
    if (db.prepare('SELECT 1 FROM hermes_answers WHERE exam_id = ? AND question_id = ?').get(exam.id, questionId)) {
        throw conflict('Esta pregunta ya fue respondida.');
    }
    // Saltar no inventa una respuesta: queda registrada como no respondida para
    // que el informe final la incluya en lo que hay que repasar.
    db.prepare(`INSERT INTO hermes_answers (id, exam_id, question_id, user_id, answer_text, answer_index,
      verdict, score, feedback, missing_json) VALUES (?, ?, ?, ?, ?, NULL, 'unclear', 0, ?, '[]')`).run(uuid(), exam.id, row.id, userId, '(pregunta saltada)', 'Pregunta saltada por el estudiante. Puedes repasarla en el informe final.');
    const progress = examSummary(exam.id);
    if (progress.pending === 0) {
        db.prepare("UPDATE hermes_exams SET status = 'completed', score = ?, completed_at = datetime('now') WHERE id = ?")
            .run(progress.score, exam.id);
    }
    const next = nextQuestion(exam.id);
    res.json({
        skipped: true,
        progress,
        next: next ? publicQuestion(next) : null,
        finished: progress.pending === 0,
    });
}));
hermesRouter.post('/exams/:id/finish', asyncHandler(async (req, res) => {
    const exam = ownedExam(req.user.id, req.params.id);
    const progress = examSummary(exam.id);
    if (exam.status !== 'completed') {
        db.prepare("UPDATE hermes_exams SET status = 'completed', score = ?, completed_at = datetime('now') WHERE id = ?")
            .run(progress.score, exam.id);
    }
    res.json(resultView(req.user.id, exam.id));
}));
hermesRouter.get('/exams/:id/result', asyncHandler(async (req, res) => {
    res.json(resultView(req.user.id, req.params.id));
}));
hermesRouter.post('/exams/:id/practice-failed', asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const exam = ownedExam(userId, req.params.id);
    const failed = db
        .prepare(`SELECT q.* FROM hermes_exam_questions q
       JOIN hermes_answers a ON a.question_id = q.id AND a.exam_id = q.exam_id
       WHERE q.exam_id = ? AND a.verdict IN ('incorrect','partial','unclear') ORDER BY q.position`)
        .all(exam.id);
    if (failed.length === 0)
        throw badRequest('No hay preguntas falladas que repetir en este examen.');
    const newId = uuid();
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO hermes_exams (id, user_id, document_id, title, format, study_mode, difficulty,
        question_count, generated_by, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'fallback', ?)`).run(newId, userId, exam.document_id, `Refuerzo · ${exam.title}`, exam.format, 'repaso', exam.difficulty, failed.length, 'Práctica creada solo con las preguntas que necesitas reforzar.');
        const insert = db.prepare(`INSERT INTO hermes_exam_questions (id, exam_id, position, kind, prompt, options_json,
        correct_json, expected_text, explanation, source_text, page, section, chunk_index, citations_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        failed.forEach((q, index) => {
            insert.run(uuid(), newId, index + 1, q.kind, q.prompt, q.options_json, q.correct_json, q.expected_text, q.explanation, q.source_text, q.page, q.section, q.chunk_index, q.citations_json);
        });
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    res.status(201).json(examView(userId, newId));
}));
hermesRouter.delete('/exams/:id', asyncHandler(async (req, res) => {
    const exam = ownedExam(req.user.id, req.params.id);
    db.prepare('DELETE FROM hermes_exams WHERE id = ?').run(exam.id);
    res.json({ ok: true });
}));
// ── Chat académico con RAG sobre los documentos ──────────────
function searchChunks(userId, documentId, question, limit = 6) {
    const terms = queryTerms(question);
    const summaryIntent = /resum|de que trata|de qué trata|idea principal|puntos importantes|conceptos clave|explica el documento/i.test(question);
    const rows = [];
    if (terms.length > 0) {
        const query = terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
        try {
            rows.push(...db
                .prepare(`SELECT c.id, c.chunk_index AS chunkIndex, c.page, c.section, c.char_offset AS charOffset,
                    c.text, c.label, bm25(document_chunks_fts) AS rank
             FROM document_chunks_fts
             JOIN document_chunks c ON c.rowid = document_chunks_fts.rowid
             WHERE document_chunks_fts MATCH ? AND c.user_id = ?
               AND (? = '' OR c.document_id = ?)
             ORDER BY rank LIMIT ?`)
                .all(query, userId, documentId ?? '', documentId ?? '', limit));
        }
        catch {
            /* la consulta FTS puede fallar con términos muy cortos; se usa LIKE */
        }
    }
    if (rows.length === 0 && terms.length > 0) {
        const clauses = terms.slice(0, 5).map(() => 'LOWER(c.text) LIKE ?').join(' OR ');
        const params = terms.slice(0, 5).map((t) => `%${fold(t)}%`);
        const candidates = db
            .prepare(`SELECT c.id, c.chunk_index AS chunkIndex, c.page, c.section, c.char_offset AS charOffset,
                c.text, c.label
         FROM document_chunks c
         WHERE c.user_id = ? AND (? = '' OR c.document_id = ?) AND (${clauses})
         LIMIT ?`)
            .all(userId, documentId ?? '', documentId ?? '', ...params, limit * 4);
        // LIKE busca subcadenas («gano» dentro de «órgano»), así que se confirma
        // que el término empiece una palabra real antes de usar el fragmento.
        const matchers = terms
            .slice(0, 5)
            .map((t) => new RegExp(`(^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
        rows.push(...candidates.filter((row) => matchers.some((re) => re.test(fold(row.text ?? '')))).slice(0, limit));
    }
    if (rows.length === 0 && summaryIntent) {
        rows.push(...db
            .prepare(`SELECT c.id, c.chunk_index AS chunkIndex, c.page, c.section, c.char_offset AS charOffset,
                  c.text, c.label
           FROM document_chunks c
           WHERE c.user_id = ? AND (? = '' OR c.document_id = ?)
           ORDER BY c.chunk_index LIMIT ?`)
            .all(userId, documentId ?? '', documentId ?? '', Math.min(5, limit)));
    }
    const seen = new Set();
    return rows
        .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
        .slice(0, limit)
        .map((r) => ({
        id: r.id,
        chunkIndex: Number(r.chunkIndex),
        page: r.page ?? null,
        section: r.section ?? null,
        charOffset: Number(r.charOffset ?? 0),
        text: r.text,
        label: r.label,
    }));
}
const chatSchema = z.object({
    message: z.string().trim().min(2).max(2000),
    documentId: z.string().uuid().nullable().optional(),
    mode: z.enum(['document', 'general']).optional(),
    voice: z.boolean().optional(),
});
function recentHistory(userId, documentId) {
    const historyRows = db
        .prepare(`SELECT role, content FROM hermes_chat_messages
       WHERE user_id = ? AND (? IS NULL OR document_id = ?) ORDER BY created_at DESC LIMIT 6`)
        .all(userId, documentId, documentId);
    return historyRows
        .reverse()
        .map((r) => ({ role: r.role, content: r.content }));
}
/** Títulos reales del documento, para que el chat no salga del tema. */
function documentTopic(userId, documentId) {
    if (!documentId)
        return '';
    const rows = db
        .prepare(`SELECT section, MIN(chunk_index) AS at FROM document_chunks
        WHERE document_id = ? AND user_id = ? AND TRIM(COALESCE(section, '')) <> ''
        GROUP BY section ORDER BY at LIMIT 8`)
        .all(documentId, userId);
    const seen = new Set();
    const titles = [];
    for (const row of rows) {
        const title = row.section.replace(/\s+/g, ' ').trim();
        if (title.length < 4 || title.length > 80)
            continue;
        const key = fold(title);
        if (seen.has(key))
            continue;
        seen.add(key);
        titles.push(title);
    }
    return titles.join(' · ');
}
/** Respuesta fija cuando la consulta no pertenece al documento elegido. */
function redirectAnswer(documentName) {
    return (`Esa consulta se sale del tema del documento «${documentName}». ` +
        'Para no darte datos inventados, solo converso sobre el material que subiste: pregúntame por sus conceptos, sus apartados o cómo estudiarlo.');
}
function chatContext(userId, documentId, message) {
    const history = recentHistory(userId, documentId);
    const chunks = searchChunks(userId, documentId, message, 6);
    const documentName = documentId
        ? String(db.prepare('SELECT name FROM ai_documents WHERE id = ?').get(documentId)?.name ?? 'Documento')
        : 'Tus documentos';
    const sources = chunks.map((chunk, index) => ({
        ref: `F${index + 1}`,
        citation: chunkToCitation(chunk, documentId ?? '', `F${index + 1}`),
        text: chunk.text,
    }));
    return { history, sources, documentName, topic: documentTopic(userId, documentId) };
}
function saveChatExchange(userId, documentId, message, response) {
    db.prepare(`INSERT INTO hermes_chat_messages (id, user_id, document_id, role, content, citations_json)
     VALUES (?, ?, ?, 'user', ?, '[]')`).run(uuid(), userId, documentId, message);
    db.prepare(`INSERT INTO hermes_chat_messages (id, user_id, document_id, role, content, citations_json)
     VALUES (?, ?, ?, 'assistant', ?, ?)`).run(uuid(), userId, documentId, response.answer, JSON.stringify(response.citations));
}
hermesRouter.post('/chat', asyncHandler(async (req, res) => {
    const data = chatSchema.parse(req.body ?? {});
    const userId = req.user.id;
    if (data.documentId)
        ownDocument(userId, data.documentId);
    const documentId = data.documentId ?? null;
    if (data.mode === 'general') {
        const history = recentHistory(userId, documentId);
        const response = await answerGeneral({ question: data.message, history });
        saveChatExchange(userId, documentId, data.message, response);
        res.json({
            answer: response.answer,
            citations: response.citations,
            fallback: response.fallback,
            noInfo: false,
            documentId,
        });
        return;
    }
    const { history, sources, documentName, topic } = chatContext(userId, documentId, data.message);
    const offTopic = Boolean(documentId && isOffTopicQuestion(userId, documentId, data.message));
    const response = offTopic
        ? { answer: redirectAnswer(documentName), citations: [], fallback: false }
        : await answerWithSources({
            question: data.message,
            sources,
            history,
            documentName,
            topic,
            cacheKey: `${userId}:${documentId ?? 'todos'}`,
        });
    const noInfo = response.answer === NO_INFO_ANSWER;
    const coverage = documentId ? takeNextCoverageQuestion(userId, documentId) : null;
    if (coverage)
        response.answer = `${response.answer}\n\n${coverage.question}`;
    saveChatExchange(userId, documentId, data.message, response);
    res.json({
        answer: response.answer,
        citations: response.citations,
        fallback: response.fallback,
        noInfo,
        documentId,
        coverage: documentId ? coverageStatus(userId, documentId) : null,
    });
}));
/**
 * La misma respuesta que /chat, pero enviada por partes (SSE) para que el
 * estudiante empiece a leer de inmediato. Al final se guarda una sola vez y se
 * envía `done` con las citas verificadas.
 */
hermesRouter.post('/chat/stream', asyncHandler(async (req, res) => {
    const data = chatSchema.parse(req.body ?? {});
    const userId = req.user.id;
    if (data.documentId)
        ownDocument(userId, data.documentId);
    const documentId = data.documentId ?? null;
    res.status(200);
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders?.();
    const send = (event, payload) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    const controller = new AbortController();
    req.on('close', () => controller.abort());
    let streamed = false;
    try {
        const general = data.mode === 'general';
        const context = general
            ? { history: recentHistory(userId, documentId), sources: [], documentName: '', topic: '' }
            : chatContext(userId, documentId, data.message);
        const offTopic = !general && Boolean(documentId && isOffTopicQuestion(userId, documentId, data.message));
        const response = general
            ? await answerGeneral({
                question: data.message,
                history: context.history,
                signal: controller.signal,
                onStatus: (text) => send('status', { text }),
                onDelta: (delta) => {
                    streamed = true;
                    send('delta', { text: delta });
                },
            })
            : offTopic
                ? { answer: redirectAnswer(context.documentName), citations: [], fallback: false }
                : await answerWithSources({
                    question: data.message,
                    sources: context.sources,
                    history: context.history,
                    documentName: context.documentName,
                    topic: context.topic,
                    cacheKey: `${userId}:${documentId ?? 'todos'}`,
                    signal: controller.signal,
                    onDelta: (delta) => {
                        streamed = true;
                        send('delta', { text: delta });
                    },
                });
        const noInfo = response.answer === NO_INFO_ANSWER;
        const coverage = !general && documentId ? takeNextCoverageQuestion(userId, documentId) : null;
        if (coverage)
            response.answer = `${response.answer}\n\n${coverage.question}`;
        if (!streamed)
            send('delta', { text: response.answer });
        else if (coverage)
            send('delta', { text: `\n\n${coverage.question}` });
        saveChatExchange(userId, documentId, data.message, response);
        send('done', {
            citations: response.citations,
            fallback: response.fallback,
            noInfo,
            documentId,
            coverage: !general && documentId ? coverageStatus(userId, documentId) : null,
        });
    }
    catch (err) {
        send('error', { message: err.message || 'No se pudo completar la respuesta.' });
    }
    finally {
        res.end();
    }
}));
hermesRouter.get('/chat/coverage', asyncHandler(async (req, res) => {
    const documentId = typeof req.query.documentId === 'string' ? req.query.documentId : '';
    if (!documentId) {
        res.json({ coverage: null });
        return;
    }
    ownDocument(req.user.id, documentId);
    res.json({ coverage: coverageStatus(req.user.id, documentId) });
}));
hermesRouter.get('/chat/history', asyncHandler(async (req, res) => {
    const documentId = typeof req.query.documentId === 'string' ? req.query.documentId : null;
    const rows = db
        .prepare(`SELECT id, role, content, citations_json, created_at FROM hermes_chat_messages
       WHERE user_id = ? AND (? IS NULL OR document_id = ?)
       ORDER BY created_at DESC LIMIT 40`)
        .all(req.user.id, documentId, documentId);
    res.json({
        messages: rows.reverse().map((r) => ({
            id: r.id,
            role: r.role,
            content: r.content,
            citations: parseJson(r.citations_json, []),
            createdAt: r.created_at,
        })),
    });
}));
// ── Progreso real ────────────────────────────────────────────
hermesRouter.get('/progress', asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const exams = db
        .prepare(`SELECT e.*, d.name AS document_name,
              (SELECT COUNT(*) FROM hermes_exam_questions q WHERE q.exam_id = e.id) AS total
       FROM hermes_exams e JOIN ai_documents d ON d.id = e.document_id
       WHERE e.user_id = ? ORDER BY e.created_at DESC`)
        .all(userId);
    const answers = db
        .prepare(`SELECT a.verdict, a.score, q.section, q.kind, a.created_at
       FROM hermes_answers a JOIN hermes_exam_questions q ON q.id = a.question_id
       WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 1000`)
        .all(userId);
    const docs = db
        .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(COALESCE(extracted, \'\'))), 0) AS chars FROM ai_documents WHERE user_id = ?')
        .get(userId);
    const completed = exams.filter((e) => e.status === 'completed' && e.score !== null);
    const avg = completed.length
        ? Math.round(completed.reduce((sum, e) => sum + Number(e.score), 0) / completed.length)
        : 0;
    const bySection = new Map();
    for (const a of answers) {
        const key = a.section ?? 'Sin sección';
        const item = bySection.get(key) ?? { section: key, total: 0, points: 0 };
        item.total += 1;
        item.points += Number(a.score);
        bySection.set(key, item);
    }
    const sections = [...bySection.values()]
        .map((s) => ({ section: s.section, total: s.total, score: s.total ? Math.round((s.points / s.total) * 100) : 0 }))
        .sort((a, b) => a.score - b.score);
    const days = new Set(answers.map((a) => String(a.created_at).slice(0, 10)));
    let streak = 0;
    const cursor = new Date();
    for (;;) {
        const key = cursor.toISOString().slice(0, 10);
        if (!days.has(key))
            break;
        streak += 1;
        cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    res.json({
        summary: {
            examsTotal: exams.length,
            examsCompleted: completed.length,
            averageScore: avg,
            bestScore: completed.length ? Math.max(...completed.map((e) => Number(e.score))) : 0,
            answers: answers.length,
            correct: answers.filter((a) => a.verdict === 'correct').length,
            partial: answers.filter((a) => a.verdict === 'partial').length,
            incorrect: answers.filter((a) => a.verdict === 'incorrect').length,
            unclear: answers.filter((a) => a.verdict === 'unclear').length,
            documents: docs.n,
            documentChars: docs.chars,
            studyDays: days.size,
            streak,
        },
        sections,
        weakTopics: sections.filter((s) => s.total >= 2 && s.score < 70),
        recentExams: exams.slice(0, 8).map((e) => ({
            id: e.id,
            title: e.title,
            documentName: e.document_name,
            format: e.format,
            status: e.status,
            score: e.score,
            total: e.total,
            createdAt: e.created_at,
        })),
    });
}));
// ── Tutoría en grupo ─────────────────────────────────────────
// Varias personas comparten un documento y Hermes pregunta a cada una. Las
// preguntas se generan una sola vez y se guardan, de modo que todos ven lo
// mismo y ninguna respuesta se pierde al recargar la página.
function groupMember(sessionId, userId) {
    return db
        .prepare('SELECT * FROM hermes_group_members WHERE session_id = ? AND user_id = ?')
        .get(sessionId, userId);
}
function groupSessionRow(sessionId) {
    return db
        .prepare(`SELECT s.*, d.name AS document_name FROM hermes_group_sessions s
       JOIN ai_documents d ON d.id = s.document_id WHERE s.id = ?`)
        .get(sessionId);
}
function groupView(sessionId, viewerId) {
    const session = groupSessionRow(sessionId);
    if (!session)
        throw notFound('La tutoría en grupo no existe o fue eliminada.');
    if (!groupMember(sessionId, viewerId))
        throw notFound('No perteneces a esta tutoría en grupo.');
    const members = db
        .prepare(`SELECT m.user_id AS userId, m.role, m.joined_at AS joinedAt, u.name, u.avatar_url AS avatarUrl,
        (SELECT COUNT(*) FROM hermes_group_answers a
          WHERE a.session_id = m.session_id AND a.user_id = m.user_id) AS answered,
        (SELECT COALESCE(SUM(a.score), 0) FROM hermes_group_answers a
          WHERE a.session_id = m.session_id AND a.user_id = m.user_id) AS score
       FROM hermes_group_members m JOIN users u ON u.id = m.user_id
       WHERE m.session_id = ? ORDER BY m.joined_at`)
        .all(sessionId);
    const questionRows = db
        .prepare('SELECT * FROM hermes_group_questions WHERE session_id = ? ORDER BY position')
        .all(sessionId);
    const answerRows = db
        .prepare(`SELECT a.*, u.name AS user_name FROM hermes_group_answers a
       JOIN users u ON u.id = a.user_id WHERE a.session_id = ? ORDER BY a.created_at`)
        .all(sessionId);
    const byQuestion = new Map();
    for (const answer of answerRows) {
        const list = byQuestion.get(answer.question_id) ?? [];
        list.push({
            userId: answer.user_id,
            userName: answer.user_name,
            answerText: answer.answer_text,
            answerIndex: answer.answer_index,
            verdict: answer.verdict,
            score: answer.score,
            feedback: answer.feedback,
            createdAt: answer.created_at,
        });
        byQuestion.set(answer.question_id, list);
    }
    const total = questionRows.length;
    const questions = questionRows.map((row) => {
        const answers = byQuestion.get(row.id) ?? [];
        const mine = answers.find((answer) => answer.userId === viewerId) ?? null;
        // Las respuestas ajenas solo se revelan cuando la persona ya respondió esa
        // pregunta (o cuando la tutoría terminó). Así nadie copia la corrección.
        const reveal = Boolean(mine) || session.status === 'closed';
        return {
            ...publicQuestion(row),
            answers: reveal ? answers : [],
            mine,
            everyoneAnswered: members.length > 0 && answers.length >= members.length,
        };
    });
    return {
        session: {
            id: session.id,
            title: session.title,
            joinCode: session.join_code,
            documentId: session.document_id,
            documentName: session.document_name,
            status: session.status,
            ownerId: session.owner_id,
            viewerId,
            createdAt: session.created_at,
            closedAt: session.closed_at,
            total,
            answered: questionRows.filter((row) => (byQuestion.get(row.id) ?? []).some((a) => a.userId === viewerId)).length,
        },
        members,
        questions,
    };
}
hermesRouter.post('/groups', asyncHandler(async (req, res) => {
    const data = z
        .object({
        documentId: z.string().uuid(),
        title: z.string().trim().max(80).optional(),
        questionCount: z.number().int().min(3).max(12).default(5),
    })
        .parse(req.body ?? {});
    const doc = ownDocument(req.user.id, data.documentId);
    const chunks = documentChunks(doc.id, req.user.id);
    if (chunks.length === 0 || !doc.extracted) {
        throw badRequest('Este archivo no tiene texto legible para estudiar en grupo.');
    }
    const selected = selectChunks(chunks, '', 'all', data.questionCount);
    const generated = await generateQuestions({
        chunks: selected,
        documentId: doc.id,
        documentName: doc.name,
        count: data.questionCount,
        difficulty: 'intermedio',
        mode: 'repaso',
        types: ['open', 'definition', 'reasoning'],
    });
    if (generated.questions.length === 0) {
        throw badRequest('No hay suficiente contenido verificable para abrir la tutoría en grupo.');
    }
    const sessionId = uuid();
    let joinCode = '';
    for (let attempt = 0; attempt < 12; attempt += 1) {
        const candidate = uuid().replace(/-/g, '').slice(0, 6).toUpperCase();
        if (!db.prepare('SELECT 1 FROM hermes_group_sessions WHERE join_code = ?').get(candidate)) {
            joinCode = candidate;
            break;
        }
    }
    if (!joinCode)
        throw conflict('No se pudo generar un código de invitación. Inténtalo otra vez.');
    db.exec('BEGIN');
    try {
        db.prepare(`INSERT INTO hermes_group_sessions (id, owner_id, document_id, title, join_code)
       VALUES (?, ?, ?, ?, ?)`).run(sessionId, req.user.id, doc.id, data.title || `Tutoría · ${doc.name}`, joinCode);
        db.prepare("INSERT INTO hermes_group_members (session_id, user_id, role) VALUES (?, ?, 'host')").run(sessionId, req.user.id);
        const insert = db.prepare(`INSERT INTO hermes_group_questions (id, session_id, position, kind, prompt, options_json,
        correct_json, expected_text, explanation, source_text, page, section, chunk_index, citations_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        generated.questions.forEach((question, index) => {
            insert.run(uuid(), sessionId, index + 1, question.kind, question.prompt, JSON.stringify(question.options), JSON.stringify({ index: question.correctIndex }), question.expected, question.explanation, question.sourceText, question.page, question.section, question.chunkIndex, JSON.stringify(question.citations));
        });
        db.exec('COMMIT');
    }
    catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
    res.status(201).json(groupView(sessionId, req.user.id));
}));
hermesRouter.get('/groups', asyncHandler(async (req, res) => {
    const rows = db
        .prepare(`SELECT s.id, s.title, s.join_code AS joinCode, s.status, s.created_at AS createdAt,
        s.owner_id AS ownerId, d.name AS documentName,
        (SELECT COUNT(*) FROM hermes_group_members m WHERE m.session_id = s.id) AS members,
        (SELECT COUNT(*) FROM hermes_group_questions q WHERE q.session_id = s.id) AS total,
        (SELECT COUNT(*) FROM hermes_group_answers a
          WHERE a.session_id = s.id AND a.user_id = ?) AS answered
       FROM hermes_group_sessions s
       JOIN hermes_group_members m ON m.session_id = s.id AND m.user_id = ?
       JOIN ai_documents d ON d.id = s.document_id
       ORDER BY s.created_at DESC LIMIT 40`)
        .all(req.user.id, req.user.id);
    res.json({ groups: rows });
}));
hermesRouter.post('/groups/join', asyncHandler(async (req, res) => {
    const { code } = z.object({ code: z.string().trim().min(4).max(12) }).parse(req.body ?? {});
    const session = db
        .prepare('SELECT * FROM hermes_group_sessions WHERE UPPER(join_code) = UPPER(?)')
        .get(code);
    if (!session)
        throw notFound('No encontramos una tutoría con ese código.');
    if (session.status === 'closed')
        throw conflict('Esta tutoría en grupo ya terminó.');
    db.prepare(`INSERT INTO hermes_group_members (session_id, user_id, role) VALUES (?, ?, 'member')
     ON CONFLICT(session_id, user_id) DO NOTHING`).run(session.id, req.user.id);
    res.json({ id: session.id, view: groupView(session.id, req.user.id) });
}));
hermesRouter.get('/groups/:id', asyncHandler(async (req, res) => {
    res.json(groupView(req.params.id, req.user.id));
}));
hermesRouter.post('/groups/:id/answers', asyncHandler(async (req, res) => {
    const data = z
        .object({
        questionId: z.string().min(1).max(80),
        answerText: z.string().max(6000).default(''),
        answerIndex: z.number().int().min(0).max(5).nullable().optional(),
    })
        .parse(req.body ?? {});
    const userId = req.user.id;
    const session = groupSessionRow(req.params.id);
    if (!session)
        throw notFound('La tutoría en grupo no existe.');
    if (!groupMember(session.id, userId))
        throw notFound('No perteneces a esta tutoría en grupo.');
    if (session.status === 'closed')
        throw conflict('Esta tutoría en grupo ya terminó.');
    const row = db
        .prepare('SELECT * FROM hermes_group_questions WHERE id = ? AND session_id = ?')
        .get(data.questionId, session.id);
    if (!row)
        throw notFound('Pregunta no encontrada en esta tutoría.');
    if (db.prepare('SELECT 1 FROM hermes_group_answers WHERE question_id = ? AND user_id = ?').get(row.id, userId)) {
        throw conflict('Ya respondiste esta pregunta en la tutoría.');
    }
    if (!data.answerText.trim() && (data.answerIndex === null || data.answerIndex === undefined)) {
        throw badRequest('Escribe o dicta una respuesta antes de enviarla.');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22_000);
    let graded;
    try {
        graded = await gradeOpenAnswer({
            question: rowToQuestion(row),
            answerText: data.answerText,
            answerIndex: data.answerIndex ?? null,
            signal: controller.signal,
        });
    }
    finally {
        clearTimeout(timeout);
    }
    db.prepare(`INSERT INTO hermes_group_answers (id, session_id, question_id, user_id, answer_text, answer_index,
      verdict, score, feedback, missing_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid(), session.id, row.id, userId, data.answerText.trim(), data.answerIndex ?? null, graded.verdict, graded.score, graded.feedback, JSON.stringify(graded.missing));
    res.json({ recorded: true, graded, view: groupView(session.id, userId) });
}));
hermesRouter.post('/groups/:id/close', asyncHandler(async (req, res) => {
    const session = groupSessionRow(req.params.id);
    if (!session)
        throw notFound('La tutoría en grupo no existe.');
    if (session.owner_id !== req.user.id)
        throw conflict('Solo quien abrió la tutoría puede cerrarla.');
    db.prepare("UPDATE hermes_group_sessions SET status = 'closed', closed_at = datetime('now') WHERE id = ?")
        .run(session.id);
    res.json(groupView(session.id, req.user.id));
}));
//# sourceMappingURL=hermes.routes.js.map