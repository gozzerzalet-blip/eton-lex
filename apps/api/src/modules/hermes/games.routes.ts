import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, badRequest } from '../../lib/http.js';
import { checkGame, gameHistory, GAME_TYPES, publicGame, startGame, type GameDifficulty, type GameType } from './games.js';

export const gamesRouter = Router();

const startSchema = z.object({
  documentId: z.string().uuid(),
  type: z.enum(['wordsearch', 'sudoku', 'quiz', 'crossword', 'whoami', 'mystery']),
  difficulty: z.enum(['facil', 'intermedio', 'dificil']).optional(),
});

const checkSchema = z.object({
  itemId: z.string().trim().max(40).optional(),
  text: z.string().max(4000).optional(),
  index: z.number().int().min(0).max(50).nullable().optional(),
  grid: z.array(z.array(z.number().int().min(0).max(3).nullable())).optional(),
  letters: z.array(z.array(z.string().max(2))).optional(),
});

gamesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ games: gameHistory(req.user!.id) });
  }),
);

gamesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = startSchema.parse(req.body ?? {});
    if (!GAME_TYPES.includes(data.type as GameType)) throw badRequest('Juego no reconocido.');
    const game = await startGame(
      req.user!.id,
      data.documentId,
      data.type as GameType,
      (data.difficulty ?? 'intermedio') as GameDifficulty,
    );
    res.status(201).json({ game });
  }),
);

gamesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ game: publicGame(req.user!.id, req.params.id) });
  }),
);

gamesRouter.post(
  '/:id/check',
  asyncHandler(async (req, res) => {
    const data = checkSchema.parse(req.body ?? {});
    const result = checkGame(req.user!.id, req.params.id, data);
    res.json(result);
  }),
);
