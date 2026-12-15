/**
 * Tipos y llamadas reales de Hermes.
 * Nada de datos de demostración: todo viene de /api/hermes y, por tanto, de
 * los documentos que el estudiante subió.
 */
import { api } from './api';

export type HermesVerdict = 'correct' | 'partial' | 'incorrect' | 'unclear';
export type HermesGlassesShape = 'round' | 'square' | 'oval' | 'rectangle';
export type HermesGlassesThickness = 'thin' | 'medium' | 'thick';
export type HermesAccessory = 'none' | 'cap' | 'headphones' | 'star';
export type HermesStudyMode =
  | 'socratico'
  | 'examen'
  | 'repaso'
  | 'memorizacion'
  | 'profesor'
  | 'dificil'
  | 'aleatorio';

export type HermesProfile = {
  glassesShape: HermesGlassesShape;
  glassesColor: string;
  glassesThickness: HermesGlassesThickness;
  accessory: HermesAccessory;
  voiceUri: string | null;
  voiceRate: number;
  voicePitch: number;
  voiceLang: string;
  updatedAt: string;
};

export type HermesVoiceStatus = {
  configured: boolean;
  provider: 'elevenlabs' | 'openai' | 'xtts' | 'none';
  engine: 'neural' | 'browser';
  technique: 'instant-clone' | 'zero-shot-clone' | 'generic-voice' | 'none';
  providerLabel: string;
  model: string;
  maxChars: number;
  cloned: boolean;
  exactVoice: boolean;
  approximate: boolean;
  referenceHash: string | null;
  referenceBytes: number;
  sampleAvailable: boolean;
  sampleUrl: string;
  reason: string;
};

export type HermesDocument = {
  id: string;
  name: string;
  mime: string;
  size: number;
  pages: number | null;
  chars: number;
  chunks: number;
  courseId: string | null;
  courseName: string | null;
  createdAt: string;
  status: 'ready' | 'empty';
  format: string;
};

export type HermesCourse = {
  id: string;
  name: string;
  documents: number;
  ready: number;
  createdAt: string;
  updatedAt: string;
};

export type HermesCitation = {
  ref: string;
  label: string;
  kind: 'userdoc' | 'web';
  url: string | null;
  documentId: string;
  documentName: string;
  page: number | null;
  section: string | null;
  chunkIndex: number;
  official?: boolean | null;
  publishedAt?: string | null;
};

export type HermesQuestionKind =
  | 'multiple'
  | 'truefalse'
  | 'cloze'
  | 'open'
  | 'definition'
  | 'reasoning'
  | 'match';

export type HermesPublicQuestion = {
  id: string;
  position: number;
  kind: HermesQuestionKind;
  prompt: string;
  options: string[];
  page: number | null;
  section: string | null;
  sourceLabel: string | null;
  citations: HermesCitation[];
};

export type HermesGroupAnswer = {
  userId: string;
  userName: string;
  answerText: string;
  answerIndex: number | null;
  verdict: HermesVerdict;
  score: number;
  feedback: string;
  createdAt: string;
};

export type HermesGroupQuestion = HermesPublicQuestion & {
  answers: HermesGroupAnswer[];
  mine: HermesGroupAnswer | null;
  everyoneAnswered: boolean;
};

export type HermesGroupMember = {
  userId: string;
  role: 'host' | 'member';
  joinedAt: string;
  name: string;
  avatarUrl: string | null;
  answered: number;
  score: number;
};

export type HermesGroupView = {
  session: {
    id: string;
    title: string;
    joinCode: string;
    documentId: string;
    documentName: string;
    status: 'open' | 'closed';
    ownerId: string;
    viewerId: string;
    createdAt: string;
    closedAt: string | null;
    total: number;
    answered: number;
  };
  members: HermesGroupMember[];
  questions: HermesGroupQuestion[];
};

export type HermesGroupListItem = {
  id: string;
  title: string;
  joinCode: string;
  status: 'open' | 'closed';
  createdAt: string;
  ownerId: string;
  documentName: string;
  members: number;
  total: number;
  answered: number;
};

