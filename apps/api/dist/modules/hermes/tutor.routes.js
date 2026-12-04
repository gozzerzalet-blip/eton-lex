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
import { answerFor, completeFor, explainFor, skipFor, tutorState } from './tutor.js';
export const tutorRouter = Router();
const stepSchema = z.enum(['simple', 'legal', 'check', 'memory', 'reinforce', 'simpler', 'example']);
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
//# sourceMappingURL=tutor.routes.js.map