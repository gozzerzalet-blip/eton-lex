import { Router } from 'express';
import { asyncHandler } from '../../lib/http.js';
import { getAnalysis } from './analysis.js';
export const analysisRouter = Router();
analysisRouter.get('/:documentId', asyncHandler(async (req, res) => {
    const analysis = await getAnalysis(req.user.id, req.params.documentId);
    res.json({ analysis });
}));
analysisRouter.get('/:documentId/outline', asyncHandler(async (req, res) => {
    const analysis = await getAnalysis(req.user.id, req.params.documentId);
    res.json({
        document: { id: analysis.documentId, name: analysis.documentName },
        outline: analysis.outline,
        generatedBy: analysis.generatedBy,
        updatedAt: analysis.updatedAt,
    });
}));
analysisRouter.post('/:documentId/refresh', asyncHandler(async (req, res) => {
    const analysis = await getAnalysis(req.user.id, req.params.documentId, { force: true });
    res.json({ analysis });
}));
//# sourceMappingURL=analysis.routes.js.map