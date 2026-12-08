import { Router } from 'express';
import { db } from '../../db/index.js';
import { asyncHandler } from '../../lib/http.js';

/**
 * Perfil académico real. Todos los indicadores salen de las tablas del propio
 * usuario: exámenes, respuestas, tutorías, juegos y cursos. Nunca se mezclan
 * datos de otras cuentas ni se inventan puntuaciones.
 */
export const meRouter = Router();

type CourseStat = {
  id: string | null;
  name: string;
  documents: number;
  examsCompleted: number;
  averageScore: number | null;
  bestScore: number | null;
  answers: number;
  correctRate: number | null;
  tutorSections: number;
  tutorMastered: number;
  tutorPending: number;
  gamesCompleted: number;
  gameAccuracy: number | null;
  activities: number;
  lastActivity: string | null;
};

const scoreOf = (rows: any[], key = 'score') => {
  const values = rows.map((row) => Number(row[key])).filter((value) => Number.isFinite(value));
  if (values.length === 0) return null;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
};

meRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const user = db
      .prepare('SELECT name, email, avatar_url, created_at FROM users WHERE id = ?')
      .get(userId) as any;

    const courses = db
      .prepare('SELECT id, name FROM ai_courses WHERE user_id = ? ORDER BY created_at')
      .all(userId) as any[];
    const docs = db
      .prepare('SELECT id, name, course_id AS courseId, LENGTH(COALESCE(extracted, \'\')) AS chars FROM ai_documents WHERE user_id = ?')
      .all(userId) as any[];
    const exams = db
      .prepare(
        `SELECT id, title, score, status, format, created_at AS createdAt, completed_at AS completedAt, document_id AS documentId
           FROM hermes_exams WHERE user_id = ? ORDER BY created_at`,
      )
      .all(userId) as any[];
    const answers = db
      .prepare(
        `SELECT a.verdict, a.score, q.section, q.kind, a.created_at AS createdAt, e.document_id AS documentId
           FROM hermes_answers a
           JOIN hermes_exam_questions q ON q.id = a.question_id
           JOIN hermes_exams e ON e.id = q.exam_id
          WHERE a.user_id = ? ORDER BY a.created_at`,
      )
      .all(userId) as any[];
    const tutor = db
      .prepare(
        `SELECT document_id AS documentId, status, title, attempts, updated_at AS updatedAt
           FROM hermes_tutor_sections WHERE user_id = ?`,
      )
      .all(userId) as any[];
    const games = db
      .prepare(
        `SELECT id, type, score, total, completed_at AS completedAt, created_at AS createdAt, document_id AS documentId
           FROM hermes_games WHERE user_id = ? ORDER BY created_at`,
      )
      .all(userId) as any[];

    const docCourse = new Map<string, string | null>(docs.map((doc) => [doc.id, doc.courseId ?? null]));
    const courseNames = new Map<string, string>(courses.map((course) => [course.id, course.name]));

    const courseStats: CourseStat[] = [];
    const buildCourse = (id: string | null, name: string) => {
      const courseDocs = docs.filter((doc) => (doc.courseId ?? null) === id);
      const docIds = new Set(courseDocs.map((doc) => doc.id));
      const courseExams = exams.filter((exam) => id === null ? !docCourse.get(exam.documentId) : docIds.has(exam.documentId));
      const complete = courseExams.filter((exam) => exam.status === 'completed' && exam.score !== null);
      const courseAnswers = answers.filter((answer) => id === null ? !docCourse.get(answer.documentId) : docIds.has(answer.documentId));
      const courseTutor = tutor.filter((section) => id === null ? !docCourse.get(section.documentId) : docIds.has(section.documentId));
      const courseGames = games.filter((game) => id === null ? !docCourse.get(game.documentId) : docIds.has(game.documentId));
      const completedGames = courseGames.filter((game) => game.completedAt);
      const mastered = courseTutor.filter((section) => section.status === 'understood').length;
      const pending = courseTutor.filter((section) => ['pending', 'needs_review', 'skipped'].includes(section.status)).length;
      const correct = courseAnswers.filter((answer) => answer.verdict === 'correct').length;
      const gameScore = completedGames.reduce((sum, game) => sum + Number(game.score ?? 0), 0);
      const gameTotal = completedGames.reduce((sum, game) => sum + Number(game.total ?? 0), 0);
      const dates = [
        ...courseExams.map((exam) => exam.createdAt),
        ...courseAnswers.map((answer) => answer.createdAt),
        ...courseTutor.map((section) => section.updatedAt),
        ...courseGames.map((game) => game.createdAt),
      ].filter(Boolean).sort();
      return {
        id,
        name,
        documents: courseDocs.length,
        examsCompleted: complete.length,
        averageScore: scoreOf(complete),
        bestScore: complete.length ? Math.max(...complete.map((exam) => Number(exam.score))) : null,
        answers: courseAnswers.length,
        correctRate: courseAnswers.length ? Math.round((correct / courseAnswers.length) * 100) : null,
        tutorSections: courseTutor.length,
        tutorMastered: mastered,
        tutorPending: pending,
        gamesCompleted: completedGames.length,
        gameAccuracy: gameTotal ? Math.round((gameScore / gameTotal) * 100) : null,
        activities: complete.length + courseAnswers.length + mastered + completedGames.length,
        lastActivity: dates.length ? dates[dates.length - 1] : null,
      };
    };

    for (const course of courses) courseStats.push(buildCourse(course.id, course.name));
    const unassigned = buildCourse(null, 'Sin curso');
    if (unassigned.documents > 0 || unassigned.activities > 0) courseStats.push(unassigned);

    const completedExams = exams.filter((exam) => exam.status === 'completed' && exam.score !== null);
    const correct = answers.filter((answer) => answer.verdict === 'correct').length;
    const mastered = tutor.filter((section) => section.status === 'understood').length;
    const pending = tutor.filter((section) => ['pending', 'needs_review', 'skipped'].includes(section.status)).length;
    const completedGames = games.filter((game) => game.completedAt);
    const gameScore = completedGames.reduce((sum, game) => sum + Number(game.score ?? 0), 0);
    const gameTotal = completedGames.reduce((sum, game) => sum + Number(game.total ?? 0), 0);
    const activityDates = [
      ...answers.map((answer) => answer.createdAt),
      ...exams.map((exam) => exam.createdAt),
      ...tutor.map((section) => section.updatedAt),
      ...games.map((game) => game.createdAt),
    ]
      .filter(Boolean)
      .map((value) => String(value).slice(0, 10));
    const studyDays = new Set(activityDates).size;
    const daySet = new Set(activityDates);
    let streak = 0;
    const cursor = new Date();
    // Si hoy todavía no hay actividad, la racha sigue viva desde ayer.
    if (!daySet.has(cursor.toISOString().slice(0, 10))) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    for (;;) {
      const key = cursor.toISOString().slice(0, 10);
      if (!daySet.has(key)) break;
      streak += 1;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    // Evolución: exámenes terminados en orden cronológico.
    const evolution = completedExams.slice(-12).map((exam) => ({
      id: exam.id,
      date: exam.completedAt ?? exam.createdAt,
      score: Number(exam.score),
      documentName: docs.find((doc) => doc.id === exam.documentId)?.name ?? exam.title,
      format: exam.format,
    }));

    // Fortalezas y dificultades por sección real de los documentos.
    const bySection = new Map<string, { section: string; total: number; points: number; courseName: string }>();
    for (const answer of answers) {
      const section = String(answer.section ?? '').trim() || 'Sin sección';
      const courseName = courseNames.get(docCourse.get(answer.documentId) ?? '') ?? 'Sin curso';
      const key = `${courseName}::${section}`;
      const item = bySection.get(key) ?? { section, total: 0, points: 0, courseName };
      item.total += 1;
      item.points += Number(answer.score ?? 0);
      bySection.set(key, item);
    }
    const sectionStats = [...bySection.values()].map((item) => ({
      section: item.section,
      courseName: item.courseName,
      total: item.total,
      score: Math.round((item.points / item.total) * 100),
    }));
    const strengths = sectionStats.filter((item) => item.total >= 2 && item.score >= 80).sort((a, b) => b.score - a.score).slice(0, 5);
    const weaknesses = sectionStats.filter((item) => item.total >= 2 && item.score < 70).sort((a, b) => a.score - b.score).slice(0, 5);

    const withResults = courseStats.filter((course) => course.averageScore !== null && course.examsCompleted > 0);
    const withAnswers = courseStats.filter((course) => course.correctRate !== null && course.answers >= 3);
    const insights: string[] = [];
    if (withResults.length > 0) {
      const best = [...withResults].sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0))[0];
      insights.push(`Tu mejor promedio está en «${best.name}»: ${best.averageScore}% en ${best.examsCompleted} examen(es) terminado(s).`);
    }
    if (withAnswers.length > 0) {
      const weakest = [...withAnswers].sort((a, b) => (a.correctRate ?? 0) - (b.correctRate ?? 0))[0];
      if ((weakest.correctRate ?? 100) < 80) {
        insights.push(`En «${weakest.name}» conviene practicar más: ${weakest.correctRate}% de respuestas correctas en ${weakest.answers} intento(s).`);
      }
    }
    if (answers.length > 0) {
      insights.push(`Respuestas correctas globales: ${Math.round((correct / answers.length) * 100)}% (${correct} de ${answers.length}).`);
    }
    if (tutor.length > 0) {
      insights.push(`Tutoría: ${mastered} subtema(s) dominado(s) y ${pending} pendiente(s) de repasar.`);
    }
    if (completedGames.length > 0 && gameTotal > 0) {
      insights.push(`Juegos: ${completedGames.length} partida(s) terminada(s), con ${Math.round((gameScore / gameTotal) * 100)}% de acierto.`);
    }
    if (evolution.length >= 4) {
      const half = Math.floor(evolution.length / 2);
      const first = evolution.slice(0, half).reduce((sum, item) => sum + item.score, 0) / Math.max(half, 1);
      const last = evolution.slice(half).reduce((sum, item) => sum + item.score, 0) / Math.max(evolution.length - half, 1);
      const delta = Math.round(last - first);
      if (Math.abs(delta) >= 3) {
        insights.push(delta > 0 ? `Has mejorado ${delta} puntos entre tus primeros y últimos exámenes.` : `Tus últimos exámenes bajaron ${Math.abs(delta)} puntos: conviene repasar antes de avanzar.`);
      }
    }
    if (insights.length === 0) {
      insights.push('Todavía no hay resultados suficientes. Realiza una tutoría, un examen o un juego para ver estadísticas reales.');
    }

    const recentGames = completedGames.slice(-8).reverse().map((game) => ({
      id: game.id,
      type: game.type,
      score: Number(game.score),
      total: Number(game.total),
      percent: game.total ? Math.round((Number(game.score) / Number(game.total)) * 100) : 0,
      documentName: docs.find((doc) => doc.id === game.documentId)?.name ?? 'Documento',
      courseName: courseNames.get(docCourse.get(game.documentId) ?? '') ?? 'Sin curso',
      completedAt: game.completedAt,
    }));

    res.json({
      user: {
        name: user?.name ?? '',
        email: user?.email ?? '',
        avatarUrl: user?.avatar_url ?? null,
        memberSince: user?.created_at ?? null,
      },
      summary: {
        courses: courses.length,
        documents: docs.length,
        documentsWithText: docs.filter((doc) => Number(doc.chars) > 0).length,
        examsCompleted: completedExams.length,
        averageScore: scoreOf(completedExams),
        bestScore: completedExams.length ? Math.max(...completedExams.map((exam) => Number(exam.score))) : null,
        answers: answers.length,
        correctRate: answers.length ? Math.round((correct / answers.length) * 100) : null,
        tutorSections: tutor.length,
        tutorMastered: mastered,
        tutorPending: pending,
        gamesCompleted: completedGames.length,
        gameAccuracy: gameTotal ? Math.round((gameScore / gameTotal) * 100) : null,
        studyDays,
        streak,
        activities: completedExams.length + answers.length + mastered + completedGames.length,
      },
      courses: courseStats,
      evolution,
      strengths,
      weaknesses,
      insights,
      recentGames,
      recentExams: completedExams.slice(-8).reverse().map((exam) => ({
        id: exam.id,
        score: Number(exam.score),
        format: exam.format,
        documentName: docs.find((doc) => doc.id === exam.documentId)?.name ?? exam.title,
        courseName: courseNames.get(docCourse.get(exam.documentId) ?? '') ?? 'Sin curso',
        completedAt: exam.completedAt ?? exam.createdAt,
      })),
    });
  }),
);