export type HermesProgressSummary = {
  total: number;
  answered: number;
  correct: number;
  partial: number;
  incorrect: number;
  unclear: number;
  pending: number;
  score: number;
};

export type HermesExam = {
  id: string;
  documentId: string;
  documentName: string | null;
  documentPages: number | null;
  title: string;
  format: 'written' | 'oral';
  studyMode: HermesStudyMode;
  difficulty: 'facil' | 'intermedio' | 'dificil';
  questionCount: number;
  status: 'active' | 'completed';
  score: number | null;
  generatedBy: 'ai' | 'fallback';
  note: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type HermesExamView = {
  exam: HermesExam;
  progress: HermesProgressSummary;
  next: HermesPublicQuestion | null;
  note?: string | null;
  generatedBy?: 'ai' | 'fallback';
};

export type HermesAllQuestions = {
  exam: {
    id: string;
    title: string;
    format: 'written' | 'oral';
    studyMode: HermesStudyMode;
    difficulty: 'facil' | 'intermedio' | 'dificil';
    status: 'active' | 'completed';
    documentName: string | null;
  };
  progress: HermesProgressSummary;
  questions: Array<
    HermesPublicQuestion & {
      saved: { answerText: string; answerIndex: number | null; verdict: HermesVerdict } | null;
    }
  >;
};

export type HermesExamListItem = {
  id: string;
  title: string;
  documentId: string;
  documentName: string;
  format: 'written' | 'oral';
  studyMode: HermesStudyMode;
  difficulty: 'facil' | 'intermedio' | 'dificil';
  questionCount: number;
  status: 'active' | 'completed';
  score: number | null;
  total: number;
  answered: number;
  createdAt: string;
  completedAt: string | null;
};

export type HermesResultQuestion = {
  id: string;
  position: number;
  kind: HermesQuestionKind;
  prompt: string;
  options: string[];
  correctIndex: number | null;
  expected: string;
  explanation: string;
  sourceText: string;
  page: number | null;
  section: string | null;
  citations: HermesCitation[];
  answerText: string | null;
  answerIndex: number | null;
  verdict: HermesVerdict | null;
  score: number | null;
  feedback: string | null;
  missing: string[];
};

export type HermesResult = HermesExamView & {
  questions: HermesResultQuestion[];
  weakTopics: Array<{ section: string; score: number; total: number }>;
};

export type HermesAnswerResponse = {
  recorded: boolean;
  unclear?: boolean;
  message?: string;
  verdict?: HermesVerdict | null;
  score?: number | null;
  feedback?: string | null;
  missing?: string[];
  expected?: string | null;
  sourceText?: string | null;
  page?: number | null;
  section?: string | null;
  citations?: HermesCitation[];
  progress: HermesProgressSummary;
  next: HermesPublicQuestion | null;
  finished: boolean;
};

export type HermesChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: HermesCitation[];
  createdAt: string;
};

/** Cobertura del tema en el chat: ideas del documento ya preguntadas. */
export type HermesChatCoverage = {
  total: number;
  asked: number;
  remaining: number;
  next: string | null;
};

export type HermesProgress = {
  summary: {
    examsTotal: number;
    examsCompleted: number;
    averageScore: number;
    bestScore: number;
    answers: number;
    correct: number;
    partial: number;
    incorrect: number;
    unclear: number;
    documents: number;
    documentChars: number;
    studyDays: number;
    streak: number;
  };
  sections: Array<{ section: string; total: number; score: number }>;
  weakTopics: Array<{ section: string; total: number; score: number }>;
  recentExams: Array<{
    id: string;
    title: string;
    documentName: string;
    format: 'written' | 'oral';
    status: 'active' | 'completed';
    score: number | null;
    total: number;
    createdAt: string;
  }>;
};

export type HermesConcept = {
  id: string;
  term: string;
  definition: string;
  category: string;
  page: number | null;
  quote: string;
};

export type HermesOutlineNode = {
  id: string;
  title: string;
  summary: string;
  page: number | null;
  children: HermesOutlineNode[];
};

export type HermesAnalysis = {
  documentId: string;
  documentName: string;
  concepts: HermesConcept[];
  outline: HermesOutlineNode;
  generatedBy: 'ai' | 'fallback';
  updatedAt: string;
};

