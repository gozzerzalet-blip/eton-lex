import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowRight, BookOpen, CheckCircle2, ChevronRight, CircleHelp, FileText, Loader2,
  Mic, MicOff, RotateCcw, SkipForward, Sparkles, Square, Volume2, XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, KIND_LABEL, MODE_INFO, VERDICT_INFO, type HermesAllQuestions, type HermesAnswerResponse,
  type HermesExamView, type HermesProgressSummary, type HermesPublicQuestion, type HermesQuestionKind,
  type HermesResult, type HermesStudyMode, type HermesVerdict,
} from '../lib/hermes';
import { useHermesVoice, isSpeechRecognitionSupported } from '../lib/useHermesVoice';
import { type HermesState } from '../components/HermesAvatar';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { Badge, EmptyState, SectionHeader, Skeleton } from '../components/ui';
import { CitationList } from './HermesChat';
import { cn } from '../lib/utils';

type Screen = 'setup' | 'run' | 'result' | 'all';

const ORAL_TYPES: HermesQuestionKind[] = ['open', 'definition', 'reasoning'];
const ALL_TYPES: HermesQuestionKind[] = ['multiple', 'truefalse', 'cloze', 'open', 'definition', 'reasoning'];

export default function HermesExams() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const examId = searchParams.get('exam');
  const presetDocument = searchParams.get('document') ?? '';

  const [screen, setScreen] = useState<Screen>('setup');
  const [exam, setExam] = useState<HermesExamView | null>(null);
  const [allQuestions, setAllQuestions] = useState<HermesAllQuestions | null>(null);
  const presentationRef = useRef<'one' | 'all'>('one');
  const skipLoadRef = useRef(false);
  const [question, setQuestion] = useState<HermesPublicQuestion | null>(null);
  const [progress, setProgress] = useState<HermesProgressSummary | null>(null);
  const [feedback, setFeedback] = useState<HermesAnswerResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<HermesResult | null>(null);
  const [loadingExam, setLoadingExam] = useState(false);

  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: hermes.documents });
  const exams = useQuery({ queryKey: ['hermes', 'exams'], queryFn: hermes.exams });
  const profile = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const voice = useHermesVoice();
  const recognitionSupported = isSpeechRecognitionSupported();

  const [avatarState, setAvatarState] = useState<HermesState>('idle');
  const [answerText, setAnswerText] = useState('');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [confidence, setConfidence] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const readyDocs = (documents.data?.documents ?? []).filter((doc) => doc.status === 'ready');

  useEffect(() => {
    if (!examId) {
      setScreen('setup');
      setExam(null);
      setResult(null);
      setQuestion(null);
      return;
    }
    if (skipLoadRef.current) {
      skipLoadRef.current = false;
      return;
    }
    let active = true;
    setLoadingExam(true);
    (async () => {
      const view = await hermes.exam(examId);
      if (!active) return;
      if (view.exam.status === 'completed') {
        const data = await hermes.result(examId);
        if (!active) return;
        setResult(data);
        setExam(view);
        setScreen('result');
      } else {
        setExam(view);
        setProgress(view.progress);
        setQuestion(view.next);
        setFeedback(null);
        setAnswerText('');
        setSelectedIndex(null);
        setScreen('run');
      }
      setAvatarState('idle');
    })()
      .catch((err: Error) => toast.error(err.message))
      .finally(() => active && setLoadingExam(false));
    return () => {
      active = false;
      voice.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId]);

  // La pregunta oral se lee en voz alta cuando aparece, sin solaparse con otra.
  useEffect(() => {
    if (screen !== 'run' || !question || feedback) return;
    if (exam?.exam.format !== 'oral') return;
    const settings = profile.data?.profile;
    voice.speak(question.prompt, {
      voiceUri: settings?.voiceUri ?? null,
      rate: settings?.voiceRate ?? 1,
      pitch: settings?.voicePitch ?? 1,
      lang: settings?.voiceLang ?? 'es-PE',
      onStart: () => setAvatarState('speaking'),
      onEnd: () => setAvatarState('idle'),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question?.id, screen, feedback, exam?.exam.format, profile.data?.profile.voiceUri]);

  const createExam = useMutation({
    mutationFn: hermes.createExam,
    onSuccess: async (view) => {
      setExam(view);
      setProgress(view.progress);
      setQuestion(view.next);
      setFeedback(null);
      setAnswerText('');
      setSelectedIndex(null);
      skipLoadRef.current = true;
      setSearchParams({ exam: view.exam.id }, { replace: true });
      if (view.note) toast.info(view.note, { duration: 6000 });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'exams'] });
      if (presentationRef.current === 'all' && view.exam.format === 'written') {
        try {
          const data = await hermes.questions(view.exam.id);
          setAllQuestions(data);
          setScreen('all');
          return;
        } catch (err) {
          toast.error((err as Error).message);
        }
      }
      setScreen('run');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const startListening = async () => {
    if (!recognitionSupported) {
      toast.error('Este navegador no ofrece reconocimiento de voz. Escribe tu respuesta.');
      return;
    }
    if (voice.speaking) voice.stop();
    setListening(true);
    setAvatarState('listening');
    try {
      const result = await voice.listen({ lang: profile.data?.profile.voiceLang ?? 'es-PE' });
      setAnswerText(result.transcript);
      setConfidence(result.confidence);
      setAvatarState('idle');
      if (result.confidence !== null && result.confidence < 0.45) {
        toast.warning('La transcripción puede tener errores. Revísala y corrígela antes de enviar.');
      }
    } catch (err) {
      toast.error((err as Error).message);
      setAvatarState('error');
      window.setTimeout(() => setAvatarState('idle'), 1600);
    } finally {
      setListening(false);
    }
  };

  const submitAnswer = async (unclear = false) => {
    if (!exam || !question || submitting) return;
    if (!unclear) {
      const hasChoice = selectedIndex !== null;
      const hasText = answerText.trim().length > 0;
      if (!hasChoice && !hasText) {
        toast.error(exam.exam.format === 'oral' ? 'Dicta tu respuesta o escríbela antes de enviarla.' : 'Responde la pregunta antes de continuar.');
        return;
      }
    }
    setSubmitting(true);
    setAvatarState('thinking');
    voice.stop();
    try {
      const response = await hermes.answer(exam.exam.id, {
        questionId: question.id,
        answerText: unclear ? '' : answerText,
        answerIndex: unclear ? null : selectedIndex,
        unclear,
        transcriptConfidence: unclear ? null : confidence,
      });
      setNotice(response.message ?? null);
      if (!response.recorded) {
        setAvatarState('partial');
        return;
      }
      setFeedback(response);
      setProgress(response.progress);
      if (response.verdict) {
        setAvatarState(response.verdict as HermesState);
        if (profile.data?.profile && response.feedback) {
          voice.speak(response.feedback, {
            voiceUri: profile.data.profile.voiceUri,
            rate: profile.data.profile.voiceRate,
            pitch: profile.data.profile.voicePitch,
            lang: profile.data.profile.voiceLang,
            onStart: () => setAvatarState(response.verdict as HermesState),
            onEnd: () => setAvatarState('idle'),
          });
        }
      } else {
        setAvatarState('idle');
      }
      queryClient.invalidateQueries({ queryKey: ['hermes', 'exams'] });
    } catch (err) {
      toast.error((err as Error).message);
      setAvatarState('error');
    } finally {
      setSubmitting(false);
    }
  };

  const skipQuestion = async () => {
    if (!exam || !question || submitting || listening) return;
    setSubmitting(true);
    voice.stop();
    setAvatarState('surprised');
    try {
      const response = await hermes.skipQuestion(exam.exam.id, question.id);
      setProgress(response.progress);
      setNotice('Pregunta saltada. Queda anotada para repasarla al final.');
      queryClient.invalidateQueries({ queryKey: ['hermes', 'exams'] });
      if (response.finished) {
        const data = await hermes.finish(exam.exam.id);
        setResult(data);
        setScreen('result');
        setAvatarState('finished');
        queryClient.invalidateQueries({ queryKey: ['hermes', 'progress'] });
        return;
      }
      setQuestion(response.next);
      setFeedback(null);
      setAnswerText('');
      setSelectedIndex(null);
      setConfidence(null);
      setAvatarState('idle');
    } catch (err) {
      toast.error((err as Error).message);
      setAvatarState('error');
    } finally {
      setSubmitting(false);
    }
  };

  const continueExam = async () => {
    if (!exam) return;
    if (feedback?.finished) {
      setSubmitting(true);
      try {
        const data = await hermes.finish(exam.exam.id);
        setResult(data);
        setScreen('result');
        setAvatarState('finished');
        queryClient.invalidateQueries({ queryKey: ['hermes', 'exams'] });
        queryClient.invalidateQueries({ queryKey: ['hermes', 'progress'] });
      } catch (err) {
        toast.error((err as Error).message);
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const next = feedback?.next ?? null;
    setQuestion(next);
    setFeedback(null);
    setAnswerText('');
    setSelectedIndex(null);
    setConfidence(null);
    setNotice(null);
    setAvatarState('idle');
  };

  const practiceFailed = async () => {
    if (!result) return;
    try {
      const view = await hermes.practiceFailed(result.exam.id);
      setExam(view);
      setProgress(view.progress);
      setQuestion(view.next);
      setFeedback(null);
      setResult(null);
      setAnswerText('');
      setSelectedIndex(null);
      setScreen('run');
      skipLoadRef.current = true;
      setSearchParams({ exam: view.exam.id }, { replace: true });
      toast.success('Práctica creada solo con las preguntas que necesitas reforzar.');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const restart = () => {
    setExam(null);
    setQuestion(null);
    setResult(null);
    setFeedback(null);
    setScreen('setup');
    setSearchParams({}, { replace: true });
    setAvatarState('idle');
  };

  const speakQuestion = () => {
    if (!question) return;
    const settings = profile.data?.profile;
    voice.speak(question.prompt, {
      voiceUri: settings?.voiceUri ?? null,
      rate: settings?.voiceRate ?? 1,
      pitch: settings?.voicePitch ?? 1,
      lang: settings?.voiceLang ?? 'es-PE',
      onStart: () => setAvatarState('speaking'),
      onEnd: () => setAvatarState('idle'),
    });
  };

  if (loadingExam) {
    return (
      <div className="w-full max-w-4xl py-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="mt-4 h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl">
      <SectionHeader
        eyebrow="Hermes"
        title={screen === 'result' ? 'Resultado del examen' : screen === 'run' ? 'Examen en curso' : 'Cuestionarios'}
        description={
          screen === 'result'
            ? 'Corrección basada únicamente en tu documento, con la página para comprobarlo.'
            : screen === 'run'
              ? 'Una pregunta a la vez. En los exámenes orales Hermes te la lee y tú respondes hablando.'
              : 'Elige el documento, el tipo de examen y cuántas preguntas quieres. Todo se genera del texto real.'
        }
        action={
          screen !== 'setup' ? (
            <button className="btn btn-sm" onClick={restart}>
              <RotateCcw size={13} /> Nuevo examen
            </button>
          ) : (
            <Link to="/hermes/progreso" className="btn btn-sm">
              Ver progreso <ArrowRight size={13} />
            </Link>
          )
        }
      />

      {screen === 'setup' && (
        <SetupForm
          readyDocs={readyDocs}
          presetDocument={presetDocument}
          loadingDocs={documents.isLoading}
          creating={createExam.isPending}
          onCreate={(input, presentation) => {
            presentationRef.current = presentation;
            createExam.mutate(input);
          }}
          exams={exams.data?.exams ?? []}
          onOpen={(id) => setSearchParams({ exam: id })}
        />
      )}

      {screen === 'run' && exam && question && (
        <div className="mt-4 space-y-3">
          <div className="card flex flex-wrap items-center gap-3 px-4 py-3">
            <span className="flex min-w-0 items-center gap-2 text-[12px] text-fg/55">
              <FileText size={14} /> <span className="truncate">{exam.exam.documentName}</span>
            </span>
            <Badge tone="neutral">{exam.exam.format === 'oral' ? 'Oral' : 'Escrito'}</Badge>
            <Badge tone="neutral">{MODE_INFO[exam.exam.studyMode]?.label ?? exam.exam.studyMode}</Badge>
            <span className="ml-auto text-[12px] tabular-nums text-fg/50">
              {progress ? `${progress.answered + 1} / ${progress.total}` : ''}
            </span>
          </div>

          <div className="h-1.5 overflow-hidden rounded-full bg-fg/[.06]">
            <div
              className="h-full rounded-full bg-fg/70 transition-all duration-500"
              style={{ width: `${progress ? Math.round((progress.answered / Math.max(1, progress.total)) * 100) : 0}%` }}
            />
          </div>

          <div className="card p-4 sm:p-6">
            {exam.exam.format === 'oral' && (
              <div className="mb-4 flex flex-col items-center">
                <HermesTutorAvatar size={168} state={avatarState} />
                <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-fg/35">
                  {avatarState === 'speaking'
                    ? 'Hermes está hablando'
                    : avatarState === 'listening'
                      ? 'Hermes te escucha'
                      : avatarState === 'thinking'
                        ? 'Hermes está evaluando'
                        : avatarState === 'correct'
                          ? 'Respuesta correcta'
                          : avatarState === 'incorrect'
                            ? 'Vamos a repasarlo'
                            : 'Examen oral'}
                </p>
              </div>
            )}
            <div className="flex items-start gap-4">
              {exam.exam.format !== 'oral' && (
                <div className="hidden shrink-0 sm:block">
                  <HermesTutorAvatar size={92} state={avatarState} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">{KIND_LABEL[question.kind]}</Badge>
                  <span className="text-[11px] text-fg/40">
                    Pregunta {question.position}
                    {question.page ? ` · pág. ${question.page}` : ''}
                  </span>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed text-fg/90">{question.prompt}</p>

                {/* Voz de la pregunta: un botón estable para que Hermes la lea y
                    otro para detenerla. Funciona igual en exámenes escritos y
                    orales; nunca cambia la voz configurada. */}
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line/70 bg-fg/[.02] p-2.5">
                  <button className="btn btn-sm" onClick={speakQuestion} disabled={listening}>
                    <Volume2 size={13} /> Hermes lee la pregunta
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={voice.stop}
                    disabled={!voice.speaking && !voice.preparing}
                  >
                    <Square size={12} /> Detener voz
                  </button>
                  {voice.preparing && <span className="text-[11px] text-fg/45">Preparando voz…</span>}
                </div>

                {exam.exam.format === 'oral' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className="btn btn-ghost btn-sm" onClick={() => void submitAnswer(true)} disabled={listening || submitting}>
                      <MicOff size={13} /> No se entendió
                    </button>
                  </div>
                )}
                {voice.error && (
                  <p className="mt-3 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-300">
                    {voice.error}
                  </p>
                )}
              </div>
            </div>

            {feedback ? (
              <FeedbackPanel
                feedback={feedback}
                examMode={exam.exam.studyMode === 'examen'}
                onContinue={continueExam}
                submitting={submitting}
                progress={feedback.progress}
              />
            ) : (
              <div className="mt-5">
                {question.options.length > 0 ? (
                  <div className="grid gap-2">
                    {question.options.map((option, index) => (
                      <button
                        key={`${question.id}-${index}`}
                        onClick={() => setSelectedIndex(index)}
                        className={cn(
                          'flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-[13px] transition-colors',
                          selectedIndex === index
                            ? 'border-fg/45 bg-fg/[.055] text-fg'
                            : 'border-line/70 text-fg/70 hover:bg-fg/[.03]',
                        )}
                      >
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px]">
                          {String.fromCharCode(65 + index)}
                        </span>
                        <span>{option}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <label className="block">
                    <span className="label">
                      {exam.exam.format === 'oral' ? 'Transcripción de tu respuesta (revísala antes de enviar)' : 'Tu respuesta'}
                    </span>
                    <textarea
                      className="input min-h-[130px] resize-y text-[13px] leading-relaxed"
                      value={answerText}
                      onChange={(event) => {
                        setAnswerText(event.target.value);
                        setConfidence(null);
                      }}
                      placeholder={
                        exam.exam.format === 'oral'
                          ? 'Pulsa el micrófono y responde hablando. También puedes escribir aquí.'
                          : 'Responde con tus propias palabras. Hermes evalúa el significado, no la redacción literal.'
                      }
                    />
                  </label>
                )}

                {notice && (
                  <p className="mt-3 rounded-xl bg-sky-500/10 px-3 py-2 text-[12px] text-sky-800 dark:text-sky-300">{notice}</p>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {exam.exam.format === 'oral' && (
                    <>
                      <button
                        className={cn('btn btn-sm', listening && 'btn-primary')}
                        onClick={startListening}
                        disabled={listening || submitting}
                      >
                        {listening ? <Loader2 size={14} className="animate-spin" /> : recognitionSupported ? <Mic size={14} /> : <MicOff size={14} />}
                        {listening ? 'Escuchando…' : 'Responder hablando'}
                      </button>
                      {answerText.trim() && (
                        <button className="btn btn-ghost btn-sm" onClick={() => setAnswerText('')} disabled={listening}>
                          Volver a grabar
                        </button>
                      )}
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => void submitAnswer(true)}
                        disabled={submitting || listening}
                        title="No se entendió el audio: no se registra ningún intento"
                      >
                        No se entendió, repetir
                      </button>
                    </>
                  )}
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => void skipQuestion()}
                    disabled={submitting || listening}
                    title="Saltar esta pregunta; quedará anotada para repasar"
                  >
                    <SkipForward size={13} /> Saltar pregunta
                  </button>
                  <button
                    className="btn btn-primary btn-sm ml-auto"
                    onClick={() => void submitAnswer(false)}
                    disabled={submitting || listening || (selectedIndex === null && !answerText.trim())}
                  >
                    {submitting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    Responder
                  </button>
                </div>

                {!recognitionSupported && exam.exam.format === 'oral' && (
                  <p className="mt-3 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11.5px] text-amber-800 dark:text-amber-300">
                    Este navegador no permite reconocimiento de voz. Puedes escribir tu respuesta oral y Hermes la
                    evaluará igual; la síntesis de voz sí funciona si el navegador la ofrece.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {screen === 'all' && exam && allQuestions && (
        <AllQuestionsForm
          data={allQuestions}
          onFinished={(data) => {
            setResult(data);
            setScreen('result');
            setAvatarState('finished');
            queryClient.invalidateQueries({ queryKey: ['hermes', 'exams'] });
            queryClient.invalidateQueries({ queryKey: ['hermes', 'progress'] });
          }}
        />
      )}

      {screen === 'result' && result && (
        <ResultView
          result={result}
          onPracticeFailed={practiceFailed}
          onRestart={restart}
          onPracticeAgain={() => setSearchParams({ document: result.exam.documentId })}
        />
      )}
    </div>
  );
}

function SetupForm({
  readyDocs,
  presetDocument,
  loadingDocs,
  creating,
  onCreate,
  exams,
  onOpen,
}: {
  readyDocs: Array<{ id: string; name: string; format: string; pages: number | null; chunks: number }>;
  presetDocument: string;
  loadingDocs: boolean;
  creating: boolean;
  onCreate: (input: {
    documentId: string;
    format: 'written' | 'oral';
    studyMode: HermesStudyMode;
    difficulty: 'facil' | 'intermedio' | 'dificil';
    questionCount: number;
    types: HermesQuestionKind[];
    section?: string;
    scope?: 'all' | 'random';
  }, presentation: 'one' | 'all') => void;
  exams: Array<{
    id: string; documentName: string; format: 'written' | 'oral'; status: 'active' | 'completed';
    score: number | null; total: number; answered: number; createdAt: string;
  }>;
  onOpen: (id: string) => void;
}) {
  const [documentId, setDocumentId] = useState(presetDocument);
  const [format, setFormat] = useState<'written' | 'oral'>('written');
  const [studyMode, setStudyMode] = useState<HermesStudyMode>('repaso');
  const [difficulty, setDifficulty] = useState<'facil' | 'intermedio' | 'dificil'>('intermedio');
  const [questionCount, setQuestionCount] = useState(8);
  const [types, setTypes] = useState<HermesQuestionKind[]>([]);
  const [section, setSection] = useState('');
  const [scope, setScope] = useState<'all' | 'random'>('all');
  const [presentation, setPresentation] = useState<'one' | 'all'>('one');

  useEffect(() => {
    if (presetDocument && readyDocs.some((doc) => doc.id === presetDocument)) setDocumentId(presetDocument);
  }, [presetDocument, readyDocs]);

  const selectedDoc = readyDocs.find((doc) => doc.id === documentId) ?? readyDocs[0] ?? null;

  const toggleType = (kind: HermesQuestionKind) => {
    setTypes((current) =>
      current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind],
    );
  };

  const start = () => {
    const doc = selectedDoc;
    if (!doc) {
      toast.error('Primero sube un documento con texto legible.');
      return;
    }
    onCreate({
      documentId: doc.id,
      format,
      studyMode,
      difficulty,
      questionCount,
      types: format === 'oral' ? ORAL_TYPES : types,
      section,
      scope,
    }, format === 'oral' ? 'one' : presentation);
  };

  return (
    <div className="mt-4 space-y-4">
      {loadingDocs ? (
        <Skeleton className="h-56 w-full" />
      ) : readyDocs.length === 0 ? (
        <EmptyState
          icon={<FileText size={22} />}
          title="Necesitas un documento con texto"
          description="Los exámenes se generan únicamente con el contenido de tus archivos. Sube un PDF con texto, un DOCX o un TXT."
          action={<Link to="/hermes/documentos" className="btn btn-primary btn-sm">Subir documento</Link>}
        />
      ) : (
        <div className="card p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="label">Documento</span>
              <select className="input" value={selectedDoc?.id ?? ''} onChange={(event) => setDocumentId(event.target.value)}>
                {readyDocs.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name} · {doc.format} · {doc.chunks} fragmento(s)
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className="label">Formato</span>
              <div className="flex gap-2">
                {(['written', 'oral'] as const).map((value) => (
                  <button
                    key={value}
                    onClick={() => setFormat(value)}
                    className={cn('chip flex-1 justify-center', format === value && 'chip-active')}
                  >
                    {value === 'written' ? 'Escrito' : 'Oral'}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-fg/40">
                {format === 'written'
                  ? 'Preguntas en pantalla, con corrección y explicación por pregunta.'
                  : 'Hermes lee cada pregunta en voz alta y evalúa lo que respondes hablando.'}
              </p>
            </div>

            <label className="block">
              <span className="label">Modo de estudio</span>
              <select className="input" value={studyMode} onChange={(event) => setStudyMode(event.target.value as HermesStudyMode)}>
                {(Object.keys(MODE_INFO) as HermesStudyMode[]).map((mode) => (
                  <option key={mode} value={mode}>{MODE_INFO[mode].label}</option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-fg/40">{MODE_INFO[studyMode].description}</p>
            </label>

            <div>
              <span className="label">Dificultad</span>
              <div className="flex gap-2">
                {(['facil', 'intermedio', 'dificil'] as const).map((value) => (
                  <button
                    key={value}
                    onClick={() => setDifficulty(value)}
                    className={cn('chip flex-1 justify-center capitalize', difficulty === value && 'chip-active')}
                  >
                    {value === 'facil' ? 'Fácil' : value === 'dificil' ? 'Difícil' : 'Intermedio'}
                  </button>
                ))}
              </div>
            </div>

            <label className="block">
              <span className="label">Número de preguntas: {questionCount}</span>
              <input
                type="range"
                min={1}
                max={20}
                step={1}
                value={questionCount}
                onChange={(event) => setQuestionCount(Number(event.target.value))}
                className="w-full accent-[#0a0a0b]"
              />
              <div className="flex justify-between text-[10px] text-fg/35"><span>1</span><span>20</span></div>
            </label>

            <label className="block">
              <span className="label">Sección (opcional)</span>
              <input
                className="input"
                value={section}
                onChange={(event) => setSection(event.target.value)}
                placeholder="Ej. «Capítulo II» o «Responsabilidad civil»"
              />
            </label>

            <div>
              <span className="label">Cobertura</span>
              <div className="flex gap-2">
                {(['all', 'random'] as const).map((value) => (
                  <button
                    key={value}
                    onClick={() => setScope(value)}
                    className={cn('chip flex-1 justify-center', scope === value && 'chip-active')}
                  >
                    {value === 'all' ? 'Todo el documento' : 'Fragmentos al azar'}
                  </button>
                ))}
              </div>
            </div>

            {format === 'written' && (
              <div className="sm:col-span-2">
                <span className="label">Presentación</span>
                <div className="flex gap-2">
                  {(['one', 'all'] as const).map((value) => (
                    <button
                      key={value}
                      onClick={() => setPresentation(value)}
                      className={cn('chip flex-1 justify-center', presentation === value && 'chip-active')}
                    >
                      {value === 'one' ? 'Una pregunta por vez' : 'Todas y responder al final'}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-fg/40">
                  {presentation === 'one'
                    ? 'Ves la corrección después de cada respuesta (salvo en modo examen).'
                    : 'Ves todas las preguntas juntas y la corrección se muestra al enviar el examen completo.'}
                </p>
              </div>
            )}

            {format === 'written' && (
              <div className="sm:col-span-2">
                <span className="label">Tipos de pregunta (si no eliges, el modo decide)</span>
                <div className="flex flex-wrap gap-2">
                  {ALL_TYPES.map((kind) => (
                    <button
                      key={kind}
                      onClick={() => toggleType(kind)}
                      className={cn('chip', types.includes(kind) && 'chip-active')}
                    >
                      {KIND_LABEL[kind]}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button className="btn btn-primary" onClick={start} disabled={creating}>
              {creating ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
              {creating ? 'Generando preguntas del documento…' : 'Comenzar examen'}
            </button>
            <p className="text-[11px] text-fg/40">
              La generación puede tardar unos segundos. Si el proveedor de IA no responde, Hermes usa frases
              literales del documento en lugar de inventar preguntas.
            </p>
          </div>
        </div>
      )}

      <div className="card p-4 sm:p-5">
        <h2 className="font-display text-lg text-fg">Historial de exámenes</h2>
        <div className="mt-3 space-y-1.5">
          {exams.length === 0 && <p className="py-4 text-center text-[12px] text-fg/40">Aún no hay exámenes.</p>}
          {exams.map((exam) => (
            <button
              key={exam.id}
              onClick={() => onOpen(exam.id)}
              className="flex w-full items-center gap-3 rounded-xl border border-line/60 px-3 py-2.5 text-left transition-colors hover:bg-fg/[.03]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-fg/[.05] text-fg/60">
                {exam.format === 'oral' ? <Mic size={15} /> : <CircleHelp size={15} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-fg/85">{exam.documentName}</span>
                <span className="block text-[11px] text-fg/40">
                  {exam.format === 'oral' ? 'Oral' : 'Escrito'} · {exam.answered}/{exam.total} respondidas
                </span>
              </span>
              <span className="text-[12px] tabular-nums text-fg/60">
                {exam.status === 'completed' && exam.score !== null ? `${exam.score}%` : 'En curso'}
              </span>
              <ChevronRight size={14} className="text-fg/25" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function AllQuestionsForm({
  data,
  onFinished,
}: {
  data: HermesAllQuestions;
  onFinished: (result: HermesResult) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, { text: string; index: number | null }>>({});
  const [busy, setBusy] = useState(false);
  const answeredCount = data.questions.filter((question) => {
    const answer = answers[question.id];
    return Boolean(answer && (answer.index !== null || answer.text.trim().length > 0));
  }).length;
  const allAnswered = answeredCount === data.questions.length;

  const submitAll = async () => {
    if (!allAnswered || busy) return;
    setBusy(true);
    try {
      for (const question of data.questions) {
        if (question.saved) continue;
        const answer = answers[question.id];
        if (!answer) continue;
        await hermes.answer(data.exam.id, {
          questionId: question.id,
          answerText: answer.text,
          answerIndex: answer.index,
        });
      }
      const result = await hermes.finish(data.exam.id);
      onFinished(result);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="card flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="flex min-w-0 items-center gap-2 text-[12px] text-fg/55">
          <FileText size={14} /> <span className="truncate">{data.exam.documentName}</span>
        </span>
        <Badge tone="neutral">Escrito</Badge>
        <Badge tone="neutral">{MODE_INFO[data.exam.studyMode]?.label ?? data.exam.studyMode}</Badge>
        <span className="ml-auto text-[12px] tabular-nums text-fg/50">
          {answeredCount} / {data.questions.length} respondidas
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-fg/[.06]">
        <div
          className="h-full rounded-full bg-fg/70 transition-all duration-500"
          style={{ width: `${Math.round((answeredCount / Math.max(1, data.questions.length)) * 100)}%` }}
        />
      </div>

      {data.questions.map((question) => {
        const answer = answers[question.id] ?? { text: '', index: null };
        return (
          <article key={question.id} className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{KIND_LABEL[question.kind]}</Badge>
              <span className="text-[11px] text-fg/40">
                Pregunta {question.position}
                {question.page ? ` · pág. ${question.page}` : ''}
              </span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-fg/90">{question.prompt}</p>
            {question.options.length > 0 ? (
              <div className="mt-3 grid gap-2">
                {question.options.map((option, index) => (
                  <button
                    key={`${question.id}-all-${index}`}
                    onClick={() => setAnswers((prev) => ({ ...prev, [question.id]: { ...answer, index } }))}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[13px] transition-colors',
                      answer.index === index
                        ? 'border-fg/45 bg-fg/[.055] text-fg'
                        : 'border-line/70 text-fg/70 hover:bg-fg/[.03]',
                    )}
                  >
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px]">
                      {String.fromCharCode(65 + index)}
                    </span>
                    <span>{option}</span>
                  </button>
                ))}
              </div>
            ) : (
              <textarea
                className="input mt-3 min-h-[100px] resize-y text-[13px] leading-relaxed"
                value={answer.text}
                onChange={(event) =>
                  setAnswers((prev) => ({ ...prev, [question.id]: { ...answer, text: event.target.value } }))
                }
                placeholder="Responde con tus propias palabras."
              />
            )}
          </article>
        );
      })}

      <div className="card flex flex-wrap items-center gap-3 p-4">
        <button className="btn btn-primary" onClick={() => void submitAll()} disabled={!allAnswered || busy}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
          {busy ? 'Corrigiendo con el documento…' : 'Enviar examen completo'}
        </button>
        <p className="text-[11.5px] text-fg/45">
          {allAnswered
            ? 'Al enviar se corrigen todas las respuestas y se muestra el resultado final.'
            : `Faltan ${data.questions.length - answeredCount} pregunta(s) por responder.`}
        </p>
      </div>
    </div>
  );
}

function FeedbackPanel({
  feedback,
  examMode,
  onContinue,
  submitting,
  progress,
}: {
  feedback: HermesAnswerResponse;
  examMode: boolean;
  onContinue: () => void;
  submitting: boolean;
  progress: HermesProgressSummary;
}) {
  const verdict = feedback.verdict ?? null;
  const info = verdict ? VERDICT_INFO[verdict as HermesVerdict] : null;
  return (
    <div className="mt-5 rounded-xl border border-line/70 bg-paper/60 p-4">
      {info ? (
        <p className={cn('flex items-center gap-2 text-[13px] font-medium', info.tone)}>
          {verdict === 'correct' ? <CheckCircle2 size={16} /> : verdict === 'incorrect' ? <XCircle size={16} /> : <AlertTriangle size={16} />}
          {info.label}
        </p>
      ) : (
        <p className="flex items-center gap-2 text-[13px] font-medium text-fg/70">
          <CheckCircle2 size={16} /> Respuesta registrada
        </p>
      )}

      {feedback.feedback && (
        <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-fg/75">{feedback.feedback}</p>
      )}

      {feedback.expected && verdict !== 'correct' && (
        <div className="mt-3 rounded-lg bg-fg/[.035] px-3 py-2 text-[12px] leading-relaxed text-fg/65">
          <p className="font-medium text-fg/80">Lo que consta en el documento</p>
          <p className="mt-1 whitespace-pre-wrap">{feedback.expected}</p>
        </div>
      )}

      {feedback.citations && feedback.citations.length > 0 && (
        <div className="mt-3">
          <CitationList citations={feedback.citations} />
        </div>
      )}

      {examMode && !feedback.finished && (
        <p className="mt-3 text-[11.5px] text-fg/40">
          En modo examen la corrección completa se muestra al terminar, para que no puedas ajustar respuestas
          con la respuesta del documento delante.
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className="btn btn-primary btn-sm" onClick={onContinue} disabled={submitting}>
          {submitting ? <Loader2 size={14} className="animate-spin" /> : null}
          {feedback.finished ? 'Ver resultados' : 'Continuar'}
        </button>
        <span className="text-[11px] text-fg/40">
          {progress.answered}/{progress.total} respondidas · {progress.correct} correctas · {progress.partial} parciales
        </span>
      </div>
    </div>
  );
}

function ResultView({
  result,
  onPracticeFailed,
  onRestart,
  onPracticeAgain,
}: {
  result: HermesResult;
  onPracticeFailed: () => void;
  onRestart: () => void;
  onPracticeAgain: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'failed'>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const score = result.progress.score;
  const questions = useMemo(
    () => (filter === 'failed'
      ? result.questions.filter((q) => q.verdict && q.verdict !== 'correct')
      : result.questions),
    [filter, result.questions],
  );
  const failedCount = result.questions.filter((q) => q.verdict && q.verdict !== 'correct').length;

  return (
    <div className="mt-4 space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-center gap-5">
          <HermesTutorAvatar size={110} state={score >= 70 ? 'finished' : 'partial'} />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-[0.18em] text-fg/40">
              {result.exam.format === 'oral' ? 'Examen oral' : 'Examen escrito'} · {result.exam.documentName}
            </p>
            <p className="mt-1 font-display text-4xl text-fg">{score}%</p>
            <p className="mt-1 text-[12.5px] text-fg/55">
              {result.progress.correct} correctas · {result.progress.partial} parciales · {result.progress.incorrect} incorrectas ·{' '}
              {result.progress.unclear} sin entender, de {result.progress.total}.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {failedCount > 0 && (
                <button className="btn btn-primary btn-sm" onClick={onPracticeFailed}>
                  <RotateCcw size={13} /> Repetir las {failedCount} falladas
                </button>
              )}
              <button className="btn btn-sm" onClick={onPracticeAgain}>
                <Sparkles size={13} /> Preparar otro examen
              </button>
              <button className="btn btn-ghost btn-sm" onClick={onRestart}>Volver al inicio</button>
            </div>
          </div>
        </div>
      </div>

      {result.weakTopics.length > 0 && (
        <div className="card p-4">
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.14em] text-fg/45">Temas por reforzar</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {result.weakTopics.map((topic) => (
              <Badge key={topic.section} tone="warn">
                {topic.section} · {topic.score}%
              </Badge>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-lg text-fg">Detalle pregunta por pregunta</h3>
        <div className="flex gap-1.5">
          <button className={cn('chip', filter === 'all' && 'chip-active')} onClick={() => setFilter('all')}>Todas</button>
          <button className={cn('chip', filter === 'failed' && 'chip-active')} onClick={() => setFilter('failed')}>
            Por reforzar ({failedCount})
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {questions.map((question) => {
          const info = question.verdict ? VERDICT_INFO[question.verdict] : null;
          const expanded = openId === question.id;
          return (
            <article key={question.id} className="card p-4">
              <button className="flex w-full items-start gap-3 text-left" onClick={() => setOpenId(expanded ? null : question.id)}>
                <span className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px]',
                  question.verdict === 'correct'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : question.verdict === 'partial'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : question.verdict
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-fg/[.06] text-fg/50')}
                >
                  {question.position}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-relaxed text-fg/85">{question.prompt}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-fg/40">
                    <Badge tone="neutral">{KIND_LABEL[question.kind]}</Badge>
                    {info && <span className={info.tone}>{info.label}</span>}
                    {question.page ? <span>· pág. {question.page}</span> : null}
                  </span>
                </span>
                <ChevronRight size={14} className={cn('mt-1 shrink-0 text-fg/25 transition-transform', expanded && 'rotate-90')} />
              </button>

              {expanded && (
                <div className="mt-3 space-y-3 border-t border-line/60 pt-3 text-[12.5px]">
                  {question.answerText ? (
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] text-fg/40">Tu respuesta</p>
                      <p className="mt-1 whitespace-pre-wrap text-fg/70">{question.answerText}</p>
                    </div>
                  ) : question.answerIndex !== null && question.options[question.answerIndex] ? (
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] text-fg/40">Tu respuesta</p>
                      <p className="mt-1 text-fg/70">{question.options[question.answerIndex]}</p>
                    </div>
                  ) : (
                    <p className="text-fg/40">Sin respuesta registrada.</p>
                  )}
                  {question.correctIndex !== null && question.options[question.correctIndex] && (
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] text-fg/40">Respuesta del documento</p>
                      <p className="mt-1 text-fg/70">{question.options[question.correctIndex]}</p>
                    </div>
                  )}
                  {question.feedback && (
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.12em] text-fg/40">Corrección de Hermes</p>
                      <p className="mt-1 whitespace-pre-wrap text-fg/70">{question.feedback}</p>
                    </div>
                  )}
                  {question.sourceText && (
                    <blockquote className="rounded-lg border-l-2 border-fg/25 bg-fg/[.03] px-3 py-2 text-[12px] italic text-fg/55">
                      «{question.sourceText}»
                    </blockquote>
                  )}
                  <CitationList citations={question.citations} />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
