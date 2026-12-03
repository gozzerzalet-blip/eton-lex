/**
 * Rutas de la tutoría guiada de Hermes.
 * Se montan dentro de `/api/hermes/tutor` y heredan la sesión autenticada.
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, notFound } from '../../lib/http.js';
import { answerFor, explainFor, skipFor, tutorState } from './tutor.js';
export const tutorRouter = Router();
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
        simpler: z.boolean().optional(),
        example: z.boolean().optional(),
    })
        .parse(req.body ?? {});
    const result = await explainFor(req.user.id, req.params.documentId, body);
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
tutorRouter.post('/:documentId/skip', asyncHandler(async (req, res) => {
    const { sectionId } = z
        .object({ sectionId: z.string().trim().max(80).optional() })
        .parse(req.body ?? {});
    const result = skipFor(req.user.id, req.params.documentId, sectionId);
    if (!result)
        throw notFound('Documento no encontrado.');
    res.json(result);
}));
//# sourceMappingURL=tutor.routes.js.map