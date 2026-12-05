import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  BookOpen, Check, ChevronRight, FileText, Lightbulb, Mic, MicOff, Pause, Play, RotateCcw,
  SkipForward, Sparkles, Volume2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, hermesTutor, formatBytes,
  type HermesDocument, type HermesExplainStep, type HermesTutorStage, type HermesTutorState,
  type HermesTutorStatus,
} from '../lib/hermes';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { type HermesState } from '../components/HermesAvatar';
import { useHermesVoice } from '../lib/useHermesVoice';
import { SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<HermesTutorStatus, string> = {
  pending: 'Pendiente',
  evaluating: 'En clase',
  understood: 'Aprendida',
  needs_review: 'Necesita refuerzo',
  skipped: 'Saltada',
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
  listening: 'Hermes te escucha',
  thinking: 'Hermes piensa',
  correct: 'Hermes confirma',
  partial: 'Hermes precisa la idea',
  incorrect: 'Hermes te acompaña',
  unclear: 'Hermes no te entendió',
  surprised: 'Hermes se sorprende',
  error: 'Hermes tuvo un problema',
  finished: '¡Felicitaciones!',
};

/** Orden obligatorio de la clase, visible para que el estudiante sepa dónde está. */
const STAGES: Array<{ id: HermesTutorStage; label: string; hint: string }> = [
  { id: 'simple', label: 'Entender', hint: 'Desde cero' },
  { id: 'legal', label: 'Lenguaje jurídico', hint: 'Términos correctos' },
  { id: 'check', label: 'Comprobar', hint: 'Una pregunta a la vez' },
  { id: 'memory', label: 'Memorizar', hint: 'Para el examen' },
];

const STAGE_INDEX: Record<HermesTutorStage, number> = { simple: 0, legal: 1, check: 2, memory: 3 };

const STAGE_FALLBACK_TEXT: Record<HermesTutorStage, string> = {
  simple: 'Vamos a entender esta idea desde cero, con un ejemplo de la vida real.',
  legal: 'Ahora la misma idea, con el término jurídico correcto.',
  check: 'Te hago una pregunta corta para comprobar que la idea principal quedó clara.',
  memory: 'Fijemos la definición, las palabras clave y una frase que puedas usar en el examen.',
};

export default function HermesTutor() {
  const qc = useQueryClient();
  const voice = useHermesVoice();
  const profile = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: hermes.documents });

  const ready = useMemo(
    () => (documents.data?.documents ?? []).filter((doc) => doc.status === 'ready'),
    [documents.data],
  );

  const [docId, setDocId] = useState(() => localStorage.getItem('hermes-tutor-doc') ?? '');
  const [answer, setAnswer] = useState('');
  const [avatar, setAvatar] = useState<HermesState>('idle');
  const [listening, setListening] = useState(false);
  const [showIndex, setShowIndex] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);

  useEffect(() => {
    if (docId) localStorage.setItem('hermes-tutor-doc', docId);
  }, [docId]);

  const stateQuery = useQuery({
    queryKey: ['hermes', 'tutor', docId],
    queryFn: () => hermesTutor.state(docId),
    enabled: Boolean(docId),
  });
  const state = stateQuery.data;
  const current = state?.current ?? null;

  useEffect(() => {
    if (!current) setAvatar('idle');
  }, [current?.id]);

  // Una sola configuración de voz para toda la aplicación: chat, tutoría,
  // exámenes y grupos leen exactamente los mismos ajustes del perfil.
  const speak = (text: string, mood: HermesState = 'speaking') => {
    const settings = profile.data?.profile;
    voice.stop();
    voice.speak(text, {
      voiceUri: settings?.voiceUri ?? null,
      rate: settings?.voiceRate ?? 1,
      pitch: settings?.voicePitch ?? 1,
      lang: settings?.voiceLang ?? 'es-PE',
      onStart: () => setAvatar(mood),
      onEnd: () => setAvatar((prev) => (prev === mood ? 'idle' : prev)),
    });
  };

  const applyState = (next: HermesTutorState) => qc.setQueryData(['hermes', 'tutor', docId], next);

  const explain = useMutation({
    mutationFn: (options: { sectionId?: string; step?: HermesExplainStep }) =>
      hermesTutor.explain(docId, options),
    onMutate: () => {
      setAvatar('thinking');
      setFeedbackNote(null);
    },
    onSuccess: (result) => {
      applyState(result.state);
      setNotice(null);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      if (result.fallback) {
        setNotice('El motor de lenguaje no está disponible ahora: te muestro el texto literal del documento.');
      }
      const text =
        result.stage === 'simple'
          ? result.simple
          : result.stage === 'legal'
            ? result.legal
            : result.stage === 'check'
              ? result.question
              : `${result.memory ?? ''}\n\nPalabras clave: ${(result.keywords ?? []).join(', ')}`;
      setAvatar(result.stage === 'memory' ? 'correct' : 'speaking');
      if (text?.trim()) speak(text, result.stage === 'memory' ? 'correct' : 'speaking');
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
      setFeedbackNote(result.feedback);
      const mood: HermesState =
        result.verdict === 'correct' ? 'correct' : result.verdict === 'partial' ? 'partial' : 'incorrect';
      setAvatar(mood);

      if (result.stage === 'memory') {
        speak(
          `${result.feedback}\n\n${result.memory ?? ''}\n\nPalabras clave: ${(result.keywords ?? []).join(', ')}`,
          'correct',
        );
      } else if (result.stage === 'simple' && result.reteach) {
        speak(`${result.feedback}\n\n${result.reteach}`, 'incorrect');
      } else {
        speak(`${result.feedback}\n\n${result.question ?? ''}`, mood);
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
      setFeedbackNote(null);
      if (result.done) return;
      if (result.next) {
        // Encadena el siguiente apartado sin obligar a reiniciar la clase.
        explain.mutate({ sectionId: result.next.id, step: 'simple' });
      } else {
        setAvatar('finished');
        speak(
          'Terminamos todo el documento. Cada apartado quedó entendido, explicado con términos jurídicos y fijado para el examen.',
          'finished',
        );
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
      setNotice('Apartado saltado. Queda anotado en “Lo que te falta”.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const busy = explain.isPending || answerMutation.isPending || complete.isPending || skip.isPending;

  const startMic = async () => {
    if (listening) return;
    setListening(true);
    setAvatar('listening');
    try {
      const result = await voice.listen({ lang: profile.data?.profile.voiceLang ?? 'es-PE' });
      setAnswer((prev) => `${prev} ${result.transcript}`.trim());
      setAvatar('idle');
    } catch (error) {
      toast.error((error as Error).message);
      setAvatar('idle');
    } finally {
      setListening(false);
    }
  };

  const currentText = (() => {
    if (!current) return '';
    if (current.stage === 'simple') return current.simple ?? STAGE_FALLBACK_TEXT.simple;
    if (current.stage === 'legal') return current.legal ?? STAGE_FALLBACK_TEXT.legal;
    if (current.stage === 'check') return current.question ?? STAGE_FALLBACK_TEXT.check;
    return `${current.memory ?? STAGE_FALLBACK_TEXT.memory}\n\nPalabras clave: ${current.keywords.join(', ')}`;
  })();

  if (!docId) {
    return (
      <div>
        <SectionHeader
          eyebrow="Hermes"
          title="Tutoría de estudio"
          description="Hermes te enseña el documento completo, apartado por apartado: primero desde cero, luego con términos jurídicos, después comprueba que entendiste y al final te ayuda a memorizarlo."
        />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {documents.isLoading && <Skeleton className="h-24 w-full" />}
          {!documents.isLoading && ready.length === 0 && (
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

  if (stateQuery.isLoading || !state) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const progress = state.progress;
  const finished = state.finished;
  const stageIndex = current ? STAGE_INDEX[current.stage] : -1;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader
          eyebrow="Tutoría de estudio"
          title={state.document.name}
          description={
            finished
              ? 'Terminaste todo el contenido de este documento.'
              : 'Una idea a la vez: entender, decirlo en jurídico, comprobar y memorizar.'
          }
        />
        <button className="btn btn-sm" onClick={() => { setDocId(''); voice.stop(); }}>
          <FileText size={14} /> Cambiar documento
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <section className="card relative overflow-hidden p-5 text-center">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-fg/[.03] to-transparent" />
            <div className="relative flex flex-col items-center">
              <HermesTutorAvatar size={190} state={avatar} />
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
                  {progress.understood} de {progress.total} apartados · {progress.covered}% explicado
                </p>
              </div>
            </div>
          </section>

          {finished ? (
            <section className="card p-5">
              <h2 className="font-display text-lg text-fg">Terminaste el documento completo</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-fg/55">
                Estudiaste las {progress.total} secciones de «{state.document.name}»: cada una con explicación
                sencilla, lenguaje jurídico, comprobación y fijación para el examen. Si quieres reforzar algo,
                revisa la lista de la derecha.
              </p>
              {state.weak.length > 0 && (
                <button
                  className="btn btn-primary btn-sm mt-4"
                  onClick={() => explain.mutate({ sectionId: state.weak[0].id, step: 'simple' })}
                  disabled={busy}
                >
                  <Sparkles size={14} /> Reforzar lo que me falta
                </button>
              )}
            </section>
          ) : (
            <section className="card p-5">
              {current && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider', STATUS_TONE[current.status])}>
                      {STATUS_LABEL[current.status]}
                    </span>
                    <span className="text-[11px] text-fg/40">
                      Sección {current.position + 1} de {progress.total}
                      {current.page ? ` · página ${current.page}` : ''}
                    </span>
                  </div>
                  <h2 className="mt-2 font-display text-xl leading-tight text-fg">{current.title}</h2>

                  {/* Ruta de la clase: siempre las mismas cuatro etapas. */}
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

                  {feedbackNote && current.stage === 'simple' && (
                    <p className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/[.06] px-3 py-2 text-[12px] leading-relaxed text-fg/70">
                      {feedbackNote}
                    </p>
                  )}

                  {current.stage === 'simple' && !current.simple && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="text-[13px] leading-relaxed text-fg/65">
                        {current.attempts > 0
                          ? 'La última vez nos quedamos aquí. Retomamos desde la explicación sencilla.'
                          : 'Empezamos desde cero: una idea cotidiana, un ejemplo y qué significa. Todavía no necesitas saber ningún término jurídico.'}
                      </p>
                      <button
                        className="btn btn-primary btn-sm mt-3"
                        onClick={() => explain.mutate({ sectionId: current.id, step: 'simple' })}
                        disabled={busy}
                      >
                        <Play size={14} /> {current.attempts > 0 ? 'Continuar la clase' : 'Empezar la clase'}
                      </button>
                    </div>
                  )}

                  {current.stage !== 'check' && (current.simple || current.legal || current.memory) && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/75">
                        {currentText}
                      </p>
                      {current.stage === 'memory' && current.keywords.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {current.keywords.map((keyword) => (
                            <span key={keyword} className="rounded-full bg-fg/[.06] px-2.5 py-1 text-[11px] text-fg/65">
                              {keyword}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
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
                      </div>

                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (answer.trim()) answerMutation.mutate(answer.trim());
                        }}
                        className="space-y-2"
                      >
                        <textarea
                          className="input min-h-[90px] w-full resize-y"
                          placeholder="Responde con tus palabras o usa el micrófono…"
                          value={answer}
                          onChange={(event) => setAnswer(event.target.value)}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="submit" className="btn btn-primary btn-sm" disabled={!answer.trim() || busy}>
                            <Check size={14} /> Enviar respuesta
                          </button>
                          <button
                            type="button"
                            className={cn('btn btn-sm', listening && 'ring-2 ring-sky-400/40')}
                            onClick={startMic}
                            disabled={listening || busy}
                          >
                            {listening ? <MicOff size={14} /> : <Mic size={14} />}
                            {listening ? 'Escuchando…' : 'Hablar'}
                          </button>
                        </div>
                        {feedbackNote && (
                          <p className="rounded-xl border border-amber-500/20 bg-amber-500/[.06] px-3 py-2 text-[12px] leading-relaxed text-fg/70">
                            {feedbackNote}
                          </p>
                        )}
                      </form>
                    </div>
                  )}

                  {/* Acciones según la etapa: nunca se salta la comprobación. */}
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-line/60 pt-3">
                    {current.stage === 'simple' && current.simple && (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => explain.mutate({ sectionId: current.id, step: 'legal' })}
                        disabled={busy}
                      >
                        Ya lo entendí: lenguaje jurídico <ChevronRight size={13} />
                      </button>
                    )}
                    {current.stage === 'legal' && (
                      <>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, step: 'check' })}
                          disabled={busy}
                        >
                          Comprobar lo que entendí <ChevronRight size={13} />
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, step: 'simple' })}
                          disabled={busy}
                        >
                          <RotateCcw size={13} /> Ver otra vez lo sencillo
                        </button>
                      </>
                    )}
                    {current.stage === 'memory' && (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => complete.mutate()}
                        disabled={busy}
                      >
                        <Check size={13} /> Ya puedo explicarlo
                      </button>
                    )}

                    <button
                      className="btn btn-sm"
                      onClick={() => speak(currentText, current.stage === 'memory' ? 'correct' : 'speaking')}
                      disabled={busy || !currentText}
                    >
                      <RotateCcw size={13} /> Repetir
                    </button>
                    {voice.speaking && !voice.paused && (
                      <button className="btn btn-sm" onClick={voice.pause}><Pause size={13} /> Pausar</button>
                    )}
                    {voice.paused && (
                      <button className="btn btn-sm" onClick={voice.resume}><Play size={13} /> Reanudar</button>
                    )}
                    {voice.speaking && (
                      <button className="btn btn-sm" onClick={voice.stop}><X size={13} /> Detener</button>
                    )}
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
                    {current.stage === 'check' && (
                      <button className="btn btn-ghost btn-sm" onClick={() => skip.mutate(current.id)} disabled={busy}>
                        <SkipForward size={13} /> Saltar apartado
                      </button>
                    )}
                  </div>

                  {notice && <p className="mt-2 text-[11.5px] text-fg/45">{notice}</p>}
                  {voice.error && (
                    <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-300">
                      {voice.error}
                    </p>
                  )}
                </>
              )}
            </section>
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
              <p className="mt-2 text-[12px] text-fg/45">Nada pendiente: ya aprendiste todas las secciones.</p>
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
            <h3 className="flex items-center gap-1.5 font-display text-[15px] text-fg"><Volume2 size={15} /> Voz</h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg/45">
              {voice.engine === 'neural'
                ? 'Hermes usa la misma voz neuronal configurada en todos los modos.'
                : 'Hermes usa la misma voz natural de este dispositivo en chat, tutoría, exámenes y grupos.'}
            </p>
            <Link to="/hermes/personalizar" className="mt-2 inline-flex text-[11.5px] text-fg/50 hover:text-fg">
              Ajustar la voz <ChevronRight size={12} className="ml-0.5" />
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
