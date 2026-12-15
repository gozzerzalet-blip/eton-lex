/**
 * Rutas de la tutoría guiada de Hermes.
 * Se montan dentro de `/api/hermes/tutor` y heredan la sesión autenticada.
 *
 * El recorrido de cada apartado es siempre el mismo:
 * explicación simple → explicación jurídica → preguntas de comprensión →
 * fijación para el examen. Cada paso se guarda, así que se puede continuar
 * después exactamente donde quedó.
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, notFound } from '../../lib/http.js';
import { answerFor, completeFor, explainFor, regenerateQuestionsFor, skipFor, skipQuestionFor, tutorState } from './tutor.js';
import { answerFinalExam, createFinalExam, finalExamResult, finalExamState, finishFinalExam, } from './final-exam.js';
export const tutorRouter = Router();
const stepSchema = z.enum(['simple', 'legal', 'practice', 'check', 'memory', 'reinforce', 'simpler', 'example']);
tutorRouter.get('/:documentId', asyncHandler(async (req, res) => {
    const state = tutorState(req.user.id, req.params.documentId);
    if (!state)
        throw notFound('Documento no encontrado.');
    res.json(state);
}));
tutorRouter.post('/:documentId/explain', asyncHandler(async (req, res) => {
    const body = z
        .object({
        sectionId: z.string().trim().max(80).optional(),
        step: stepSchema.optional(),
        // Compatibilidad con el cliente anterior.
        simpler: z.boolean().optional(),
        example: z.boolean().optional(),
    })
        .parse(req.body ?? {});
    const step = body.step ?? (body.example ? 'example' : body.simpler ? 'simpler' : undefined);
    const result = await explainFor(req.user.id, req.params.documentId, {
        sectionId: body.sectionId,
        step,
    });
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
tutorRouter.post('/:documentId/questions', asyncHandler(async (req, res) => {
    const { sectionId } = z
        .object({ sectionId: z.string().trim().max(80).optional() })
        .parse(req.body ?? {});
    const result = await regenerateQuestionsFor(req.user.id, req.params.documentId, sectionId);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
tutorRouter.post('/:documentId/answer', asyncHandler(async (req, res) => {
    const { text } = z.object({ text: z.string().trim().min(1).max(6000) }).parse(req.body);
    const result = await answerFor(req.user.id, req.params.documentId, text);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
tutorRouter.post('/:documentId/complete', asyncHandler(async (req, res) => {
    const { sectionId } = z
        .object({ sectionId: z.string().trim().max(80).optional() })
        .parse(req.body ?? {});
    const result = completeFor(req.user.id, req.params.documentId, sectionId);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
tutorRouter.post('/:documentId/skip', asyncHandler(async (req, res) => {
    const { sectionId } = z
        .object({ sectionId: z.string().trim().max(80).optional() })
        .parse(req.body ?? {});
    const result = skipFor(req.user.id, req.params.documentId, sectionId);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
tutorRouter.post('/:documentId/skip-question', asyncHandler(async (req, res) => {
    const { sectionId } = z
        .object({ sectionId: z.string().trim().max(80).optional() })
        .parse(req.body ?? {});
    const result = skipQuestionFor(req.user.id, req.params.documentId, sectionId);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
// ── Examen final del documento ───────────────────────────────
tutorRouter.get('/:documentId/final-exam', asyncHandler(async (req, res) => {
    const result = finalExamState(req.user.id, req.params.documentId);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
tutorRouter.post('/:documentId/final-exam', asyncHandler(async (req, res) => {
    const result = await createFinalExam(req.user.id, req.params.documentId);
    if (result.status === 'not_found')
        throw notFound('Documento no encontrado.');
    if (result.status === 'empty') {
        res.status(422).json({
            error: 'FINAL_EXAM_EMPTY',
            message: 'No hay suficiente texto verificable para construir el examen final de este documento.',
        });
        return;
    }
    if (result.status === 'ai_unavailable') {
        res.status(502).json({
            error: 'AI_UNAVAILABLE',
            message: result.note ??
                'La IA no respondió, así que Hermes no creó el examen final con preguntas de plantilla. Revisa la clave y el saldo del proveedor en Suga.',
        });
        return;
    }
    if (result.status === 'locked') {
        res.json({ locked: true, remaining: result.remaining });
        return;
    }
    res.status(201).json({ locked: false, ...result.view });
}));
tutorRouter.post('/:documentId/final-exam/answer', asyncHandler(async (req, res) => {
    const data = z
        .object({
        questionId: z.string().uuid(),
        answerText: z.string().max(6000).default(''),
        answerIndex: z.number().int().min(0).max(5).nullable().optional(),
    })
        .parse(req.body ?? {});
    const result = await answerFinalExam(req.user.id, req.params.documentId, data);
    if (result.status === 'not_found')
        throw notFound('Pregunta o documento no encontrado.');
    if (result.status === 'not_running')
        throw notFound('No hay un examen final en curso.');
    if (result.status === 'empty_answer') {
        res.status(400).json({ error: 'EMPTY_ANSWER', message: 'Escribe una respuesta antes de continuar.' });
        return;
    }
    res.json(result);
}));
tutorRouter.post('/:documentId/final-exam/finish', asyncHandler(async (req, res) => {
    const result = finishFinalExam(req.user.id, req.params.documentId);
    if (result.status === 'not_found')
        throw notFound('Documento no encontrado.');
    if (result.status === 'not_running')
        throw notFound('No hay un examen final para este documento.');
    if (result.status === 'unfinished') {
        res.status(409).json({
            error: 'FINAL_EXAM_UNFINISHED',
            message: 'Todavía quedan preguntas sin responder.',
            pending: result.pending,
        });
        return;
    }
    res.json(result.result);
}));
tutorRouter.get('/:documentId/final-exam/result', asyncHandler(async (req, res) => {
    const result = finalExamResult(req.user.id, req.params.documentId);
    if (result.status === 'not_found')
        throw notFound('Documento no encontrado.');
    if (result.status === 'not_running')
        throw notFound('No hay un examen final para este documento.');
    res.json(result.result);
}));
//# sourceMappingURL=tutor.routes.js.map