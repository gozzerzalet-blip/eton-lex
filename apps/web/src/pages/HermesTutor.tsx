import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, FileText,
  GraduationCap, Lightbulb, Mic, MicOff, RotateCcw, SkipForward, Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, hermesTutor, formatBytes,
  type HermesDocument, type HermesExplainStep, type HermesFinalExamResult,
  type HermesFinalExamView, type HermesTutorStage, type HermesTutorState, type HermesTutorStatus,
  type HermesVerdict,
} from '../lib/hermes';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { type HermesState } from '../components/HermesAvatar';
import { SectionHeader, Skeleton } from '../components/ui';
import { useDictation } from '../lib/useDictation';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<HermesTutorStatus, string> = {
  pending: 'Pendiente',
  evaluating: 'En clase',
  understood: 'Aprendida',
  needs_review: 'Necesita refuerzo',
  skipped: 'Omitida',
};

const STATUS_TONE: Record<HermesTutorStatus, string> = {
  pending: 'bg-fg/[.06] text-fg/50',
  evaluating: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  understood: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  needs_review: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  skipped: 'bg-rose-500/10 text-rose-600 dark:text-rose-300',
};

const AVATAR_LABEL: Record<HermesState, string> = {
  idle: 'Hermes te espera',
  speaking: 'Hermes te explica',
  listening: 'Hermes te acompaña',
  thinking: 'Hermes piensa',
  correct: 'Hermes confirma',
  partial: 'Hermes precisa la idea',
  incorrect: 'Hermes te acompaña',
  unclear: 'Hermes no te entendió',
  surprised: 'Hermes se sorprende',
  error: 'Hermes tuvo un problema',
  finished: '¡Felicitaciones!',
};

/** Orden de la clase, visible para que el estudiante sepa dónde está. */
const STAGES: Array<{ id: HermesTutorStage; label: string; hint: string }> = [
  { id: 'simple', label: 'Entender', hint: 'Desde cero' },
  { id: 'legal', label: 'Lenguaje jurídico', hint: 'Términos correctos' },
  { id: 'practice', label: 'Aplicación práctica', hint: 'Caso real' },
  { id: 'check', label: 'Comprobar', hint: 'Una pregunta a la vez' },
  { id: 'memory', label: 'Memorizar', hint: 'Para el examen' },
];

const STAGE_INDEX: Record<HermesTutorStage, number> = {
  simple: 0,
  legal: 1,
  practice: 2,
  check: 3,
  memory: 4,
};

const VERDICT_LABEL: Record<HermesVerdict, string> = {
  correct: 'Correcto',
  partial: 'Parcialmente correcto',
  incorrect: 'Todavía no es correcto',
  unclear: 'No se entendió',
};

const VERDICT_TONE: Record<HermesVerdict, string> = {
  correct: 'border-emerald-500/25 bg-emerald-500/[.06] text-fg/75',
  partial: 'border-amber-500/25 bg-amber-500/[.06] text-fg/75',
  incorrect: 'border-rose-500/25 bg-rose-500/[.06] text-fg/75',
  unclear: 'border-sky-500/25 bg-sky-500/[.06] text-fg/75',
};

type Feedback = {
  verdict: HermesVerdict;
  text: string;
  missing: string[];
  reteach: string | null;
};