export type HermesGameType = 'wordsearch' | 'sudoku' | 'quiz' | 'crossword' | 'whoami' | 'mystery';
export type HermesGameDifficulty = 'facil' | 'intermedio' | 'dificil';

export type HermesGameProgress = {
  answered: number;
  total: number;
  score: number;
  percent: number;
  completed: boolean;
};

export type HermesGameQuestion = {
  id: string;
  kind?: HermesQuestionKind;
  prompt: string;
  options: string[];
  page: number | null;
  section?: string | null;
  citations: HermesCitation[];
};

export type HermesGameWord = {
  id: string;
  display: string;
  guess: string;
  question: string;
  options?: string[];
  page: number | null;
};

export type HermesGamePayload =
  | {
      kind: 'wordsearch';
      size: number;
      grid: string[][];
      words: HermesGameWord[];
      note: string;
    }
  | {
      kind: 'sudoku';
      size: number;
      givens: Array<Array<number | null>>;
      symbols: Array<{ key: number; label: string; term: string; definition: string; page: number | null }>;
      note: string;
    }
  | {
      kind: 'quiz';
      questions: HermesGameQuestion[];
      generatedBy: 'ai' | 'fallback';
    }
  | {
      kind: 'crossword';
      rows: number;
      cols: number;
      cells: Array<Array<{ number: number | null } | null>>;
      entries: Array<{
        id: string;
        number: number;
        direction: 'across' | 'down';
        clue: string;
        length: number;
        row: number;
        col: number;
      }>;
      note: string;
    }
  | {
      kind: 'whoami';
      questions: HermesGameQuestion[];
    }
  | {
      kind: 'mystery';
      cases: HermesGameQuestion[];
    };

export type HermesGame = {
  id: string;
  type: HermesGameType;
  document: { id: string; name: string; courseId: string | null; courseName: string | null };
  payload: HermesGamePayload;
  progress: HermesGameProgress;
  results: Record<string, { score: number; verdict: HermesVerdict; feedback: string }>;
  createdAt: string;
  completedAt: string | null;
};

export type HermesGameCheck = {
  verdict: HermesVerdict;
  score: number;
  feedback: string;
  expected: string | null;
  explanation: string | null;
  progress: HermesGameProgress;
};

export type HermesGameHistoryItem = {
  id: string;
  type: HermesGameType;
  score: number;
  total: number;
  percent: number;
  completed: boolean;
  documentName: string;
  courseId: string | null;
  courseName: string | null;
  completedAt: string | null;
  createdAt: string;
};

export type HermesProfileOverview = {
  user: { name: string; email: string; avatarUrl: string | null; memberSince: string | null };
  summary: {
    courses: number;
    documents: number;
    documentsWithText: number;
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
    studyDays: number;
    streak: number;
    activities: number;
  };
  courses: Array<{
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
  }>;
  evolution: Array<{ id: string; date: string; score: number; documentName: string; format: 'written' | 'oral' }>;
  strengths: Array<{ section: string; courseName: string; total: number; score: number }>;
  weaknesses: Array<{ section: string; courseName: string; total: number; score: number }>;
  insights: string[];
  recentGames: Array<{
    id: string;
    type: HermesGameType;
    score: number;
    total: number;
    percent: number;
    documentName: string;
    courseName: string;
    completedAt: string | null;
  }>;
  recentExams: Array<{
    id: string;
    score: number;
    format: 'written' | 'oral';
    documentName: string;
    courseName: string;
    completedAt: string | null;
  }>;
};

export type HermesReminderStatus = {
  reminder: {
    enabled: boolean;
    hour: number;
    minute: number;
    timezone: string;
    lastSentOn: string | null;
  };
  push: {
    devices: number;
    available: boolean;
  };
  publicKey: string;
};

export type HermesPushSubscriptionJSON = {
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
};

