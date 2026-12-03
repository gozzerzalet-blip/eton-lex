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
  type HermesDocument, type HermesTutorState, type HermesTutorStatus,
} from '../lib/hermes';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { type HermesState } from '../components/HermesAvatar';
import { useHermesVoice } from '../lib/useHermesVoice';
import { Badge, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<HermesTutorStatus, string> = {
  pending: 'Pendiente',
  evaluating: 'En evaluación',
  understood: 'Comprendida',
  needs_review: 'Necesita refuerzo',
  skipped: 'Saltada',
};

const STATUS_TONE: Record<HermesTutorStatus, string> = {
  pending: 'bg-fg/[.05] text-fg/50',
  evaluating: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  understood: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  needs_review: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  skipped: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
};

const AVATAR_LABEL: Partial<Record<HermesState, string>> = {
  idle: 'Esperando',
  speaking: 'Hablando',
  listening: 'Escuchando',
  thinking: 'Pensando',
  correct: '¡Muy bien!',
  partial: 'Casi lo tienes',
  incorrect: 'Vamos a repasarlo',
  finished: '¡Felicitaciones!',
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

  const speak = (text: string, mood: HermesState = 'speaking') => {
    voice.stop();
    voice.speak(text, {
      voiceUri: profile.data?.profile.voiceUri ?? null,
      rate: profile.data?.profile.voiceRate ?? 1,
      pitch: profile.data?.profile.voicePitch ?? 1,
      lang: profile.data?.profile.voiceLang ?? 'es-PE',
      onStart: () => setAvatar(mood),
      onEnd: () => setAvatar((prev) => (prev === mood ? 'idle' : prev)),
    });
  };

  const applyState = (next: HermesTutorState) => qc.setQueryData(['hermes', 'tutor', docId], next);

  const explain = useMutation({
    mutationFn: (options: { sectionId?: string; simpler?: boolean; example?: boolean }) =>
      hermesTutor.explain(docId, options),
    onMutate: () => setAvatar('thinking'),
    onSuccess: (result) => {
      applyState(result.state);
      setNotice(null);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      speak(`${result.explanation}\n\n${result.question}`);
      if (result.fallback) {
        setNotice('El motor de lenguaje no está disponible ahora: te muestro el texto literal del documento.');
      }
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
      const mood: HermesState =
        result.verdict === 'correct' ? 'correct' : result.verdict === 'partial' ? 'partial' : 'incorrect';
      setAvatar(mood);
      speak(result.feedback, mood);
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
      setNotice('Pregunta saltada. Queda anotada en “Lo que te falta”.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const busy = explain.isPending || answerMutation.isPending || skip.isPending;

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

  if (!docId) {
    return (
      <div>
        <SectionHeader
          eyebrow="Hermes"
          title="Tutoría de estudio"
          description="Hermes te enseña el documento completo, apartado por apartado, con ejemplos sencillos y una comprobación antes de avanzar."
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
          {ready.map((doc) => (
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

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader
          eyebrow="Tutoría de estudio"
          title={state.document.name}
          description={
            finished
              ? 'Terminaste todo el contenido de este documento.'
              : 'Una sección a la vez. Hermes espera tu respuesta antes de avanzar.'
          }
        />
        <button className="btn btn-sm" onClick={() => setDocId('')}>
          <FileText size={14} /> Cambiar documento
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <section className="card relative overflow-hidden p-5 text-center">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-fg/[.03] to-transparent" />
            <div className="relative flex flex-col items-center">
              <HermesTutorAvatar size={210} state={avatar} />
              <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-fg/40">
                {AVATAR_LABEL[avatar] ?? 'Hermes'}
              </p>
              <div className="mt-4 w-full max-w-md">
                <div className="flex items-center justify-between text-[11px] text-fg/45">
                  <span>Comprendido</span>
                  <span className="tabular-nums">{progress.percent}%</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-fg/[.06]">
                  <div
                    className="h-full rounded-full bg-ink transition-[width] duration-500 dark:bg-fg"
                    style={{ width: `${Math.max(progress.percent, progress.total ? 2 : 0)}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-fg/40">
                  {progress.understood} de {progress.total} secciones · {progress.covered}% explicado
                </p>
              </div>
            </div>
          </section>

          {finished ? (
            <section className="card p-5">
              <h2 className="font-display text-lg text-fg">¡Felicidades! Terminaste el documento</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-fg/55">
                Estudiaste las {progress.total} secciones de «{state.document.name}». Si quieres reforzar algo,
                revisa la lista de la derecha.
              </p>
              {state.weak.length > 0 && (
                <button
                  className="btn btn-primary btn-sm mt-4"
                  onClick={() => explain.mutate({ sectionId: state.weak[0].id })}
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

                  {!current.explanation && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="text-[13px] leading-relaxed text-fg/65">
                        {current.attempts > 0
                          ? 'La última vez nos quedamos aquí. Vamos a continuar desde este punto.'
                          : 'Vamos a empezar por este apartado. Te lo explico con palabras sencillas y luego compruebo si lo entendiste.'}
                      </p>
                      <button
                        className="btn btn-primary btn-sm mt-3"
                        onClick={() => explain.mutate({})}
                        disabled={busy}
                      >
                        <Play size={14} /> {current.attempts > 0 ? 'Continuar la clase' : 'Empezar la clase'}
                      </button>
                    </div>
                  )}

                  {current.explanation && (
                    <div className="mt-4 space-y-4">
                      <div className="rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                        <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/75">{current.explanation}</p>
                      </div>
                      {current.question && (
                        <div className="rounded-2xl border border-sky-500/20 bg-sky-500/[.05] p-4">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-sky-700/80 dark:text-sky-300/80">
                            Comprueba si lo entendiste
                          </p>
                          <p className="mt-1 text-[14px] leading-relaxed text-fg/80">{current.question}</p>
                        </div>
                      )}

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
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => skip.mutate(current.id)}
                            disabled={busy}
                          >
                            <SkipForward size={14} /> Saltar pregunta
                          </button>
                        </div>
                      </form>

                      <div className="flex flex-wrap gap-2 border-t border-line/60 pt-3">
                        <button className="btn btn-sm" onClick={() => speak(`${current.explanation ?? ''}\n\n${current.question ?? ''}`)}>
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
                          onClick={() => explain.mutate({ sectionId: current.id, simpler: true })}
                          disabled={busy}
                        >
                          <Lightbulb size={13} /> Más sencillo
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, example: true })}
                          disabled={busy}
                        >
                          <Sparkles size={13} /> Otro ejemplo
                        </button>
                        {current.status === 'understood' && (
                          <button className="btn btn-primary btn-sm" onClick={() => explain.mutate({})} disabled={busy}>
                            <ChevronRight size={13} /> Siguiente parte
                          </button>
                        )}
                      </div>

                      {notice && <p className="text-[11.5px] text-fg/45">{notice}</p>}
                    </div>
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
                    onClick={() => explain.mutate({ sectionId: section.id })}
                    disabled={busy}
                  >
                    <span className={cn('mt-0.5 h-2 w-2 shrink-0 rounded-full', section.status === 'understood' ? 'bg-emerald-500' : section.status === 'needs_review' ? 'bg-amber-500' : section.status === 'skipped' ? 'bg-rose-400' : section.status === 'evaluating' ? 'bg-sky-500' : 'bg-fg/20')} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-[12px]', current?.id === section.id ? 'font-medium text-fg' : 'text-fg/65')}>
                        {section.title}
                      </span>
                      <span className="block text-[10px] text-fg/35">
                        {section.page ? `Página ${section.page} · ` : ''}{STATUS_LABEL[section.status]}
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
              <p className="mt-2 text-[12px] text-fg/45">Nada pendiente: ya comprendiste todas las secciones.</p>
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
                  onClick={() => explain.mutate({ sectionId: state.weak[0].id })}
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
                ? 'Hermes usa audio natural generado en el servidor.'
                : 'Hermes usa la voz más natural disponible en este dispositivo.'}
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
