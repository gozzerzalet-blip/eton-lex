import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Check, Copy, GraduationCap, Loader2, Mic, MicOff, Send, Sparkles, Users, Volume2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, VERDICT_INFO, type HermesGroupListItem, type HermesGroupView, type HermesVerdict,
} from '../lib/hermes';
import { useHermesVoice, isSpeechRecognitionSupported } from '../lib/useHermesVoice';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { type HermesState } from '../components/HermesAvatar';
import { Avatar, Badge, EmptyState, SectionHeader, Skeleton } from '../components/ui';
import { cn, timeAgo } from '../lib/utils';

const VERDICT_MOOD: Record<HermesVerdict, HermesState> = {
  correct: 'correct',
  partial: 'partial',
  incorrect: 'incorrect',
  unclear: 'partial',
};

function moodFor(view: HermesGroupView | undefined, index: number): HermesState {
  const question = view?.questions[index];
  if (!question?.mine) return 'idle';
  return VERDICT_MOOD[question.mine.verdict];
}

export default function HermesGroups() {
  const [params, setParams] = useSearchParams();
  const groupId = params.get('group');
  const queryClient = useQueryClient();
  const voice = useHermesVoice();
  const recognitionSupported = isSpeechRecognitionSupported();

  const profile = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: hermes.documents });
  const groups = useQuery({ queryKey: ['hermes', 'groups'], queryFn: hermes.groups });
  const view = useQuery({
    queryKey: ['hermes', 'group', groupId],
    queryFn: () => hermes.group(groupId!),
    enabled: Boolean(groupId),
    refetchInterval: groupId ? 5000 : false,
  });

  const readyDocs = (documents.data?.documents ?? []).filter((doc) => doc.status === 'ready');

  const [docId, setDocId] = useState('');
  const [title, setTitle] = useState('');
  const [count, setCount] = useState(5);
  const [joinCode, setJoinCode] = useState('');
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [avatar, setAvatar] = useState<HermesState>('idle');
  const [listening, setListening] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setIndex(0);
    setAnswer('');
    setSelectedIndex(null);
    setAvatar('idle');
  }, [groupId]);

  useEffect(() => {
    const firstPending = view.data?.questions.findIndex((question) => !question.mine) ?? -1;
    if (view.data && firstPending >= 0) setIndex(firstPending);
  }, [view.data?.session.id]);

  const current = view.data?.questions[index] ?? null;

  useEffect(() => {
    if (!current) return;
    setAvatar(current.mine ? VERDICT_MOOD[current.mine.verdict] : 'idle');
  }, [current?.id, current?.mine?.verdict]);

  const speak = (text: string, mood: HermesState = 'speaking') => {
    voice.speak(text, {
      voiceUri: profile.data?.profile.voiceUri ?? null,
      rate: profile.data?.profile.voiceRate ?? 1,
      pitch: profile.data?.profile.voicePitch ?? 1,
      lang: profile.data?.profile.voiceLang ?? 'es-PE',
      onStart: () => setAvatar(mood),
      onEnd: () => setAvatar((previous) => (previous === mood ? 'idle' : previous)),
    });
  };

  const create = useMutation({
    mutationFn: () =>
      hermes.createGroup({
        documentId: docId,
        title: title.trim() || undefined,
        questionCount: count,
      }),
    onSuccess: (data) => {
      toast.success('Tutoría en grupo creada. Comparte el código.');
      queryClient.setQueryData(['hermes', 'group', data.session.id], data);
      queryClient.invalidateQueries({ queryKey: ['hermes', 'groups'] });
      setParams({ group: data.session.id });
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const join = useMutation({
    mutationFn: () => hermes.joinGroup(joinCode.trim().toUpperCase()),
    onSuccess: (data) => {
      toast.success('Te uniste a la tutoría.');
      queryClient.setQueryData(['hermes', 'group', data.id], data.view);
      queryClient.invalidateQueries({ queryKey: ['hermes', 'groups'] });
      setParams({ group: data.id });
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const close = useMutation({
    mutationFn: () => hermes.closeGroup(groupId!),
    onSuccess: (data) => {
      queryClient.setQueryData(['hermes', 'group', data.session.id], data);
      queryClient.invalidateQueries({ queryKey: ['hermes', 'groups'] });
      toast.success('Tutoría cerrada.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const submit = async () => {
    if (!current || !groupId || submitting || listening) return;
    const hasChoice = selectedIndex !== null;
    if (!hasChoice && !answer.trim()) {
      toast.error('Escribe o dicta tu respuesta antes de enviarla.');
      return;
    }
    setSubmitting(true);
    setAvatar('thinking');
    voice.stop();
    try {
      const response = await hermes.answerGroup(groupId, {
        questionId: current.id,
        answerText: hasChoice ? '' : answer,
        answerIndex: selectedIndex,
      });
      queryClient.setQueryData(['hermes', 'group', groupId], response.view);
      setAnswer('');
      setSelectedIndex(null);
      speak(response.graded.feedback, VERDICT_MOOD[response.graded.verdict]);
      queryClient.invalidateQueries({ queryKey: ['hermes', 'groups'] });
    } catch (error) {
      toast.error((error as Error).message);
      setAvatar('error');
    } finally {
      setSubmitting(false);
    }
  };

  const listen = async () => {
    if (!recognitionSupported) {
      toast.error('Este navegador no permite dictar. Escribe tu respuesta.');
      return;
    }
    setListening(true);
    setAvatar('listening');
    voice.stop();
    try {
      const result = await voice.listen({ lang: profile.data?.profile.voiceLang ?? 'es-PE' });
      if (result.transcript.trim()) setAnswer((previous) => `${previous} ${result.transcript}`.trim());
      setAvatar('idle');
    } catch (error) {
      toast.error((error as Error).message);
      setAvatar('error');
    } finally {
      setListening(false);
    }
  };

  const copyCode = async () => {
    if (!view.data) return;
    try {
      await navigator.clipboard.writeText(view.data.session.joinCode);
      toast.success('Código copiado.');
    } catch {
      toast.error('No se pudo copiar. Escribe el código a mano.');
    }
  };

  const leaderboard = useMemo(
    () => [...(view.data?.members ?? [])].sort((a, b) => b.score - a.score || b.answered - a.answered),
    [view.data?.members],
  );

  if (!groupId) {
    return (
      <>
        <SectionHeader
          eyebrow="Tutoría en grupo"
          title="Estudia con Hermes y tus amigos"
          description="Hermes pregunta por turnos sobre el mismo documento. Cada persona responde y recibe su corrección por separado; al final ven el avance del grupo."
        />

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-display text-lg text-fg/90">
              <Sparkles size={16} /> Abrir una tutoría
            </h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg/40">
              Elige un documento listo. Hermes generará preguntas verificables y compartirá un código para invitar.
            </p>
            {readyDocs.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-line px-3 py-4 text-[12px] text-fg/40">
                Primero sube un documento en «Mis documentos».
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                <label className="block">
                  <span className="label">Documento</span>
                  <select value={docId} onChange={(event) => setDocId(event.target.value)} className="input">
                    <option value="">Elige un documento…</option>
                    {readyDocs.map((doc) => (
                      <option key={doc.id} value={doc.id}>{doc.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="label">Nombre de la tutoría (opcional)</span>
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    className="input"
                    maxLength={80}
                    placeholder="Ej. Repaso de obligaciones"
                  />
                </label>
                <label className="block">
                  <span className="label">Preguntas: {count}</span>
                  <input
                    type="range"
                    min={3}
                    max={12}
                    step={1}
                    value={count}
                    onChange={(event) => setCount(Number(event.target.value))}
                    className="w-full accent-[#0a0a0b]"
                  />
                  <div className="flex justify-between text-[10px] text-fg/35"><span>3</span><span>12</span></div>
                </label>
                <button
                  className="btn btn-primary w-full btn-sm"
                  disabled={!docId || create.isPending}
                  onClick={() => create.mutate()}
                >
                  {create.isPending ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
                  Crear tutoría en grupo
                </button>
              </div>
            )}
          </div>

          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-display text-lg text-fg/90">
              <GraduationCap size={16} /> Unirme con un código
            </h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg/40">
              Pide el código de 6 caracteres a quien abrió la tutoría. No necesitas ser amigo para entrar.
            </p>
            <div className="mt-4 flex gap-2">
              <input
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                className="input font-mono text-lg tracking-[0.35em]"
                placeholder="ABC123"
                maxLength={6}
              />
              <button
                className="btn btn-primary btn-sm shrink-0"
                disabled={joinCode.length < 4 || join.isPending}
                onClick={() => join.mutate()}
              >
                {join.isPending ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />}
                Entrar
              </button>
            </div>

            <div className="mt-5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-fg/30">Mis tutorías</p>
              <div className="mt-2 space-y-1.5">
                {groups.isLoading && [0, 1].map((item) => <Skeleton key={item} className="h-14 w-full" />)}
                {!groups.isLoading && (groups.data?.groups.length ?? 0) === 0 && (
                  <p className="py-3 text-[11.5px] text-fg/35">Todavía no participas en ninguna tutoría.</p>
                )}
                {(groups.data?.groups ?? []).map((group: HermesGroupListItem) => (
                  <button
                    key={group.id}
                    onClick={() => setParams({ group: group.id })}
                    className="flex w-full items-center gap-2 rounded-xl border border-line px-3 py-2 text-left transition-colors hover:bg-fg/[.04]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] text-fg/80">{group.title}</span>
                      <span className="block truncate text-[10px] text-fg/35">
                        {group.members} miembro(s) · {group.answered}/{group.total} respondidas · {timeAgo(group.createdAt)}
                      </span>
                    </span>
                    {group.status === 'closed' ? <Badge tone="neutral">Cerrada</Badge> : <ArrowRight size={13} className="text-fg/30" />}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }

  if (view.isLoading) {
    return <div className="mt-4 space-y-3"><Skeleton className="h-40 w-full" /><Skeleton className="h-64 w-full" /></div>;
  }

  if (view.isError || !view.data) {
    return (
      <div className="mt-4">
        <EmptyState
          icon={<Users size={20} />}
          title="No se pudo abrir la tutoría"
          description={(view.error as Error | null)?.message ?? 'Puede que ya haya terminado o que no pertenezcas al grupo.'}
          action={<button className="btn btn-sm" onClick={() => setParams({})}>Volver</button>}
        />
      </div>
    );
  }

  const { session, members, questions } = view.data;
  const mine = members.find((member) => member.userId === session.viewerId);
  const isHost = mine?.role === 'host';
  const answeredCount = session.answered;
  const progress = session.total ? Math.round((answeredCount / session.total) * 100) : 0;
  const finished = session.status === 'closed' || questions.every((question) => question.mine);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost btn-sm" onClick={() => setParams({})}>
          <ArrowLeft size={14} /> Mis tutorías
        </button>
        <span className="text-[11px] text-fg/30">{session.documentName}</span>
        <button className="btn btn-sm ml-auto" onClick={() => void copyCode()}>
          <Copy size={13} /> Código {session.joinCode}
        </button>
        {isHost && session.status === 'open' && (
          <button className="btn btn-sm" disabled={close.isPending} onClick={() => close.mutate()}>
            {close.isPending ? <Loader2 size={13} className="animate-spin" /> : <X size={13} />} Cerrar
          </button>
        )}
      </div>

      <div className="mt-3 grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="card p-4 sm:p-6">
          <div className="flex flex-col items-center text-center">
            <HermesTutorAvatar size={168} state={avatar} />
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-fg/35">
              {avatar === 'speaking' ? 'Hermes está preguntando'
                : avatar === 'thinking' ? 'Hermes está corrigiendo'
                  : avatar === 'listening' ? 'Hermes te escucha'
                    : 'Tutoría en grupo'}
            </p>
            <h1 className="mt-1 font-display text-[22px] leading-tight text-fg/95">{session.title}</h1>
            <div className="mt-2 flex items-center gap-2">
              <Badge tone="neutral">{members.length} miembro(s)</Badge>
              <Badge tone={session.status === 'open' ? 'info' : 'neutral'}>{session.status === 'open' ? 'Abierta' : 'Cerrada'}</Badge>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex items-center justify-between text-[10.5px] text-fg/40">
              <span>Tu avance: {answeredCount} de {session.total}</span>
              <span>{progress}%</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fg/[.07]">
              <div className="h-full rounded-full bg-fg/60 transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>

          {current ? (
            <div className="mt-5">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-fg/30">
                  Pregunta {index + 1} de {questions.length}
                </span>
                {current.section && <span className="truncate text-[10px] text-fg/25">· {current.section}</span>}
                <button
                  className="btn btn-ghost btn-sm ml-auto !px-2"
                  onClick={() => speak(current.prompt, 'speaking')}
                  title="Escuchar la pregunta"
                >
                  <Volume2 size={13} />
                </button>
              </div>
              <p className="mt-2 text-[15px] leading-relaxed text-fg/90">{current.prompt}</p>
              {voice.error && (
                <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-300">
                  {voice.error}
                </p>
              )}

              {current.mine ? (
                <div className="mt-4 rounded-xl border border-line bg-fg/[.02] p-3">
                  <div className="flex items-center gap-2">
                    <span className={cn('text-[11px] font-semibold', VERDICT_INFO[current.mine.verdict]?.tone ?? 'text-fg/60')}>
                      {VERDICT_INFO[current.mine.verdict]?.label ?? current.mine.verdict}
                    </span>
                    <span className="text-[10px] text-fg/30">{Math.round(current.mine.score * 100)}%</span>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-fg/60">{current.mine.feedback}</p>
                  <p className="mt-2 text-[11px] text-fg/35">Tu respuesta: «{current.mine.answerText || 'opción elegida'}»</p>
                </div>
              ) : session.status === 'closed' ? (
                <p className="mt-4 rounded-xl bg-fg/[.04] px-3 py-2 text-[12px] text-fg/45">La tutoría terminó antes de que respondieras.</p>
              ) : (
                <div className="mt-4 space-y-3">
                  {current.options.length > 0 ? (
                    <div className="grid gap-2">
                      {current.options.map((option, optionIndex) => (
                        <button
                          key={`${current.id}-${optionIndex}`}
                          onClick={() => setSelectedIndex(optionIndex)}
                          className={cn(
                            'flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-[13px] transition-colors',
                            selectedIndex === optionIndex
                              ? 'border-fg/45 bg-fg/[.055] text-fg'
                              : 'border-line text-fg/65 hover:bg-fg/[.03]',
                          )}
                        >
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px]">
                            {String.fromCharCode(65 + optionIndex)}
                          </span>
                          {option}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div>
                      <label className="label">Tu respuesta</label>
                      <textarea
                        value={answer}
                        onChange={(event) => setAnswer(event.target.value)}
                        rows={3}
                        className="input resize-none"
                        maxLength={6000}
                        placeholder="Explícalo con tus propias palabras…"
                      />
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          className={cn('btn btn-sm', listening && 'border-bad/40 text-bad')}
                          onClick={() => void listen()}
                          disabled={listening || submitting}
                        >
                          {listening ? <MicOff size={13} /> : <Mic size={13} />}
                          {listening ? 'Escuchando…' : 'Dictar'}
                        </button>
                        {!recognitionSupported && (
                          <span className="text-[10.5px] text-amber-700 dark:text-amber-300">Sin dictado en este navegador.</span>
                        )}
                      </div>
                    </div>
                  )}
                  <button
                    className="btn btn-primary btn-sm ml-auto"
                    onClick={() => void submit()}
                    disabled={submitting || listening || (selectedIndex === null && !answer.trim())}
                  >
                    {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    Responder
                  </button>
                </div>
              )}

              <div className="mt-4 flex items-center justify-between">
                <button className="btn btn-ghost btn-sm" disabled={index === 0} onClick={() => setIndex((value) => Math.max(0, value - 1))}>
                  <ArrowLeft size={13} /> Anterior
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={index >= questions.length - 1}
                  onClick={() => setIndex((value) => Math.min(questions.length - 1, value + 1))}
                >
                  Siguiente <ArrowRight size={13} />
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 text-center">
              <Check size={22} className="mx-auto text-ok" />
              <p className="mt-2 font-display text-lg text-fg/85">Todas las preguntas respondidas</p>
              <p className="mt-1 text-[12px] text-fg/40">Revisa el avance del grupo y lo que conviene repasar.</p>
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <div className="card p-4">
            <h2 className="flex items-center gap-2 text-[12px] font-semibold text-fg/70">
              <Users size={14} /> Grupo
            </h2>
            <div className="mt-3 space-y-2">
              {leaderboard.map((member) => (
                <div key={member.userId} className="flex items-center gap-2.5">
                  <Avatar name={member.name} url={member.avatarUrl} size={30} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] text-fg/80">
                      {member.name}{member.role === 'host' ? ' · anfitrión' : ''}
                    </p>
                    <p className="text-[10px] text-fg/35">{member.answered}/{session.total} · {Math.round(member.score * 100)} pts</p>
                  </div>
                  {member.answered >= session.total && session.total > 0 && <Check size={13} className="text-ok" />}
                </div>
              ))}
            </div>
          </div>

          <div className="card p-4">
            <h2 className="text-[12px] font-semibold text-fg/70">Preguntas</h2>
            <div className="mt-2 grid grid-cols-6 gap-1.5">
              {questions.map((question, questionIndex) => (
                <button
                  key={question.id}
                  onClick={() => setIndex(questionIndex)}
                  className={cn(
                    'flex h-8 items-center justify-center rounded-lg border text-[11px] transition-colors',
                    questionIndex === index ? 'border-fg/45 bg-fg/[.08] text-fg' : 'border-line text-fg/45 hover:bg-fg/[.04]',
                    question.mine?.verdict === 'correct' && questionIndex !== index && 'border-ok/40 text-ok',
                    question.mine?.verdict === 'incorrect' && questionIndex !== index && 'border-bad/40 text-bad',
                  )}
                  title={question.prompt}
                >
                  {questionIndex + 1}
                </button>
              ))}
            </div>
          </div>

          {current && current.mine && current.answers.length > 1 && (
            <div className="card p-4">
              <h2 className="text-[12px] font-semibold text-fg/70">Respuestas del grupo</h2>
              <div className="mt-2 space-y-2">
                {current.answers.map((item) => (
                  <div key={item.userId} className="rounded-lg border border-line px-2.5 py-2">
                    <p className="text-[11px] text-fg/70">{item.userName}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-fg/45">{item.answerText || 'opción elegida'}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {finished && (
            <div className="card p-4">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-fg/70"><Sparkles size={13} /> Informe</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg/45">
                {leaderboard[0]
                  ? `${leaderboard[0].name} lidera con ${Math.round(leaderboard[0].score * 100)} puntos. Repasen juntos las preguntas en rojo.`
                  : 'Aún no hay respuestas registradas.'}
              </p>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
