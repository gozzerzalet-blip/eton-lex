import { Router } from 'express';
import { z } from 'zod';
import { db, uuid } from '../../db/index.js';
import { asyncHandler, badRequest, notFound } from '../../lib/http.js';

/**
 * Cursos: agrupan documentos por materia. Un archivo pertenece a un solo curso
 * y nunca se mezcla con los de otro, salvo que el estudiante lo mueva.
 */
export const coursesRouter = Router();

const nameSchema = z.object({ name: z.string().trim().min(1).max(80) });

function ownCourse(userId: string, id: string) {
  return db
    .prepare('SELECT id, name, created_at, updated_at FROM ai_courses WHERE id = ? AND user_id = ?')
    .get(id, userId) as { id: string; name: string; created_at: string; updated_at: string } | undefined;
}

coursesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM ai_documents d WHERE d.course_id = c.id) AS documents,
                (SELECT COUNT(*) FROM ai_documents d
                  WHERE d.course_id = c.id AND LENGTH(COALESCE(d.extracted,'')) > 0) AS ready
           FROM ai_courses c WHERE c.user_id = ? ORDER BY c.created_at ASC`,
      )
      .all(req.user!.id) as any[];
    res.json({
      courses: rows.map((c) => ({
        id: c.id,
        name: c.name,
        documents: Number(c.documents),
        ready: Number(c.ready),
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      })),
    });
  }),
);

coursesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name } = nameSchema.parse(req.body ?? {});
    const duplicate = db
      .prepare('SELECT id FROM ai_courses WHERE user_id = ? AND LOWER(name) = LOWER(?)')
      .get(req.user!.id, name);
    if (duplicate) throw badRequest('Ya tienes un curso con ese nombre.');
    const id = uuid();
    db.prepare('INSERT INTO ai_courses (id, user_id, name) VALUES (?, ?, ?)').run(id, req.user!.id, name);
    const course = ownCourse(req.user!.id, id)!;
    res.status(201).json({
      course: {
        id: course.id,
        name: course.name,
        documents: 0,
        ready: 0,
        createdAt: course.created_at,
        updatedAt: course.updated_at,
      },
    });
  }),
);

coursesRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { name } = nameSchema.parse(req.body ?? {});
    const course = ownCourse(req.user!.id, req.params.id);
    if (!course) throw notFound('Curso no encontrado.');
    const duplicate = db
      .prepare('SELECT id FROM ai_courses WHERE user_id = ? AND LOWER(name) = LOWER(?) AND id <> ?')
      .get(req.user!.id, name, course.id);
    if (duplicate) throw badRequest('Ya tienes un curso con ese nombre.');
    db.prepare("UPDATE ai_courses SET name = ?, updated_at = datetime('now') WHERE id = ?").run(name, course.id);
    res.json({ course: { ...course, name } });
  }),
);

coursesRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const course = ownCourse(req.user!.id, req.params.id);
    if (!course) throw notFound('Curso no encontrado.');
    // Los archivos no se borran: quedan sin curso para no perder material.
    db.prepare("UPDATE ai_documents SET course_id = NULL WHERE course_id = ? AND user_id = ?").run(
      course.id,
      req.user!.id,
    );
    db.prepare('DELETE FROM ai_courses WHERE id = ? AND user_id = ?').run(course.id, req.user!.id);
    res.json({ ok: true });
  }),
);
