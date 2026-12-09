import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Grid3x3, HelpCircle, Lightbulb,
  Loader2, Puzzle, RotateCcw, Search, Sparkles, Trophy, UserRoundSearch,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, type HermesGame, type HermesGameCheck, type HermesGameDifficulty, type HermesGameQuestion, type HermesGameType, type HermesGameWord,
} from '../lib/hermes';
import { Badge, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const GAMES: Array<{ type: HermesGameType; label: string; description: string; icon: React.ReactNode }> = [
  { type: 'wordsearch', label: 'Sopa de letras', description: 'Encuentra conceptos y explica qué significan.', icon: <Search size={17} /> },
  { type: 'sudoku', label: 'Sudoku de conocimientos', description: 'Completa la cuadrícula con conceptos sin repetir.', icon: <Grid3x3 size={17} /> },
  { type: 'quiz', label: 'Preguntas y respuestas', description: 'Opción múltiple, verdadero/falso y completar.', icon: <HelpCircle size={17} /> },
  { type: 'crossword', label: 'Crucigrama', description: 'Resuelve definiciones del documento.', icon: <Puzzle size={17} /> },
  { type: 'whoami', label: '¿Quién soy?', description: 'Descubre el concepto por su definición.', icon: <UserRoundSearch size={17} /> },
  { type: 'mystery', label: 'Casos misteriosos', description: 'Identifica la figura que resuelve el caso.', icon: <Sparkles size={17} /> },
];

const DIFFICULTIES: Array<{ value: HermesGameDifficulty; label: string; hint: string }> = [
  { value: 'facil', label: 'Fácil', hint: 'Menos conceptos y más pistas.' },
  { value: 'intermedio', label: 'Intermedio', hint: 'Equilibrio entre reto y repaso.' },
  { value: 'dificil', label: 'Difícil', hint: 'Más conceptos y menos ayuda.' },
];

export default function HermesGames() {
  const [params] = useSearchParams();
  const [courseId, setCourseId] = useState('');
  const [documentId, setDocumentId] = useState(params.get('document') ?? '');
  const [game, setGame] = useState<HermesGame | null>(null);
  const [difficulty, setDifficulty] = useState<HermesGameDifficulty>('intermedio');

  const courses = useQuery({ queryKey: ['hermes', 'courses'], queryFn: hermes.courses });
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: () => hermes.documents() });
  const history = useQuery({ queryKey: ['hermes', 'games'], queryFn: hermes.games });

  const docs = useMemo(
    () => (documents.data?.documents ?? []).filter((doc) => !courseId || doc.courseId === courseId),
    [documents.data, courseId],
  );
  const readyDocs = docs.filter((doc) => doc.status === 'ready');

  useEffect(() => {
    if (documentId && !docs.some((doc) => doc.id === documentId)) {
      const doc = (documents.data?.documents ?? []).find((item) => item.id === documentId);
      if (doc) setCourseId(doc.courseId ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents.data]);

  const start = useMutation({
    mutationFn: ({ type, level }: { type: HermesGameType; level: HermesGameDifficulty }) =>
      hermes.startGame(documentId, type, level),
    onSuccess: (data) => {
      setGame(data.game);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const check = useMutation({
    mutationFn: (input: Parameters<typeof hermes.checkGame>[1]) => hermes.checkGame(game!.id, input),
    onSuccess: (result) => {
      setGame((prev) => prev ? { ...prev, progress: result.progress } : prev);
    },
  });

  if (game) {
    return (
      <GameBoard
        game={game}
        onCheck={(input) => check.mutateAsync(input)}
        onExit={() => {
          setGame(null);
          void history.refetch();
        }}
        onReplay={() => start.mutate({ type: game.type, level: difficulty })}
        starting={start.isPending}
      />
    );
  }

  const selectedDoc = (documents.data?.documents ?? []).find((doc) => doc.id === documentId);

  return (
    <div className="w-full max-w-5xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Jugando con Hermes"
        description="Aprende con juegos basados en el contenido real de tus archivos. Hermes reutiliza el análisis del documento y explica cada error."
      />

      <div className="card mt-4 grid gap-3 p-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="game-course">Curso</label>
          <select
            id="game-course"
            className="input"
            value={courseId}
            onChange={(event) => {
              setCourseId(event.target.value);
              setDocumentId('');
            }}
          >
            <option value="">Todos mis cursos</option>
            {(courses.data?.courses ?? []).map((course) => (
              <option key={course.id} value={course.id}>{course.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="game-doc">Archivo</label>
          <select
            id="game-doc"
            className="input"
            value={documentId}
            onChange={(event) => setDocumentId(event.target.value)}
          >
            <option value="">Elige un documento</option>
            {docs.map((doc) => (
              <option key={doc.id} value={doc.id} disabled={doc.status !== 'ready'}>
                {doc.name}{doc.status !== 'ready' ? ' (sin texto)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3">
        <p className="text-[12px] font-medium text-fg/60">Dificultad</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {DIFFICULTIES.map((level) => (
            <button
              key={level.value}
              type="button"
              onClick={() => setDifficulty(level.value)}
              title={level.hint}
              className={cn(
                'rounded-xl border px-3 py-1.5 text-[12px] transition-colors',
                difficulty === level.value
                  ? 'border-fg/30 bg-fg text-bg'
                  : 'border-line/70 text-fg/60 hover:bg-fg/[.04]',
              )}
            >
              {level.label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-fg/40">
          {DIFFICULTIES.find((level) => level.value === difficulty)?.hint}
        </p>
      </div>

      {documents.isLoading && <Skeleton className="mt-4 h-24 w-full" />}
      {!documents.isLoading && readyDocs.length === 0 && (
        <p className="mt-3 rounded-xl border border-line/70 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
          Necesitas un archivo con texto. Sube un PDF, DOCX o TXT en «Mis documentos».
        </p>
      )}

      <section className="mt-5">
        <h2 className="font-display text-lg text-fg">Elige un juego</h2>
        <p className="mt-1 text-[12px] text-fg/45">
          {selectedDoc ? `Se jugará con «${selectedDoc.name}».` : 'Primero selecciona el archivo que quieres repasar.'}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {GAMES.map((item) => (
            <button
              key={item.type}
              type="button"
              disabled={!documentId || start.isPending}
              onClick={() => start.mutate({ type: item.type, level: difficulty })}
              className="card group flex items-start gap-3 p-4 text-left transition-colors hover:bg-fg/[.03] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
                {start.isPending && start.variables?.type === item.type ? <Loader2 size={17} className="animate-spin" /> : item.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-fg">{item.label}</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-fg/45">{item.description}</span>
              </span>
              <ArrowRight size={14} className="mt-1 shrink-0 text-fg/25 group-hover:text-fg/50" />
            </button>
          ))}
        </div>
      </section>

      <section className="mt-7">
        <h2 className="font-display text-lg text-fg">Tus últimas partidas</h2>
        <div className="mt-2 space-y-2">
          {history.isLoading && <Skeleton className="h-14 w-full" />}
          {!history.isLoading && (history.data?.games.length ?? 0) === 0 && (
            <p className="card p-4 text-[12px] text-fg/45">Todavía no has jugado. Elige un archivo y empieza.</p>
          )}
          {(history.data?.games ?? []).slice(0, 8).map((item) => (
            <div key={item.id} className="card flex items-center gap-3 p-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-fg/[.05] text-fg/60">
                {GAMES.find((game) => game.type === item.type)?.icon ?? <Trophy size={16} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] text-fg/80">
                  {GAMES.find((game) => game.type === item.type)?.label ?? item.type} · {item.documentName}
                </p>
                <p className="text-[11px] text-fg/40">
                  {item.courseName ?? 'Sin curso'} · {item.completed ? 'Terminada' : 'En curso'}
                </p>
              </div>
              <span className="text-[12px] tabular-nums text-fg/60">{item.percent}%</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function GameBoard({
  game,
  onCheck,
  onExit,
  onReplay,
  starting,
}: {
  game: HermesGame;
  onCheck: (input: Parameters<typeof hermes.checkGame>[1]) => Promise<HermesGameCheck>;
  onExit: () => void;
  onReplay: () => void;
  starting: boolean;
}) {
  const info = GAMES.find((item) => item.type === game.type);
  return (
    <div className="w-full max-w-5xl">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost btn-sm" onClick={onExit}>
          <ArrowLeft size={14} /> Volver
        </button>
        <Badge tone="neutral">{info?.label ?? game.type}</Badge>
        <Badge tone="neutral">{game.document.name}</Badge>
        <div className="ml-auto flex items-center gap-2 text-[12px] text-fg/55">
          <Trophy size={14} /> {game.progress.score} / {game.progress.total} · {game.progress.percent}%
        </div>
      </div>

      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-fg/[.07]">
        <div className="h-full rounded-full bg-fg/70 transition-all" style={{ width: `${game.progress.percent}%` }} />
      </div>

      <div className="card mt-4 p-4 sm:p-5">
        {game.payload.kind === 'wordsearch' && <WordSearchGame game={game} onCheck={onCheck} />}
        {game.payload.kind === 'sudoku' && <SudokuGame game={game} onCheck={onCheck} />}
        {game.payload.kind === 'quiz' && <QuizGame game={game} onCheck={onCheck} />}
        {game.payload.kind === 'whoami' && (
          <QuizGame game={game} onCheck={onCheck} questions={game.payload.questions} title="¿Quién soy?" />
        )}
        {game.payload.kind === 'mystery' && (
          <QuizGame game={game} onCheck={onCheck} questions={game.payload.cases} title="Casos misteriosos" />
        )}
        {game.payload.kind === 'crossword' && <CrosswordGame game={game} onCheck={onCheck} />}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" onClick={onReplay} disabled={starting}>
          {starting ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Volver a jugar
        </button>
        {game.progress.completed && (
          <span className="flex items-center gap-1.5 text-[12px] text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 size={14} /> Partida terminada. El resultado quedó guardado en tu perfil.
          </span>
        )}
      </div>
    </div>
  );
}

function WordSearchGame({ game, onCheck }: { game: HermesGame; onCheck: (input: Parameters<typeof hermes.checkGame>[1]) => Promise<HermesGameCheck> }) {
  if (game.payload.kind !== 'wordsearch') return null;
  const { grid, words } = game.payload;
  const [start, setStart] = useState<[number, number] | null>(null);
  const [found, setFound] = useState<string[]>([]);
  const [foundCells, setFoundCells] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<HermesGameWord | null>(null);
  const [answer, setAnswer] = useState('');
  const [choice, setChoice] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const lineBetween = (a: [number, number], b: [number, number]) => {
    const dr = Math.sign(b[0] - a[0]);
    const dc = Math.sign(b[1] - a[1]);
    const distance = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    if (dr !== 0 && dc !== 0 && Math.abs(b[0] - a[0]) !== Math.abs(b[1] - a[1])) return null;
    const cells: Array<[number, number]> = [];
    for (let i = 0; i <= distance; i += 1) cells.push([a[0] + dr * i, a[1] + dc * i]);
    return cells;
  };

  const selectCell = (row: number, col: number) => {
    if (!start) {
      setStart([row, col]);
      return;
    }
    const cells = lineBetween(start, [row, col]);
    setStart(null);
    if (!cells) return;
    const text = cells.map(([r, c]) => grid[r][c]).join('');
    const reversed = [...text].reverse().join('');
    const word = words.find((item) => !found.includes(item.id) && (item.guess === text || item.guess === reversed));
    if (!word) {
      toast.error('Esa selección no forma una palabra de la lista.');
      return;
    }
    setFound((prev) => [...prev, word.id]);
    setFoundCells((prev) => new Set([...prev, ...cells.map(([r, c]) => `${r},${c}`)]));
    setActive(word);
    setAnswer('');
    setChoice(null);
    setFeedback(null);
  };

  const submit = async () => {
    if (!active) return;
    const isChoice = (active.options?.length ?? 0) > 0;
    if (isChoice && choice === null) return;
    if (!isChoice && answer.trim().length < 2) return;
    setSending(true);
    try {
      const result = isChoice
        ? await onCheck({ itemId: active.id, index: choice })
        : await onCheck({ itemId: active.id, text: answer });
      const ok = result.verdict === 'correct' || result.verdict === 'partial';
      setFeedback({ ok, text: result.feedback });
      if (ok) {
        setActive(null);
        setAnswer('');
        setChoice(null);
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12px] text-fg/50">{game.payload.note}</p>
        <span className="ml-auto text-[11px] text-fg/40">{found.length} de {words.length} encontradas</span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <div
          className="mx-auto grid w-full max-w-[560px] gap-0.5"
          style={{ gridTemplateColumns: `repeat(${grid.length}, minmax(0, 1fr))` }}
        >
          {grid.map((row, r) =>
            row.map((letter, c) => {
              const key = `${r},${c}`;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => selectCell(r, c)}
                  className={cn(
                    'flex aspect-square items-center justify-center rounded-[3px] text-[10px] font-semibold uppercase transition-colors sm:text-[11px]',
                    start && start[0] === r && start[1] === c
                      ? 'bg-fg text-paper'
                      : foundCells.has(key)
                        ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                        : 'bg-fg/[.045] text-fg/70 hover:bg-fg/[.12]',
                  )}
                >
                  {letter}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {active && (
        <div className="mt-4 rounded-xl border border-line/70 bg-fg/[.02] p-3">
          <p className="text-[12.5px] font-medium text-fg/80">{active.question}</p>
          {(active.options?.length ?? 0) > 0 ? (
            <div className="mt-2 grid gap-1.5">
              {active.options!.map((option, index) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setChoice(index)}
                  className={cn(
                    'flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-[12px] transition-colors',
                    choice === index
                      ? 'border-fg/40 bg-fg/[.06] text-fg'
                      : 'border-line/70 text-fg/70 hover:bg-fg/[.04]',
                  )}
                >
                  <span className="mt-0.5 font-semibold text-fg/50">{String.fromCharCode(65 + index)}.</span>
                  <span className="min-w-0 flex-1">{option}</span>
                </button>
              ))}
            </div>
          ) : (
            <textarea
              className="input mt-2 min-h-[70px] text-[12.5px]"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder="Responde con tus palabras…"
            />
          )}
          <div className="mt-2 flex items-center gap-2">
            <button
              className="btn btn-primary btn-sm"
              onClick={() => void submit()}
              disabled={sending || ((active.options?.length ?? 0) > 0 ? choice === null : answer.trim().length < 2)}
            >
              {sending ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Responder
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setFeedback({ ok: true, text: active.page ? `Está en la página ${active.page}.` : 'Revisa la definición en el documento.' })}>
              <Lightbulb size={14} /> Pista
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <p className={cn('mt-3 rounded-xl px-3 py-2 text-[12px]', feedback.ok ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
          {feedback.text}
        </p>
      )}
    </div>
  );
}

function SudokuGame({ game, onCheck }: { game: HermesGame; onCheck: (input: Parameters<typeof hermes.checkGame>[1]) => Promise<HermesGameCheck> }) {
  if (game.payload.kind !== 'sudoku') return null;
  const { givens, symbols } = game.payload;
  const [grid, setGrid] = useState<Array<Array<number | null>>>(() => givens.map((row) => [...row]));
  const [selected, setSelected] = useState<number>(0);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const setCell = (r: number, c: number) => {
    if (givens[r][c] !== null) return;
    setGrid((prev) => prev.map((row, ri) => row.map((value, ci) => (ri === r && ci === c ? selected : value))));
  };

  const submit = async () => {
    setSending(true);
    try {
      const result = await onCheck({ grid });
      setFeedback({ ok: result.verdict === 'correct', text: result.feedback });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <p className="text-[12px] text-fg/50">{game.payload.note}</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-[auto_1fr]">
        <div className="grid w-[260px] grid-cols-4 gap-1">
          {grid.map((row, r) =>
            row.map((value, c) => (
              <button
                key={`${r}-${c}`}
                type="button"
                onClick={() => setCell(r, c)}
                className={cn(
                  'flex aspect-square items-center justify-center rounded-lg border text-[10px] font-medium leading-tight transition-colors',
                  givens[r][c] !== null
                    ? 'border-line/60 bg-fg/[.07] text-fg/70'
                    : value !== null
                      ? 'border-fg/25 bg-fg/[.03] text-fg'
                      : 'border-dashed border-line/70 text-fg/25 hover:bg-fg/[.03]',
                )}
              >
                {value !== null ? symbols[value]?.label : '·'}
              </button>
            )),
          )}
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-[0.14em] text-fg/40">Conceptos</p>
          <div className="mt-2 space-y-2">
            {symbols.map((symbol) => (
              <button
                key={symbol.key}
                type="button"
                onClick={() => setSelected(symbol.key)}
                className={cn(
                  'w-full rounded-xl border px-3 py-2 text-left transition-colors',
                  selected === symbol.key ? 'border-fg/40 bg-fg/[.05]' : 'border-line/60 hover:bg-fg/[.03]',
                )}
              >
                <span className="text-[12px] font-medium text-fg/85">{symbol.label}</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-fg/45">{symbol.definition}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <button className="btn btn-primary btn-sm mt-4" onClick={() => void submit()} disabled={sending}>
        {sending ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Comprobar cuadrícula
      </button>
      {feedback && (
        <p className={cn('mt-3 whitespace-pre-wrap rounded-xl px-3 py-2 text-[12px]', feedback.ok ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
          {feedback.text}
        </p>
      )}
    </div>
  );
}

function QuizGame({
  game,
  onCheck,
  questions,
  title,
}: {
  game: HermesGame;
  onCheck: (input: Parameters<typeof hermes.checkGame>[1]) => Promise<HermesGameCheck>;
  questions?: HermesGameQuestion[];
  title?: string;
}) {
  const list = questions ?? (game.payload.kind === 'quiz' ? game.payload.questions : []);
  const [index, setIndex] = useState(0);
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; explanation: string | null } | null>(null);
  const [sending, setSending] = useState(false);
  const question = list[index];

  const submit = async () => {
    if (!question) return;
    setSending(true);
    try {
      const result = await onCheck({
        itemId: question.id,
        text: question.options.length ? undefined : text,
        index: question.options.length ? choice : null,
      });
      const ok = result.verdict === 'correct' || result.verdict === 'partial';
      setFeedback({ ok, text: result.feedback, explanation: result.explanation });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  const next = () => {
    setIndex((value) => Math.min(value + 1, list.length - 1));
    setText('');
    setChoice(null);
    setFeedback(null);
  };

  if (!question) return <p className="text-[12px] text-fg/45">No hay preguntas disponibles.</p>;

  return (
    <div>
      <div className="flex items-center gap-2 text-[11px] text-fg/40">
        <BookOpen size={13} /> {title ?? 'Preguntas y respuestas'} · {index + 1} de {list.length}
      </div>
      <p className="mt-3 whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/85">{question.prompt}</p>

      {question.options.length > 0 ? (
        <div className="mt-3 grid gap-2">
          {question.options.map((option, optionIndex) => (
            <button
              key={`${option}-${optionIndex}`}
              type="button"
              onClick={() => setChoice(optionIndex)}
              className={cn(
                'rounded-xl border px-3 py-2 text-left text-[12.5px] transition-colors',
                choice === optionIndex ? 'border-fg/45 bg-fg/[.06] text-fg' : 'border-line/60 text-fg/70 hover:bg-fg/[.03]',
              )}
            >
              {option}
            </button>
          ))}
        </div>
      ) : (
        <textarea
          className="input mt-3 min-h-[110px] text-[12.5px]"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Escribe tu respuesta con tus palabras…"
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          className="btn btn-primary btn-sm"
          onClick={() => void submit()}
          disabled={sending || (question.options.length > 0 ? choice === null : text.trim().length < 2)}
        >
          {sending ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Responder
        </button>
        {feedback?.ok && index < list.length - 1 && (
          <button className="btn btn-sm" onClick={next}>
            Siguiente <ArrowRight size={14} />
          </button>
        )}
      </div>

      {feedback && (
        <div className={cn('mt-3 rounded-xl px-3 py-2 text-[12px]', feedback.ok ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
          <p>{feedback.text}</p>
          {feedback.explanation && <p className="mt-1 text-fg/55">{feedback.explanation}</p>}
        </div>
      )}
    </div>
  );
}

function CrosswordGame({ game, onCheck }: { game: HermesGame; onCheck: (input: Parameters<typeof hermes.checkGame>[1]) => Promise<HermesGameCheck> }) {
  if (game.payload.kind !== 'crossword') return null;
  const { rows, cols, cells, entries } = game.payload;
  const [letters, setLetters] = useState<string[][]>(() => Array.from({ length: rows }, () => Array<string>(cols).fill('')));
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const setLetter = (r: number, c: number, value: string) => {
    const letter = value.slice(-1).toUpperCase().replace(/[^A-ZÑ]/g, '');
    setLetters((prev) => prev.map((row, ri) => row.map((item, ci) => (ri === r && ci === c ? letter : item))));
  };

  const submit = async () => {
    setSending(true);
    try {
      const result = await onCheck({ letters });
      setFeedback({ ok: result.verdict === 'correct', text: result.feedback });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <p className="text-[12px] text-fg/50">{game.payload.note}</p>
      <div className="mt-3 grid gap-4 lg:grid-cols-[auto_1fr]">
        <div className="max-w-full overflow-auto rounded-xl border border-line/60 p-2">
          <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(1.6rem, 1.6rem))` }}>
            {cells.map((row, r) =>
              row.map((cell, c) =>
                cell ? (
                  <label key={`${r}-${c}`} className="relative block">
                    {cell.number && (
                      <span className="pointer-events-none absolute left-0.5 top-0 z-10 text-[8px] font-semibold text-fg/40">
                        {cell.number}
                      </span>
                    )}
                    <input
                      value={letters[r][c]}
                      onChange={(event) => setLetter(r, c, event.target.value)}
                      maxLength={1}
                      aria-label={`Fila ${r + 1}, columna ${c + 1}`}
                      className="h-[1.6rem] w-[1.6rem] rounded-[3px] border border-line/70 bg-paper text-center text-[11px] font-semibold uppercase text-fg outline-none focus:border-fg/50"
                    />
                  </label>
                ) : (
                  <span key={`${r}-${c}`} className="h-[1.6rem] w-[1.6rem] rounded-[2px] bg-fg/[.08]" />
                ),
              ),
            )}
          </div>
        </div>
        <div className="space-y-2">
          {entries.map((entry) => (
            <div key={entry.id} className="rounded-lg border border-line/60 px-2.5 py-1.5">
              <p className="text-[11.5px] text-fg/70">
                <span className="font-semibold text-fg/85">{entry.number} {entry.direction === 'across' ? 'horizontal' : 'vertical'}</span>
                {' '}· {entry.length} letras
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-fg/45">{entry.clue}</p>
            </div>
          ))}
        </div>
      </div>
      <button className="btn btn-primary btn-sm mt-4" onClick={() => void submit()} disabled={sending}>
        {sending ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Comprobar respuestas
      </button>
      {feedback && (
        <p className={cn('mt-3 rounded-xl px-3 py-2 text-[12px]', feedback.ok ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
          {feedback.text}
        </p>
      )}
    </div>
  );
}