export default function HermesTutor() {
  const qc = useQueryClient();
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: () => hermes.documents() });
  const courses = useQuery({ queryKey: ['hermes', 'courses'], queryFn: hermes.courses });
  const [courseFilter, setCourseFilter] = useState('');

  const ready = useMemo(
    () =>
      (documents.data?.documents ?? []).filter(
        (doc) => doc.status === 'ready' && (!courseFilter || doc.courseId === courseFilter),
      ),
    [documents.data, courseFilter],
  );

  const [docId, setDocId] = useState(() => localStorage.getItem('hermes-tutor-doc') ?? '');
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const requested = params.get('document');
    if (requested && ready.some((doc) => doc.id === requested)) {
      setDocId(requested);
      setParams({}, { replace: true });
    }
  }, [params, ready, setParams]);
  const [answer, setAnswer] = useState('');
  const [avatar, setAvatar] = useState<HermesState>('idle');
  const [showIndex, setShowIndex] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [showLegal, setShowLegal] = useState(false);
  const [examOpen, setExamOpen] = useState(false);
  const [examView, setExamView] = useState<HermesFinalExamView | null>(null);
  const [examResult, setExamResult] = useState<HermesFinalExamResult | null>(null);
  const [examAnswer, setExamAnswer] = useState('');
  const [examChoice, setExamChoice] = useState<number | null>(null);
  const [examBusy, setExamBusy] = useState(false);
  const answerRef = useRef<HTMLTextAreaElement | null>(null);
  const answerBaseRef = useRef('');
  const practiceHealRef = useRef('');
  const dictation = useDictation((text) => {
    setAnswer([answerBaseRef.current, text].filter(Boolean).join(' ').trim());
  });

  useEffect(() => {
    if (docId) localStorage.setItem('hermes-tutor-doc', docId);
  }, [docId]);

  // Si el documento guardado ya no existe (o es de otra cuenta), se limpia para
  // no dejar la página cargando para siempre.
  useEffect(() => {
    if (!docId || !documents.data) return;
    const exists = documents.data.documents.some((doc) => doc.id === docId);
    if (!exists) {
      setDocId('');
      localStorage.removeItem('hermes-tutor-doc');
    }
  }, [docId, documents.data]);

  const stateQuery = useQuery({
    queryKey: ['hermes', 'tutor', docId],
    queryFn: () => hermesTutor.state(docId),
    enabled: Boolean(docId),
  });
  const state = stateQuery.data;
  const current = state?.current ?? null;

  const examQuery = useQuery({
    queryKey: ['hermes', 'tutor', docId, 'final-exam'],
    queryFn: () => hermesTutor.finalExam(docId),
    enabled: Boolean(docId),
  });

  useEffect(() => {
    if (examQuery.data?.view && examView === null) setExamView(examQuery.data.view);
  }, [examQuery.data, examView]);

  // Al cambiar de subtema se limpia lo que pertenece al anterior.
  useEffect(() => {
    setAnswer('');
    setFeedback(null);
    setShowLegal(false);
  }, [current?.id]);

  const applyState = (next: HermesTutorState) => qc.setQueryData(['hermes', 'tutor', docId], next);

  const explain = useMutation({
    mutationFn: (options: { sectionId?: string; step?: HermesExplainStep }) =>
      hermesTutor.explain(docId, options),
    onMutate: () => {
      setAvatar('thinking');
      setNotice(null);
      setFeedback(null);
    },
    onSuccess: (result) => {
      applyState(result.state);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      if (result.fallback) {
        setNotice('Contenido preparado con el texto del documento.');
      }
      // Si la IA no pudo redactar las preguntas, se dice por qué (saldo, clave,
      // modelo) en lugar de presentar el lote local como si lo hubiera escrito.
      if (result.aiNote) setNotice(result.aiNote);
      if (result.stage === 'legal' || result.stage === 'check' || result.stage === 'memory') {
        setShowLegal(true);
      }
      if (result.stage === 'simple') setShowLegal(false);
      setAvatar(result.stage === 'memory' ? 'correct' : 'idle');
      setAnswer('');
      if (result.stage === 'check') {
        window.setTimeout(() => answerRef.current?.focus(), 120);
      }
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  useEffect(() => {
    if (!current || current.stage !== 'practice' || current.practice || explain.isPending) return;
    // Una versión anterior pudo dejar la etapa abierta sin texto. Se pide una
    // sola vez por apartado para que el estudiante nunca vea una pantalla sin
    // aplicación práctica ni un botón que no responde.
    const key = `${current.id}:practice`;
    if (practiceHealRef.current === key) return;
    practiceHealRef.current = key;
    explain.mutate({ sectionId: current.id, step: 'practice' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.stage, current?.practice, explain.isPending]);

  const regenerate = useMutation({
    mutationFn: () => hermesTutor.regenerateQuestions(docId, current?.id),
    onMutate: () => {
      setAvatar('thinking');
      setNotice(null);
      setFeedback(null);
    },
    onSuccess: (result) => {
      applyState(result.state);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      setAnswer('');
      setAvatar('idle');
      if (result.fallback) {
        setNotice('Preguntas creadas con el contenido del documento.');
      } else {
        toast.success('Preguntas renovadas con enfoque de razonamiento.');
      }
      if (result.aiNote) setNotice(result.aiNote);
      window.setTimeout(() => answerRef.current?.focus(), 120);
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  const answerMutation = useMutation({
    mutationFn: (text: string) => hermesTutor.answer(docId, text),
    onMutate: () => setAvatar('thinking'),
    onSuccess: (result) => {
      applyState(result.state);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      setAnswer('');
      setFeedback({
        verdict: result.verdict,
        text: result.feedback,
        missing: result.missing ?? [],
        reteach: result.reteach ?? null,
      });
      setAvatar(
        result.verdict === 'correct' ? 'correct' : result.verdict === 'partial' ? 'partial' : 'incorrect',
      );
      if (result.stage === 'memory') {
        setShowLegal(true);
        setAvatar('correct');
      }
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  const complete = useMutation({
    mutationFn: () => hermesTutor.complete(docId, current?.id),
    onMutate: () => setAvatar('thinking'),
    onSuccess: (result) => {
      applyState(result.state);
      setFeedback(null);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      if (result.next) {
        explain.mutate({ sectionId: result.next.id, step: 'simple' });
      } else {
        setAvatar('finished');
      }
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  const skip = useMutation({
    mutationFn: (sectionId?: string) => hermesTutor.skip(docId, sectionId),
    onSuccess: (result) => {
      applyState(result.state);
      setAvatar('idle');
      setFeedback(null);
      setAnswer('');
      setNotice('Subtema omitido. Queda anotado en «Lo que te falta» y no cuenta como aprendido.');
      const next = result.state.current;
      if (next) explain.mutate({ sectionId: next.id, step: 'simple' });
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const skipQuestion = useMutation({
    mutationFn: () => hermesTutor.skipQuestion(docId, current?.id),
    onMutate: () => setAvatar('thinking'),
    onSuccess: (result) => {
      applyState(result.state);
      setFeedback(null);
      setAnswer('');
      setAvatar('idle');
      setNotice(
        result.stage === 'memory'
          ? 'Saltaste la última pregunta. Puedes repasar la fijación del subtema.'
          : 'Pregunta saltada. Sigue con la siguiente cuando quieras.',
      );
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const busy =
    explain.isPending || regenerate.isPending || answerMutation.isPending || complete.isPending || skip.isPending ||
    skipQuestion.isPending || examBusy;

  const startExam = async () => {
    if (!docId || examBusy) return;
    setExamBusy(true);
    try {
      const result = await hermesTutor.createFinalExam(docId);
      if (result.locked) {
        setNotice(
          `Todavía faltan ${result.remaining.length} subtema(s) por recorrer. Termínalos o usa «Pasar al siguiente subtema» para omitirlos antes del examen final.`,
        );
        return;
      }
      setExamView(result);
      setExamResult(null);
      setExamOpen(true);
      setExamAnswer('');
      setExamChoice(null);
      setNotice(null);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setExamBusy(false);
    }
  };

  const submitExam = async () => {
    if (!examView?.next || examBusy) return;
    const question = examView.next;
    const hasChoice = question.options.length > 0;
    if (!hasChoice && !examAnswer.trim()) {
      toast.error('Escribe una respuesta antes de continuar.');
      return;
    }
    if (hasChoice && examChoice === null) {
      toast.error('Elige una opción antes de continuar.');
      return;
    }
    setExamBusy(true);
    try {
      const response = await hermesTutor.answerFinalExam(docId, {
        questionId: question.id,
        answerText: hasChoice ? '' : examAnswer,
        answerIndex: hasChoice ? examChoice : null,
      });
      setExamView(response.view);
      setExamAnswer('');
      setExamChoice(null);
      if (response.finished) {
        const result = await hermesTutor.finishFinalExam(docId);
        setExamResult(result);
        setExamView(response.view);
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setExamBusy(false);
    }
  };

  const openResult = async () => {
    if (!docId || examBusy) return;
    setExamBusy(true);
    try {
      setExamResult(await hermesTutor.finalExamResult(docId));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setExamBusy(false);
    }
  };

  const reviewWeak = (sectionId?: string | null) => {
    setExamOpen(false);
    setExamResult(null);
    if (sectionId) {
      explain.mutate({ sectionId, step: 'simple' });
      return;
    }
    const weak = state?.weak[0];
    if (weak) explain.mutate({ sectionId: weak.id, step: 'simple' });
  };

  if (!docId) {
    return (
      <div>
        <SectionHeader
          eyebrow="Hermes"
          title="Tutoría de estudio"
          description="Hermes te enseña el documento completo, subtema por subtema: primero desde cero, luego con términos jurídicos, después la aplicación práctica y las preguntas. Todo por escrito."
        />
        {(courses.data?.courses.length ?? 0) > 0 && (
          <div className="card mt-4 flex flex-wrap items-end gap-2 p-4">
            <label className="block min-w-[220px] flex-1">
              <span className="label">Curso</span>
              <select
                className="input"
                value={courseFilter}
                onChange={(event) => setCourseFilter(event.target.value)}
              >
                <option value="">Todos los cursos</option>
                {(courses.data?.courses ?? []).map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name} ({course.ready} listo(s))
                  </option>
                ))}
              </select>
            </label>
            <Link to="/hermes/cursos" className="btn btn-sm">
              <FileText size={14} /> Administrar cursos
            </Link>
          </div>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {documents.isLoading && <Skeleton className="h-24 w-full" />}
          {documents.isError && (
            <div className="card col-span-full p-6 text-center">
              <p className="text-[13px] text-fg/60">
                No pudimos cargar tus documentos. {(documents.error as Error)?.message}
              </p>
              <button className="btn btn-sm mt-3" onClick={() => void documents.refetch()}>
                <RotateCcw size={14} /> Reintentar
              </button>
            </div>
          )}
          {!documents.isLoading && !documents.isError && ready.length === 0 && (
            <div className="card col-span-full p-6 text-center">
              <p className="text-[13px] text-fg/60">Todavía no tienes documentos con texto.</p>
              <Link to="/hermes/documentos" className="btn btn-primary btn-sm mt-3 inline-flex">
                <FileText size={14} /> Subir un documento
              </Link>
            </div>
          )}
          {ready.map((doc: HermesDocument) => (
            <button
              key={doc.id}
              onClick={() => setDocId(doc.id)}
              className="card flex items-center gap-3 p-4 text-left transition-colors hover:bg-fg/[.02]"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
                <BookOpen size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-fg/85">{doc.name}</span>
                <span className="block text-[11px] text-fg/40">
                  {doc.pages ? `${doc.pages} pág.` : 'sin paginación'} · {formatBytes(doc.size)}
                </span>
              </span>
              <ChevronRight size={16} className="text-fg/30" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (stateQuery.isError) {
    return (
      <div>
        <SectionHeader
          eyebrow="Tutoría de estudio"
          title="No pudimos abrir la tutoría"
          description="El documento guardado ya no está disponible o tu sesión expiró. Elige otro documento o vuelve a intentarlo."
        />
        <div className="card mt-4 p-6">
          <p className="text-[13px] leading-relaxed text-fg/60">
            {(stateQuery.error as Error)?.message || 'Vuelve a intentarlo.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn btn-primary btn-sm" onClick={() => void stateQuery.refetch()}>
              <RotateCcw size={14} /> Reintentar
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setDocId('');
                localStorage.removeItem('hermes-tutor-doc');
              }}
            >
              <FileText size={14} /> Elegir otro documento
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (stateQuery.isLoading || !state) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (state.sections.length === 0) {
    return (
      <div>
        <SectionHeader
          eyebrow="Tutoría de estudio"
          title={state.document.name}
          description="Este documento todavía no tiene texto legible para estudiar."
        />
        <div className="card mt-4 p-6">
          <p className="text-[13px] leading-relaxed text-fg/60">
            Vuelve a subir el archivo como PDF con texto seleccionable (no escaneado) o como documento de
            Word. También puedes probar con otro archivo.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/hermes/documentos" className="btn btn-primary btn-sm inline-flex">
              <FileText size={14} /> Ir a mis documentos
            </Link>
            <button
              className="btn btn-sm"
              onClick={() => {
                setDocId('');
                localStorage.removeItem('hermes-tutor-doc');
              }}
            >
              <RotateCcw size={14} /> Elegir otro documento
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progress = state.progress;
  const stageIndex = current ? STAGE_INDEX[current.stage] : -1;
  const allCovered = progress.total > 0 && progress.taught === progress.total;
  const examFinished = examView?.exam.status === 'completed';
  const examActive = examView?.exam.status === 'active';

  const previous = (() => {
    if (!current) return null;
    const index = state.sections.findIndex((section) => section.id === current.id);
    return index > 0 ? state.sections[index - 1] : null;
  })();

  const currentText = (() => {
    if (!current) return '';
    if (current.stage === 'simple') return current.simple ?? '';
    if (current.stage === 'legal') return current.legal ?? '';
    if (current.stage === 'check') return current.question ?? '';
    return current.memory ?? '';
  })();

  const startClass = () => {
    if (busy) return;
    if (!current) return;
    explain.mutate({ sectionId: current.id, step: current.simple ? current.stage : 'simple' });
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader
          eyebrow="Tutoría de estudio"
          title={state.document.name}
          description={
            state.finished
              ? 'Dominaste todo el contenido de este documento.'
              : 'Una idea a la vez: entender, decirlo en jurídico, comprobar y memorizar. Sin voz: todo por escrito.'
          }
        />
        <button className="btn btn-sm" onClick={() => { setDocId(''); setExamView(null); setExamOpen(false); }}>
          <FileText size={14} /> Cambiar documento
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <section className="card relative overflow-hidden p-5 text-center">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-fg/[.03] to-transparent" />
            <div className="relative flex flex-col items-center">
              <HermesTutorAvatar size={150} state={avatar} />
              <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-fg/40">
                {AVATAR_LABEL[avatar] ?? 'Hermes'}
              </p>
              <div className="mt-4 w-full max-w-md">
                <div className="flex items-center justify-between text-[11px] text-fg/45">
                  <span>Aprendido</span>
                  <span className="tabular-nums">{progress.percent}%</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-fg/[.06]">
                  <div
                    className="h-full rounded-full bg-ink transition-[width] duration-500 dark:bg-fg"
                    style={{ width: `${Math.max(progress.percent, progress.total ? 2 : 0)}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-fg/40">
                  {progress.understood} de {progress.total} subtemas dominados · {progress.covered}% recorrido
                </p>
              </div>
            </div>
          </section>

          {examOpen ? (
            <ExamPanel
              view={examView}
              result={examResult}
              busy={examBusy}
              answer={examAnswer}
              choice={examChoice}
              onAnswer={setExamAnswer}
              onChoice={setExamChoice}
              onSubmit={() => void submitExam()}
              onResult={() => void openResult()}
              onReview={reviewWeak}
              onRetake={() => void startExam()}
              onClose={() => setExamOpen(false)}
            />
          ) : (
            <>
              {!current && (
                <section className="card p-5">
                  <h2 className="font-display text-lg text-fg">
                    {state.finished ? 'Terminaste el documento completo' : 'Recorriste todos los subtemas'}
                  </h2>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-fg/55">
                    {state.finished
                      ? `Dominaste los ${progress.total} subtemas de «${state.document.name}». Puedes presentar el examen final o repasar lo que quieras.`
                      : `Ya viste los ${progress.total} subtemas, pero ${state.weak.length} quedaron pendientes o necesitan refuerzo. Puedes repasarlos antes del examen final.`}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className="btn btn-primary btn-sm" onClick={() => void startExam()} disabled={busy}>
                      <GraduationCap size={14} /> {examFinished ? 'Volver a presentar el examen final' : 'Presentar examen final'}
                    </button>
                    {state.weak.length > 0 && (
                      <button
                        className="btn btn-sm"
                        onClick={() => explain.mutate({ sectionId: state.weak[0].id, step: 'simple' })}
                        disabled={busy}
                      >
                        <Sparkles size={14} /> Reforzar lo que me falta
                      </button>
                    )}
                  </div>
                </section>
              )}

              {current && (
                <section className="card p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider', STATUS_TONE[current.status])}>
                      {STATUS_LABEL[current.status]}
                    </span>
                    <span className="text-[11px] text-fg/40">
                      Tema: {state.document.name} · Subtema {current.position + 1} de {progress.total}
                      {current.page ? ` · página ${current.page}` : ''}
                    </span>
                  </div>
                  <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-fg/35">
                    Concepto
                  </p>
                  <h2 className="mt-0.5 font-display text-xl leading-tight text-fg">{current.title}</h2>

                  <ol className="mt-3 flex flex-wrap gap-1.5">
                    {STAGES.map((step, index) => {
                      const done = index < stageIndex;
                      const active = index === stageIndex;
                      return (
                        <li
                          key={step.id}
                          className={cn(
                            'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px]',
                            active
                              ? 'border-sky-500/30 bg-sky-500/[.08] text-sky-700 dark:text-sky-300'
                              : done
                                ? 'border-emerald-500/20 bg-emerald-500/[.06] text-emerald-700 dark:text-emerald-300'
                                : 'border-line/70 text-fg/40',
                          )}
                        >
                          <span className={cn('flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold', active ? 'bg-sky-500/20' : done ? 'bg-emerald-500/20' : 'bg-fg/[.06]')}>
                            {done ? <Check size={9} /> : index + 1}
                          </span>
                          {step.label}
                        </li>
                      );
                    })}
                  </ol>

                  {/* Nada se muestra de golpe: primero lo sencillo, luego lo
                      jurídico y solo después las preguntas. */}
                  {current.stage === 'simple' && !current.simple && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="text-[13px] leading-relaxed text-fg/65">
                        {current.attempts > 0
                          ? 'Retomamos este subtema desde la explicación sencilla.'
                          : 'Empezamos desde cero: una idea cotidiana, un ejemplo y qué significa. Todavía no necesitas saber ningún término jurídico.'}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, step: 'simple' })}
                          disabled={busy}
                        >
                          <PlayIcon /> Comenzar clase
                        </button>
                        <button className="btn btn-sm" onClick={startClass} disabled={busy}>
                          <ChevronRight size={14} /> Continuar clase
                        </button>
                      </div>
                    </div>
                  )}

                  {current.simple && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-fg/40">
                        Explicación sencilla
                      </p>
                      <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/80">
                        {current.simple}
                      </p>
                      {current.stage === 'simple' && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'legal' })}
                            disabled={busy}
                          >
                            Ya entendí lo sencillo: ver explicación jurídica <ChevronRight size={13} />
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'simpler' })}
                            disabled={busy}
                          >
                            <Lightbulb size={13} /> Más sencillo
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'example' })}
                            disabled={busy}
                          >
                            <Sparkles size={13} /> Otro ejemplo
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {current.legal && (showLegal || current.stage !== 'simple') && (
                    <div className="mt-3 rounded-2xl border border-sky-500/20 bg-sky-500/[.04] p-4">
                      <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-sky-700/80 dark:text-sky-300/80">
                        Explicación jurídica
                      </p>
                      <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/80">
                        {current.legal}
                      </p>
                      {current.stage === 'legal' && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'practice' })}
                            disabled={busy}
                          >
                            {explain.isPending && explain.variables?.step === 'practice'
                              ? 'Preparando con IA…'
                              : 'Ver aplicación práctica'}{' '}
                            <ChevronRight size={13} />
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'simple' })}
                            disabled={busy}
                          >
                            <RotateCcw size={13} /> Ver otra vez lo sencillo
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {current.practice && (current.stage === 'practice' || current.stage === 'check' || current.stage === 'memory') && (
                    <div className="mt-3 rounded-2xl border border-violet-500/20 bg-violet-500/[.04] p-4">
                      <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-violet-700/80 dark:text-violet-300/80">
                        Aplicación práctica
                      </p>
                      <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/80">
                        {current.practice}
                      </p>
                      {current.stage === 'practice' && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'check' })}
                            disabled={busy}
                          >
                            {explain.isPending && explain.variables?.step === 'check'
                              ? 'Preparando preguntas con IA…'
                              : 'Comenzar las preguntas'}{' '}
                            <ChevronRight size={13} />
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'legal' })}
                            disabled={busy}
                          >
                            <RotateCcw size={13} /> Repasar lo jurídico
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {current.stage === 'practice' && !current.practice && (
                    <button
                      className="btn btn-primary btn-sm mt-3"
                      onClick={() => explain.mutate({ sectionId: current.id, step: 'practice' })}
                      disabled={busy}
                    >
                      <BookOpen size={13} />{' '}
                      {explain.isPending && explain.variables?.step === 'practice'
                        ? 'Preparando con IA…'
                        : 'Preparar aplicación práctica'}
                    </button>
                  )}

                  {current.stage === 'legal' && !current.legal && (
                    <p className="mt-3 text-[12px] text-fg/45">
                      La explicación jurídica se está preparando.
                    </p>
                  )}

                  {current.stage === 'check' && (
                    <div className="mt-4 space-y-3">
                      <div className="rounded-2xl border border-sky-500/20 bg-sky-500/[.05] p-4">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-sky-700/80 dark:text-sky-300/80">
                            Comprueba si lo entendiste
                          </p>
                          <span className="text-[10.5px] text-fg/40">
                            {Math.min(current.checkIndex + 1, Math.max(current.checkTotal, 1))} de {Math.max(current.checkTotal, 1)}
                          </span>
                        </div>
                        <p className="mt-1 text-[14.5px] leading-relaxed text-fg/85">{current.question}</p>
                        <div className="mt-2 flex justify-end">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => regenerate.mutate()}
                            disabled={busy}
                            title="Generar preguntas que obliguen a razonar sobre este apartado"
                          >
                            <Sparkles size={13} /> {regenerate.isPending ? 'Generando preguntas…' : 'Mejorar preguntas'}
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (answer.trim() && !busy) answerMutation.mutate(answer.trim());
                        }}
                        className="space-y-2"
                      >
                        <textarea
                          ref={answerRef}
                          className="input min-h-[100px] w-full resize-y"
                          placeholder="Escribe tu respuesta con tus palabras. No hace falta copiar el texto."
                          value={answer}
                          onChange={(event) => setAnswer(event.target.value)}
                          disabled={busy}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="submit" className="btn btn-primary btn-sm" disabled={!answer.trim() || busy}>
                            <Check size={14} /> Enviar respuesta
                          </button>
                          <button
                            type="button"
                            className={cn('btn btn-sm', dictation.listening && '!border-fg/30 !bg-fg/[.06] !text-fg')}
                            onClick={() => {
                              if (dictation.listening) {
                                dictation.stop();
                                return;
                              }
                              answerBaseRef.current = answer;
                              dictation.start();
                            }}
                            disabled={busy || !dictation.supported}
                            title={
                              dictation.supported
                                ? 'Dictar tu respuesta por voz'
                                : 'Tu navegador no permite dictado por voz'
                            }
                          >
                            {dictation.listening ? <MicOff size={13} /> : <Mic size={13} />}
                            {dictation.listening ? 'Detener dictado' : 'Dictar respuesta'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm !text-amber-700 dark:!text-amber-300"
                            onClick={() => skipQuestion.mutate()}
                            disabled={busy}
                          >
                            <SkipForward size={13} /> Saltar pregunta
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'simpler' })}
                            disabled={busy}
                          >
                            <Lightbulb size={13} /> Explícamelo más sencillo
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => explain.mutate({ sectionId: current.id, step: 'example' })}
                            disabled={busy}
                          >
                            <Sparkles size={13} /> Otro ejemplo
                          </button>
                        </div>
                        <p className="text-[10.5px] text-fg/35">
                          {dictation.supported
                            ? 'Puedes escribir tu respuesta o dictarla con el micrófono.'
                            : 'El dictado por voz no está disponible en este navegador: escribe tu respuesta.'}
                        </p>
                      </form>

                      {feedback && (
                        <div className={cn('rounded-2xl border p-4 text-[12.5px] leading-relaxed', VERDICT_TONE[feedback.verdict])}>
                          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] opacity-70">
                            {VERDICT_LABEL[feedback.verdict]}
                          </p>
                          <p className="mt-1 whitespace-pre-wrap">{feedback.text}</p>
                          {feedback.reteach && (
                            <div className="mt-2 rounded-xl border border-line/60 bg-paper/60 p-3">
                              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg/40">
                                Otra forma de explicarlo
                              </p>
                              <p className="mt-1 whitespace-pre-wrap text-fg/70">{feedback.reteach}</p>
                            </div>
                          )}
                          <p className="mt-2 text-[11px] text-fg/45">
                            La misma pregunta sigue abierta: corrige lo que falta y vuelve a intentarlo.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {current.stage === 'memory' && (
                    <div className="mt-4 space-y-3">
                      <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[.05] p-4">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-emerald-700/80 dark:text-emerald-300/80">
                          Para memorizar
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/80">
                          {current.memory || 'Repasa la definición y los elementos principales de este subtema.'}
                        </p>
                        {current.keywords.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {current.keywords.map((keyword) => (
                              <span key={keyword} className="rounded-full bg-fg/[.06] px-2.5 py-1 text-[11px] text-fg/65">
                                {keyword}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => complete.mutate()}
                          disabled={busy}
                        >
                          <Check size={14} /> Ya puedo explicarlo: marcar como aprendido
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, step: 'check' })}
                          disabled={busy}
                        >
                          <RotateCcw size={13} /> Repetir preguntas
                        </button>
                      </div>
                    </div>
                  )}

                  {current.stage === 'check' && feedback?.verdict === 'correct' && (
                    <p className="mt-3 text-[12px] text-emerald-700 dark:text-emerald-300">
                      Respuesta correcta. Puedes continuar con la siguiente pregunta o con la memorización.
                    </p>
                  )}

                  {currentText === '' && current.stage !== 'simple' && (
                    <button className="btn btn-sm mt-3" onClick={startClass} disabled={busy}>
                      <ChevronRight size={13} /> Continuar clase
                    </button>
                  )}

                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line/60 pt-3">
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={startClass}
                      disabled={busy}
                    >
                      <ChevronRight size={13} /> Tener clase
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        if (!previous) return;
                        setFeedback(null);
                        explain.mutate({ sectionId: previous.id, step: 'simple' });
                      }}
                      disabled={busy || !previous}
                    >
                      <ArrowLeft size={13} /> Subtema anterior
                    </button>
                    <button
                      className="btn btn-ghost btn-sm !text-rose-600 dark:!text-rose-300"
                      onClick={() => skip.mutate(current.id)}
                      disabled={busy}
                    >
                      <SkipForward size={13} /> PASAR AL SIGUIENTE SUBTEMA
                    </button>
                    <span className="text-[10.5px] text-fg/35">
                      Omitir no cuenta como aprendido.
                    </span>
                  </div>

                  {notice && <p className="mt-2 text-[11.5px] text-fg/45">{notice}</p>}
                </section>
              )}

              {allCovered && current && (
                <section className="card p-5">
                  <h2 className="flex items-center gap-2 font-display text-lg text-fg">
                    <GraduationCap size={18} /> Examen final
                  </h2>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-fg/55">
                    Cuando termines el recorrido, podrás presentar un examen final de todo el documento. No se
                    muestran pistas ni respuestas durante la prueba; la nota se entrega al final, sobre 20.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className="btn btn-primary btn-sm" onClick={() => void startExam()} disabled={busy}>
                      <GraduationCap size={14} />
                      {examFinished ? 'Volver a presentar el examen final' : examActive ? 'Continuar examen final' : 'Presentar examen final'}
                    </button>
                    {examActive && (
                      <button className="btn btn-sm" onClick={() => setExamOpen(true)} disabled={busy}>
                        Continuar
                      </button>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        <aside className="space-y-4">
          <section className="card p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[15px] text-fg">Índice del documento</h3>
              <button className="text-[11px] text-fg/40 hover:text-fg" onClick={() => setShowIndex((v) => !v)}>
                {showIndex ? 'Ocultar' : 'Ver todo'}
              </button>
            </div>
            <ul className={cn('mt-2 space-y-1 overflow-y-auto pr-1', showIndex ? 'max-h-[420px]' : 'max-h-56')}>
              {state.sections.map((section) => (
                <li key={section.id}>
                  <button
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fg/[.04]"
                    onClick={() => explain.mutate({ sectionId: section.id, step: 'simple' })}
                    disabled={busy}
                  >
                    <span className={cn('mt-0.5 h-2 w-2 shrink-0 rounded-full', section.status === 'understood' ? 'bg-emerald-500' : section.status === 'needs_review' ? 'bg-amber-500' : section.status === 'skipped' ? 'bg-rose-400' : section.status === 'evaluating' ? 'bg-sky-500' : 'bg-fg/20')} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-[12px]', current?.id === section.id ? 'font-medium text-fg' : 'text-fg/65')}>
                        {section.title}
                      </span>
                      <span className="block text-[10px] text-fg/35">
                        {section.page ? `Página ${section.page} · ` : ''}{STATUS_LABEL[section.status]}
                        {section.status !== 'understood' ? ` · ${STAGES[STAGE_INDEX[section.stage]].label}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="card p-4">
            <h3 className="font-display text-[15px] text-fg">Lo que te falta</h3>
            {state.weak.length === 0 ? (
              <p className="mt-2 text-[12px] text-fg/45">Nada pendiente: ya dominas todas las secciones.</p>
            ) : (
              <>
                <ul className="mt-2 space-y-1.5">
                  {state.weak.slice(0, 8).map((item) => (
                    <li key={item.id} className="flex items-start gap-2 text-[12px] text-fg/60">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                      <span className="min-w-0">
                        <span className="block truncate">{item.title}</span>
                        <span className="block text-[10px] text-fg/35">
                          {item.page ? `Página ${item.page} · ` : ''}{STATUS_LABEL[item.status]}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <button
                  className="btn btn-sm mt-3 w-full"
                  onClick={() => explain.mutate({ sectionId: state.weak[0].id, step: 'simple' })}
                  disabled={busy}
                >
                  <Sparkles size={13} /> Reforzar lo que me falta
                </button>
              </>
            )}
          </section>

          <section className="card p-4">
            <h3 className="flex items-center gap-1.5 font-display text-[15px] text-fg">
              <AlertTriangle size={15} /> Modo texto
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg/45">
              Hermes ya no habla ni escucha: todas las explicaciones, preguntas y correcciones aparecen en
              pantalla para que puedas leerlas a tu ritmo.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function PlayIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

function ExamPanel({
  view,
  result,
  busy,
  answer,
  choice,
  onAnswer,
  onChoice,
  onSubmit,
  onResult,
  onReview,
  onRetake,
  onClose,
}: {
  view: HermesFinalExamView | null;
  result: HermesFinalExamResult | null;
  busy: boolean;
  answer: string;
  choice: number | null;
  onAnswer: (value: string) => void;
  onChoice: (value: number | null) => void;
  onSubmit: () => void;
  onResult: () => void;
  onReview: (sectionId?: string | null) => void;
  onRetake: () => void;
  onClose: () => void;
}) {
  if (result) {
    return (
      <section className="card p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg/40">Resultado del examen final</p>
            <h2 className="mt-1 font-display text-lg text-fg">{result.exam.documentName}</h2>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Cerrar</button>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-4">
          <p className="font-display text-5xl leading-none text-fg">
            {result.progress.grade.toFixed(1)}
            <span className="text-lg text-fg/40"> / 20</span>
          </p>
          <p className="text-[13px] text-fg/50">{result.progress.percentage}% de logro</p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Correctas" value={result.progress.correct} tone="text-emerald-600 dark:text-emerald-300" />
          <Metric label="Parciales" value={result.progress.partial} tone="text-amber-600 dark:text-amber-300" />
          <Metric label="Incorrectas" value={result.progress.incorrect} tone="text-rose-600 dark:text-rose-300" />
          <Metric label="Sin responder" value={result.progress.pending} tone="text-fg/50" />
        </div>

        {result.weak.length > 0 && (
          <div className="mt-4">
            <h3 className="text-[12px] font-semibold text-fg/70">Subtemas débiles</h3>
            <ul className="mt-1.5 space-y-1">
              {result.weak.map((item) => (
                <li key={item.title} className="flex items-center justify-between gap-2 text-[12px] text-fg/60">
                  <span className="min-w-0 truncate">{item.title}</span>
                  <span className="tabular-nums text-fg/40">{item.score}%</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {result.errors.length > 0 && (
          <div className="mt-4">
            <h3 className="text-[12px] font-semibold text-fg/70">Errores conceptuales detectados</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-fg/60">
              {result.errors.map((error, index) => (
                <li key={`${error}-${index}`}>{error}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4">
          <h3 className="text-[12px] font-semibold text-fg/70">Recomendaciones</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-fg/60">
            {result.recommendations.map((item, index) => (
              <li key={`${item}-${index}`}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-t border-line/60 pt-3">
          {result.weakSections.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={() => onReview(result.weakSections[0].id)}>
              <Sparkles size={14} /> Repasar subtemas débiles
            </button>
          )}
          <button className="btn btn-sm" onClick={onRetake} disabled={busy}>
            <RotateCcw size={14} /> Volver a presentar
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Volver a la tutoría</button>
        </div>

        <details className="mt-4">
          <summary className="cursor-pointer text-[11.5px] text-fg/45">Ver corrección pregunta por pregunta</summary>
          <div className="mt-2 space-y-2">
            {result.questions.map((question) => (
              <div key={question.id} className="rounded-xl border border-line/60 p-3">
                <p className="text-[12px] text-fg/75">
                  {question.position}. {question.prompt}
                </p>
                <p className="mt-1 text-[11.5px] text-fg/50">
                  Tu respuesta: «{question.answerText || 'sin respuesta'}»
                </p>
                <p className="mt-1 text-[11.5px] text-fg/50">
                  {question.verdict === 'correct'
                    ? 'Correcta.'
                    : question.feedback || 'Revisa este subtema en la tutoría.'}
                </p>
                {question.expected && (
                  <p className="mt-1 text-[11px] text-fg/40">Idea esperada: {question.expected}</p>
                )}
              </div>
            ))}
          </div>
        </details>
      </section>
    );
  }

  if (!view) {
    return (
      <section className="card p-5">
        <p className="text-[13px] text-fg/55">Preparando el examen final…</p>
      </section>
    );
  }

  if (view.exam.status === 'completed') {
    return (
      <section className="card p-5">
        <h2 className="font-display text-lg text-fg">Examen final terminado</h2>
        <p className="mt-1 text-[12.5px] text-fg/55">
          Tus respuestas están guardadas. Consulta la nota, el desglose y las recomendaciones.
        </p>
        <button className="btn btn-primary btn-sm mt-3" onClick={onResult} disabled={busy}>
          Ver resultado
        </button>
      </section>
    );
  }

  const question = view.next;
  const answered = view.progress.answered;
  const total = view.progress.total;
  const percent = total ? Math.round((answered / total) * 100) : 0;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg/40">Examen final</p>
          <h2 className="mt-1 font-display text-lg text-fg">Todo el documento, sin pistas</h2>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose}>Salir del examen</button>
      </div>

      <div className="mt-3">
        <div className="flex items-center justify-between text-[10.5px] text-fg/40">
          <span>Pregunta {Math.min(answered + 1, total)} de {total}</span>
          <span>{percent}%</span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fg/[.07]">
          <div className="h-full rounded-full bg-ink transition-all dark:bg-fg" style={{ width: `${Math.max(percent, 2)}%` }} />
        </div>
      </div>

      <p className="mt-3 text-[10.5px] text-fg/40">
        Durante el examen no se muestran respuestas ni correcciones. Al terminar recibirás tu nota sobre 20.
      </p>

      {question ? (
        <div className="mt-4 space-y-3">
          <p className="text-[15px] leading-relaxed text-fg/85">{question.prompt}</p>
          {question.options.length > 0 ? (
            <div className="grid gap-2">
              {question.options.map((option, index) => (
                <button
                  key={`${question.id}-${index}`}
                  onClick={() => onChoice(index)}
                  className={cn(
                    'flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-[13px] transition-colors',
                    choice === index
                      ? 'border-fg/45 bg-fg/[.055] text-fg'
                      : 'border-line text-fg/65 hover:bg-fg/[.03]',
                  )}
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px]">
                    {String.fromCharCode(65 + index)}
                  </span>
                  {option}
                </button>
              ))}
            </div>
          ) : (
            <textarea
              className="input min-h-[110px] w-full resize-y"
              placeholder="Responde con tus palabras, sin mirar el texto."
              value={answer}
              onChange={(event) => onAnswer(event.target.value)}
              disabled={busy}
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary btn-sm" onClick={onSubmit} disabled={busy}>
              <ArrowRight size={14} /> Enviar y continuar
            </button>
            <span className="text-[11px] text-fg/35">
              {question.options.length > 0 ? 'Elige una opción.' : 'Sin pistas ni corrección hasta el final.'}
            </span>
          </div>
        </div>
      ) : (
        <p className="mt-4 text-[13px] text-fg/55">No quedan preguntas en este examen.</p>
      )}
    </section>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl border border-line/60 px-3 py-2">
      <p className={cn('font-display text-lg leading-none', tone)}>{value}</p>
      <p className="mt-1 text-[10.5px] uppercase tracking-wider text-fg/35">{label}</p>
    </div>
  );
}