export const hermes = {
  profile: () => api<{ profile: HermesProfile }>('/hermes/profile'),
  saveProfile: (patch: Partial<HermesProfile>) =>
    api<{ profile: HermesProfile }>('/hermes/profile', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  voiceStatus: () => api<HermesVoiceStatus>('/hermes/tts/status'),
  voiceSample: () => api<Response>('/hermes/tts/sample', {}, { raw: true }),

  reminder: () => api<HermesReminderStatus>('/hermes/reminders'),
  saveReminder: (patch: { enabled?: boolean; hour?: number; minute?: number; timezone?: string }) =>
    api<HermesReminderStatus>('/hermes/reminders', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  subscribeReminder: (subscription: HermesPushSubscriptionJSON) =>
    api<{ ok: true; devices: number }>('/hermes/reminders/subscribe', {
      method: 'POST',
      body: JSON.stringify(subscription),
    }),
  unsubscribeReminder: (endpoint?: string) =>
    api<{ ok: true; devices: number }>('/hermes/reminders/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),
  testReminder: () =>
    api<{
      ok: true;
      pushSent: number;
      pushFailed: number;
      content: { title: string; body: string; url: string; tag: string };
    }>('/hermes/reminders/test', { method: 'POST' }),

  courses: () => api<{ courses: HermesCourse[] }>('/hermes/courses'),
  createCourse: (name: string) =>
    api<{ course: HermesCourse }>('/hermes/courses', { method: 'POST', body: JSON.stringify({ name }) }),
  renameCourse: (id: string, name: string) =>
    api<{ ok: true; name: string }>(`/hermes/courses/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  removeCourse: (id: string) => api<{ ok: true }>(`/hermes/courses/${id}`, { method: 'DELETE' }),

  documents: (courseId?: string | null) =>
    api<{ documents: HermesDocument[] }>(
      `/hermes/documents${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ''}`,
    ),
  upload: (files: File[], courseId?: string | null) => {
    const body = new FormData();
    files.forEach((file) => body.append('files', file));
    if (courseId) body.append('courseId', courseId);
    return api<{ documents: Array<Partial<HermesDocument> & { note?: string; error?: string }> }>(
      '/hermes/documents',
      { method: 'POST', body },
    );
  },
  moveDocument: (id: string, courseId: string | null) =>
    api<{ ok: true; courseId: string | null }>(`/hermes/documents/${id}/course`, {
      method: 'PATCH',
      body: JSON.stringify({ courseId }),
    }),
  preview: (id: string) =>
    api<{
      document: HermesDocument & { ocrNote: string | null };
      preview: string;
      truncated: boolean;
      chunks: Array<{ id: string; index: number; page: number | null; section: string | null; chars: number; excerpt: string }>;
      totalChunks: number;
    }>(`/hermes/documents/${id}/preview`),
  removeDocument: (id: string) => api<{ ok: true }>(`/hermes/documents/${id}`, { method: 'DELETE' }),

  exams: () => api<{ exams: HermesExamListItem[] }>('/hermes/exams'),
  exam: (id: string) => api<HermesExamView>(`/hermes/exams/${id}`),
  questions: (id: string) => api<HermesAllQuestions>(`/hermes/exams/${id}/questions`),
  result: (id: string) => api<HermesResult>(`/hermes/exams/${id}/result`),
  createExam: (input: {
    documentId: string;
    format: 'written' | 'oral';
    studyMode: HermesStudyMode;
    difficulty: 'facil' | 'intermedio' | 'dificil';
    questionCount: number;
    types: HermesQuestionKind[];
    section?: string;
    scope?: 'all' | 'random';
  }) => api<HermesExamView>('/hermes/exams', { method: 'POST', body: JSON.stringify(input) }),
  answer: (
    id: string,
    input: {
      questionId: string;
      answerText?: string;
      answerIndex?: number | null;
      unclear?: boolean;
      transcriptConfidence?: number | null;
    },
  ) =>
    api<HermesAnswerResponse>(`/hermes/exams/${id}/answers`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  finish: (id: string) => api<HermesResult>(`/hermes/exams/${id}/finish`, { method: 'POST' }),
  groups: () => api<{ groups: HermesGroupListItem[] }>('/hermes/groups'),
  createGroup: (input: { documentId: string; title?: string; questionCount: number }) =>
    api<HermesGroupView>('/hermes/groups', { method: 'POST', body: JSON.stringify(input) }),
  joinGroup: (code: string) =>
    api<{ id: string; view: HermesGroupView }>('/hermes/groups/join', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  group: (id: string) => api<HermesGroupView>(`/hermes/groups/${id}`),
  answerGroup: (
    id: string,
    input: { questionId: string; answerText: string; answerIndex?: number | null },
  ) =>
    api<{ recorded: true; graded: { verdict: HermesVerdict; score: number; feedback: string; missing: string[] }; view: HermesGroupView }>(
      `/hermes/groups/${id}/answers`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  closeGroup: (id: string) => api<HermesGroupView>(`/hermes/groups/${id}/close`, { method: 'POST' }),
  skipQuestion: (id: string, questionId: string) =>
    api<{
      skipped: true;
      progress: HermesProgressSummary;
      next: HermesPublicQuestion | null;
      finished: boolean;
    }>(`/hermes/exams/${id}/skip`, {
      method: 'POST',
      body: JSON.stringify({ questionId }),
    }),
  practiceFailed: (id: string) =>
    api<HermesExamView>(`/hermes/exams/${id}/practice-failed`, { method: 'POST' }),
  removeExam: (id: string) => api<{ ok: true }>(`/hermes/exams/${id}`, { method: 'DELETE' }),

  chat: (input: { message: string; documentId?: string | null }) =>
    api<{
      answer: string;
      citations: HermesCitation[];
      fallback: boolean;
      noInfo: boolean;
      documentId: string | null;
      coverage?: HermesChatCoverage | null;
    }>('/hermes/chat', { method: 'POST', body: JSON.stringify(input) }),
  coverage: (documentId: string) =>
    api<{ coverage: HermesChatCoverage | null }>(
      `/hermes/chat/coverage?documentId=${encodeURIComponent(documentId)}`,
    ),
  history: (documentId?: string | null) =>
    api<{ messages: HermesChatMessage[] }>(
      `/hermes/chat/history${documentId ? `?documentId=${encodeURIComponent(documentId)}` : ''}`,
    ),
  analysis: (documentId: string) =>
    api<{ analysis: HermesAnalysis }>(`/hermes/analysis/${documentId}`),
  refreshAnalysis: (documentId: string) =>
    api<{ analysis: HermesAnalysis }>(`/hermes/analysis/${documentId}/refresh`, { method: 'POST' }),
  startGame: (documentId: string, type: HermesGameType, difficulty?: HermesGameDifficulty) =>
    api<{ game: HermesGame }>('/hermes/games', {
      method: 'POST',
      body: JSON.stringify({ documentId, type, difficulty }),
    }),
  game: (id: string) => api<{ game: HermesGame }>(`/hermes/games/${id}`),
  checkGame: (
    id: string,
    input: {
      itemId?: string;
      text?: string;
      index?: number | null;
      grid?: Array<Array<number | null>>;
      letters?: string[][];
    },
  ) => api<HermesGameCheck>(`/hermes/games/${id}/check`, { method: 'POST', body: JSON.stringify(input) }),
  games: () => api<{ games: HermesGameHistoryItem[] }>('/hermes/games'),
  profileOverview: () => api<HermesProfileOverview>('/hermes/me/overview'),
  removeAvatar: () => api<{ ok: true; avatarUrl: null }>('/users/me/avatar', { method: 'DELETE' }),
  progress: () => api<HermesProgress>('/hermes/progress'),
};

export const MODE_INFO: Record<HermesStudyMode, { label: string; description: string }> = {
  socratico: {
    label: 'Socrático',
    description: 'Hermes pregunta y te guía con preguntas hasta que llegas tú a la respuesta.',
  },
  examen: {
    label: 'Examen',
    description: 'Corrección guardada y revelada al final, como en una evaluación real.',
  },
  repaso: {
    label: 'Repaso',
    description: 'Preguntas variadas con corrección inmediata y cita de la página.',
  },
  memorizacion: {
    label: 'Memorización',
    description: 'Definiciones, completar frases y verdadero/falso sobre el texto exacto.',
  },
  profesor: {
    label: 'Profesor',
    description: 'Hermes explica el documento y luego comprueba si lo entendiste.',
  },
  dificil: {
    label: 'Difícil',
    description: 'Razonamiento y preguntas abiertas que exigen relacionar ideas.',
  },
  aleatorio: {
    label: 'Aleatorio',
    description: 'Mezcla todos los tipos de pregunta del documento.',
  },
};

export const KIND_LABEL: Record<HermesQuestionKind, string> = {
  multiple: 'Opción múltiple',
  truefalse: 'Verdadero o falso',
  cloze: 'Completar',
  open: 'Respuesta abierta',
  definition: 'Definición',
  reasoning: 'Razonamiento',
  match: 'Relacionar',
};

export const VERDICT_INFO: Record<HermesVerdict, { label: string; tone: string }> = {
  correct: { label: 'Correcto', tone: 'text-emerald-700 dark:text-emerald-400' },
  partial: { label: 'Parcial', tone: 'text-amber-700 dark:text-amber-400' },
  incorrect: { label: 'Incorrecto', tone: 'text-rose-700 dark:text-rose-400' },
  unclear: { label: 'No se entendió', tone: 'text-sky-700 dark:text-sky-400' },
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type HermesTutorStatus = 'pending' | 'evaluating' | 'understood' | 'needs_review' | 'skipped';

/** Orden obligatorio de la tutoría: entender → jurídico → comprobar → memorizar. */
export type HermesTutorStage = 'simple' | 'legal' | 'practice' | 'check' | 'memory';
export type HermesExplainStep = HermesTutorStage | 'reinforce' | 'simpler' | 'example';

export type HermesTutorSection = {
  id: string;
  position: number;
  title: string;
  page: number | null;
  status: HermesTutorStatus;
  stage: HermesTutorStage;
  attempts: number;
  chars: number;
  question: string | null;
};

export type HermesTutorState = {
  document: { id: string; name: string; pages: number | null };
  sections: HermesTutorSection[];
  current: {
    id: string;
    position: number;
    title: string;
    page: number | null;
    status: HermesTutorStatus;
    stage: HermesTutorStage;
    attempts: number;
    simple: string | null;
    legal: string | null;
    practice: string | null;
    question: string | null;
    checkIndex: number;
    checkTotal: number;
    checkAttempts: number;
    keywords: string[];
    memory: string | null;
    verdict: string | null;
  } | null;
  progress: { total: number; understood: number; taught: number; percent: number; covered: number };
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    kind: string;
    content: string;
    section_id: string | null;
    created_at: string;
  }>;
  finished: boolean;
  weak: Array<{
    id: string;
    position: number;
    title: string;
    page: number | null;
    status: HermesTutorStatus;
    stage: HermesTutorStage;
  }>;
};

export type HermesTutorExplain =
  | {
      done: false;
      stage: HermesTutorStage;
      section: { id: string; title: string; page: number | null; position: number };
      simple?: string;
      legal?: string;
      practice?: string;
      question?: string;
      checkIndex?: number;
      checkTotal?: number;
      memory?: string;
      keywords?: string[];
      fallback?: boolean;
      /** Causa real cuando el lote es local porque la IA no respondió. */
      aiNote?: string | null;
      state: HermesTutorState;
    }
  | { done: true; state: HermesTutorState };

export type HermesTutorAnswer =
  | {
      done: false;
      verdict: HermesVerdict;
      score: number;
      feedback: string;
      missing: string[];
      stage: HermesTutorStage;
      reteach?: string | null;
      question?: string;
      checkIndex?: number;
      checkTotal?: number;
      memory?: string;
      keywords?: string[];
      section: { id: string; title: string; position: number; status: HermesTutorStatus };
      next: HermesTutorSection | null;
      state: HermesTutorState;
    }
  | { done: true; state: HermesTutorState };

export type HermesTutorComplete =
  | {
      done: false;
      completed: { id: string; title: string; position: number };
      next: { id: string; title: string; position: number; status: HermesTutorStatus } | null;
      state: HermesTutorState;
    }
  | { done: true; state: HermesTutorState };

export type HermesFinalExamQuestion = {
  id: string;
  position: number;
  kind: HermesQuestionKind;
  prompt: string;
  options: string[];
  page: number | null;
  section: string | null;
};

export type HermesFinalExamProgress = {
  total: number;
  answered: number;
  correct: number;
  partial: number;
  incorrect: number;
  unclear: number;
  pending: number;
  percentage: number;
  /** Nota sobre 20, con un decimal. */
  grade: number;
};

export type HermesFinalExamView = {
  exam: {
    id: string;
    documentId: string;
    documentName: string;
    title: string;
    status: 'active' | 'completed';
    questionCount: number;
    score: number | null;
    createdAt: string;
    completedAt: string | null;
  };
  progress: HermesFinalExamProgress;
  next: HermesFinalExamQuestion | null;
};

export type HermesFinalExamResult = {
  exam: {
    id: string;
    title: string;
    documentId: string;
    documentName: string;
    status: 'active' | 'completed';
    completedAt: string | null;
  };
  progress: HermesFinalExamProgress;
  questions: Array<
    HermesFinalExamQuestion & {
      answerText: string | null;
      answerIndex: number | null;
      verdict: HermesVerdict | null;
      score: number | null;
      feedback: string | null;
      missing: string[];
      expected: string;
      sourceText: string;
    }
  >;
  weak: Array<{ title: string; sectionId: string | null; score: number; total: number }>;
  mastered: Array<{ id: string; title: string }>;
  weakSections: Array<{ id: string; title: string; status: HermesTutorStatus }>;
  errors: string[];
  recommendations: string[];
};

export const hermesTutor = {
  state: (documentId: string) => api<HermesTutorState>(`/hermes/tutor/${documentId}`),
  explain: (documentId: string, body: { sectionId?: string; step?: HermesExplainStep } = {}) =>
    api<HermesTutorExplain>(`/hermes/tutor/${documentId}/explain`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  regenerateQuestions: (documentId: string, sectionId?: string) =>
    api<{ done: boolean; questions?: string[]; fallback?: boolean; aiNote?: string | null; state: HermesTutorState }>(
      `/hermes/tutor/${documentId}/questions`,
      {
        method: 'POST',
        body: JSON.stringify({ sectionId }),
      },
    ),
  answer: (documentId: string, text: string) =>
    api<HermesTutorAnswer>(`/hermes/tutor/${documentId}/answer`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  complete: (documentId: string, sectionId?: string) =>
    api<HermesTutorComplete>(`/hermes/tutor/${documentId}/complete`, {
      method: 'POST',
      body: JSON.stringify({ sectionId }),
    }),
  skip: (documentId: string, sectionId?: string) =>
    api<{ done: boolean; state: HermesTutorState }>(`/hermes/tutor/${documentId}/skip`, {
      method: 'POST',
      body: JSON.stringify({ sectionId }),
    }),
  skipQuestion: (documentId: string, sectionId?: string) =>
    api<{
      done: boolean;
      skipped?: boolean;
      stage?: HermesTutorStage;
      question?: string;
      checkIndex?: number;
      checkTotal?: number;
      memory?: string;
      keywords?: string[];
      state: HermesTutorState;
    }>(`/hermes/tutor/${documentId}/skip-question`, {
      method: 'POST',
      body: JSON.stringify({ sectionId }),
    }),

  finalExam: (documentId: string) =>
    api<{ view: HermesFinalExamView | null }>(`/hermes/tutor/${documentId}/final-exam`),
  createFinalExam: (documentId: string) =>
    api<({ locked: false } & HermesFinalExamView) | { locked: true; remaining: Array<{ id: string; position: number; title: string }> }>(
      `/hermes/tutor/${documentId}/final-exam`,
      { method: 'POST' },
    ),
  answerFinalExam: (
    documentId: string,
    input: { questionId: string; answerText?: string; answerIndex?: number | null },
  ) =>
    api<{ status?: string; view: HermesFinalExamView; finished: boolean }>(
      `/hermes/tutor/${documentId}/final-exam/answer`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  finishFinalExam: (documentId: string) =>
    api<HermesFinalExamResult>(`/hermes/tutor/${documentId}/final-exam/finish`, { method: 'POST' }),
  finalExamResult: (documentId: string) =>
    api<HermesFinalExamResult>(`/hermes/tutor/${documentId}/final-exam/result`),
};
