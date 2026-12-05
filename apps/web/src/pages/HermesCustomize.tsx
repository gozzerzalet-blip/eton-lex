import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Headphones, Lock, RotateCcw, Save, Sparkles, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { hermes, type HermesAccessory, type HermesProfile } from '../lib/hermes';
import { HermesAvatar, type HermesState } from '../components/HermesAvatar';
import { useHermesVoice, pickSpanishMaleVoice } from '../lib/useHermesVoice';
import { readVoiceSettings, writeVoiceSettings } from '../lib/hermesVoice';
import { Badge, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const ACCESSORIES: Array<{ id: HermesAccessory; label: string; requirement: string; needed: number; score?: number }> = [
  { id: 'none', label: 'Sin accesorio', requirement: 'Disponible', needed: 0 },
  { id: 'cap', label: 'Gorra de estudio', requirement: 'Disponible', needed: 0 },
  { id: 'headphones', label: 'Audífonos', requirement: 'Completa 3 exámenes', needed: 3 },
  { id: 'star', label: 'Estrella de excelencia', requirement: '8 exámenes y 80% de promedio', needed: 8, score: 80 },
];

const DEFAULTS: HermesProfile = {
  glassesShape: 'round',
  glassesColor: '#0a0a0a',
  glassesThickness: 'medium',
  accessory: 'none',
  voiceUri: null,
  voiceRate: 1,
  voicePitch: 1,
  voiceLang: 'es-PE',
  updatedAt: '',
};

export default function HermesCustomize() {
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const progress = useQuery({ queryKey: ['hermes', 'progress'], queryFn: hermes.progress });
  const voiceStatus = useQuery({ queryKey: ['hermes', 'voice-status'], queryFn: hermes.voiceStatus });
  const voice = useHermesVoice();
  const [draft, setDraft] = useState<HermesProfile>(DEFAULTS);
  const [previewState, setPreviewState] = useState<HermesState>('idle');
  const [samplePlaying, setSamplePlaying] = useState(false);
  const [allowDeviceVoice, setAllowDeviceVoice] = useState(() => readVoiceSettings().allowDeviceVoice);
  const sampleAudio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (previewState === 'idle' || previewState === 'speaking') return;
    const id = window.setTimeout(() => setPreviewState('idle'), 2600);
    return () => window.clearTimeout(id);
  }, [previewState]);

  useEffect(() => {
    if (profile.data?.profile) setDraft({ ...DEFAULTS, ...profile.data.profile });
  }, [profile.data]);

  const summary = progress.data?.summary;
  const unlocked = useMemo(() => {
    const completed = summary?.examsCompleted ?? 0;
    const best = summary?.averageScore ?? 0;
    return (item: (typeof ACCESSORIES)[number]) =>
      item.id === 'none' || item.id === 'cap'
        ? true
        : item.id === 'headphones'
          ? completed >= 3
          : completed >= 8 && best >= 80;
  }, [summary?.averageScore, summary?.examsCompleted]);

  const save = useMutation({
    mutationFn: (patch: Partial<HermesProfile>) => hermes.saveProfile(patch),
    onSuccess: (data) => {
      setDraft({ ...DEFAULTS, ...data.profile });
      queryClient.setQueryData(['hermes', 'profile'], data);
      toast.success('Personalización guardada');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const spanishVoices = useMemo(
    () => voice.voices.filter((item) => item.lang?.toLowerCase().startsWith('es')),
    [voice.voices],
  );
  const recommendedVoice = useMemo(() => pickSpanishMaleVoice(voice.voices), [voice.voices]);
  const exactVoice = voiceStatus.data?.exactVoice ?? false;
  const voiceProvider = voiceStatus.data?.provider ?? 'none';
  const isApproximateClone = voiceProvider === 'xtts' && (voiceStatus.data?.cloned ?? false);

  const toggleDeviceVoice = (checked: boolean) => {
    setAllowDeviceVoice(checked);
    writeVoiceSettings({ allowDeviceVoice: checked });
  };

  const preview = () => {
    voice.speak(
      'Hola, soy Hermes. Voy a leer tus preguntas con calma y te diré en qué página está cada respuesta.',
      {
        voiceUri: draft.voiceUri,
        rate: draft.voiceRate,
        pitch: draft.voicePitch,
        lang: draft.voiceLang,
      },
    );
  };

  const playSample = async () => {
    try {
      if (samplePlaying) {
        sampleAudio.current?.pause();
        setSamplePlaying(false);
        return;
      }
      const response = await hermes.voiceSample();
      if (!response.ok) throw new Error('La muestra de voz no está disponible en el servidor.');
      const url = URL.createObjectURL(await response.blob());
      sampleAudio.current?.pause();
      const audio = new Audio(url);
      sampleAudio.current = audio;
      audio.onended = () => {
        setSamplePlaying(false);
        URL.revokeObjectURL(url);
      };
      await audio.play();
      setSamplePlaying(true);
    } catch (error) {
      toast.error((error as Error).message);
      setSamplePlaying(false);
    }
  };

  if (profile.isLoading) {
    return (
      <div className="w-full max-w-5xl py-2">
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="w-full max-w-5xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Personaliza a Hermes"
        description="El personaje es tu icono original. Puedes añadirle un accesorio desbloqueado y elegir cómo habla; el dibujo no se modifica."
      />

      <div className="mt-4 grid gap-4 lg:grid-cols-[300px_1fr]">
        <div className="card sticky top-20 flex h-fit flex-col items-center p-5">
          <HermesAvatar
            size={220}
            state={previewState}
            accessory={draft.accessory}
          />
          <p className="mt-2 text-[11px] uppercase tracking-[0.18em] text-fg/35">Vista previa</p>
          <div className="mt-3 grid w-full grid-cols-2 gap-1.5">
            {([
              ['speaking', 'Hablando'],
              ['thinking', 'Pensando'],
              ['listening', 'Escuchando'],
              ['correct', 'Acierto'],
              ['incorrect', 'Fallo'],
              ['surprised', 'Sorpresa'],
            ] as Array<[HermesState, string]>).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setPreviewState(value)}
                className={cn(
                  'rounded-lg border px-2 py-1.5 text-[11px] transition-colors',
                  previewState === value
                    ? 'border-fg/25 bg-fg/[.08] text-fg'
                    : 'border-line/70 text-fg/50 hover:bg-fg/[.04] hover:text-fg/80',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {previewState !== 'idle' && (
            <button
              type="button"
              className="mt-1.5 text-[11px] text-fg/40 hover:text-fg/70"
              onClick={() => setPreviewState('idle')}
            >
              Volver a la expresión tranquila
            </button>
          )}
          <div className="mt-4 w-full space-y-2">
            <button className="btn btn-primary w-full btn-sm" onClick={() => save.mutate(draft)} disabled={save.isPending}>
              {save.isPending ? <Sparkles size={14} className="animate-pulse" /> : <Save size={14} />}
              Guardar cambios
            </button>
            <button
              className="btn btn-ghost w-full btn-sm"
              onClick={() => setDraft({ ...DEFAULTS, updatedAt: draft.updatedAt })}
              disabled={save.isPending}
            >
              <RotateCcw size={13} /> Volver al diseño original
            </button>
            <button className="btn w-full btn-sm" onClick={preview} disabled={!voice.supported}>
              <Volume2 size={13} /> Probar la voz
            </button>
          </div>
          {!voice.supported && (
            <p className="mt-3 text-center text-[11px] text-amber-700 dark:text-amber-300">
              Este navegador no ofrece síntesis de voz.
            </p>
          )}
          {voice.error && <p className="mt-3 text-center text-[11px] text-rose-600">{voice.error}</p>}
        </div>

        <div className="space-y-4">
          <section className="card p-5">
            <h2 className="flex items-center gap-2 font-display text-lg text-fg"><Sparkles size={17} /> Accesorios</h2>
            <p className="mt-1 text-[12px] text-fg/45">
              Se desbloquean con exámenes terminados de verdad. Tu avance actual: {summary?.examsCompleted ?? 0} examen(es),{' '}
              {summary?.averageScore ?? 0}% de promedio.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {ACCESSORIES.map((item) => {
                const available = unlocked(item);
                return (
                  <button
                    key={item.id}
                    disabled={!available}
                    onClick={() => setDraft((d) => ({ ...d, accessory: item.id }))}
                    className={cn(
                      'flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-[12.5px] transition-colors',
                      draft.accessory === item.id ? 'border-fg/45 bg-fg/[.05]' : 'border-line/70',
                      !available && 'cursor-not-allowed opacity-55',
                    )}
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-fg/[.05] text-fg/60">
                      {available ? (item.id === 'headphones' ? <Headphones size={15} /> : <Sparkles size={15} />) : <Lock size={14} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-fg/80">{item.label}</span>
                      <span className="block text-[10.5px] text-fg/40">{item.requirement}</span>
                    </span>
                    {draft.accessory === item.id && available && <Check size={14} className="text-fg/70" />}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="card p-5">
            <h2 className="flex items-center gap-2 font-display text-lg text-fg"><Volume2 size={17} /> Voz</h2>
            <p className="mt-1 text-[12px] leading-relaxed text-fg/45">
              {exactVoice
                ? 'La muestra de voz que enviaste está clonada en el servidor: Hermes la usa en el chat, la tutoría, los exámenes y los grupos.'
                : isApproximateClone
                  ? 'Hermes habla con un clon de tu muestra oficial, generado al instante con XTTS. Conserva tu timbre, pero no es una copia idéntica. Lo usa en el chat, la tutoría, los exámenes y los grupos.'
                  : voice.engine === 'neural'
                    ? 'Hay una voz neuronal activa en el servidor, pero no es un clon de tu muestra. Todos los modos usan esa misma voz.'
                    : 'Hermes no usará otra voz. Mientras tu voz oficial no esté clonada, las respuestas se leen en pantalla y puedes escuchar tu muestra original.'}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone={exactVoice ? 'success' : isApproximateClone || voice.engine === 'neural' ? 'neutral' : 'neutral'}>
                {exactVoice
                  ? 'Tu voz oficial activa'
                  : isApproximateClone
                    ? 'Clon de tu muestra (aproximado)'
                    : voice.engine === 'neural'
                      ? 'Voz neuronal (sin clonar)'
                      : voice.engine === 'checking'
                        ? 'Comprobando voz…'
                        : allowDeviceVoice
                          ? 'Voz del dispositivo (permitida)'
                          : 'Solo tu voz oficial (pendiente)'}
              </Badge>
              {voiceStatus.data?.providerLabel && (
                <Badge tone="neutral">{voiceStatus.data.providerLabel}</Badge>
              )}
              {voice.engine !== 'neural' && recommendedVoice && (
                <Badge tone="neutral">Recomendada: {recommendedVoice.name}</Badge>
              )}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="label">Voz del sistema ({spanishVoices.length} en español)</span>
                <select
                  className="input"
                  value={draft.voiceUri ?? ''}
                  onChange={(event) => setDraft((d) => ({ ...d, voiceUri: event.target.value || null }))}
                  disabled={voice.engine === 'neural'}
                >
                  <option value="">Automática (voz natural en español)</option>
                  {spanishVoices.map((item) => (
                    <option key={item.voiceURI} value={item.voiceURI}>
                      {item.name} — {item.lang}
                      {recommendedVoice?.voiceURI === item.voiceURI ? ' · recomendada' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Velocidad: {draft.voiceRate.toFixed(2)}×</span>
                <input
                  type="range" min={0.7} max={1.25} step={0.01}
                  value={draft.voiceRate}
                  onChange={(event) => setDraft((d) => ({ ...d, voiceRate: Number(event.target.value) }))}
                  className="w-full accent-[#0a0a0b]"
                />
              </label>
              <label className="block">
                <span className="label">Tono: {draft.voicePitch.toFixed(2)}</span>
                <input
                  type="range" min={0.7} max={1.15} step={0.01}
                  value={draft.voicePitch}
                  onChange={(event) => setDraft((d) => ({ ...d, voicePitch: Number(event.target.value) }))}
                  className="w-full accent-[#0a0a0b]"
                />
              </label>
              <label className="block">
                <span className="label">Idioma</span>
                <select
                  className="input"
                  value={draft.voiceLang}
                  onChange={(event) => setDraft((d) => ({ ...d, voiceLang: event.target.value }))}
                >
                  <option value="es-PE">Español (Perú)</option>
                  <option value="es-ES">Español (España)</option>
                  <option value="es-MX">Español (México)</option>
                  <option value="es-AR">Español (Argentina)</option>
                  <option value="es-CO">Español (Colombia)</option>
                  <option value="es-US">Español (Estados Unidos)</option>
                </select>
              </label>
            </div>
            <label className="mt-4 flex items-start gap-2 rounded-xl border border-fg/10 bg-fg/[.02] px-3 py-2.5 text-[11.5px] leading-relaxed text-fg/55">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[#0a0a0b]"
                checked={allowDeviceVoice}
                onChange={(event) => toggleDeviceVoice(event.target.checked)}
              />
              <span>
                Permitir la voz del dispositivo mientras activo mi voz oficial. Si está desactivado,
                Hermes no usa ninguna otra voz: prefiere leer en pantalla antes que cambiar tu identidad vocal.
              </span>
            </label>
            {voice.error && (
              <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-300">
                {voice.error}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button className="btn btn-sm" onClick={preview} disabled={voice.engine === 'checking'}>
                <Volume2 size={13} /> Escuchar prueba
              </button>
              <button className="btn btn-ghost btn-sm" onClick={voice.stop} disabled={!voice.speaking}>Detener</button>
              {voiceStatus.data?.sampleAvailable && (
                <button className="btn btn-ghost btn-sm" onClick={playSample}>
                  <Headphones size={13} /> {samplePlaying ? 'Detener mi muestra' : 'Escuchar mi muestra original'}
                </button>
              )}
              <Badge tone="neutral">
                {voice.engine === 'neural' ? 'Audio generado en el servidor, sin claves en el navegador' : 'Misma voz en chat, tutoría, exámenes y grupos'}
              </Badge>
            </div>
            {!exactVoice && (
              <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/[.05] px-3 py-2 text-[11px] leading-relaxed text-fg/60">
                <p>{voiceStatus.data?.reason ?? 'Comprobando cómo puede hablar Hermes…'}</p>
                <p className="mt-1.5">
                  {isApproximateClone
                    ? 'Este clon gratuito conserva tu timbre, pero no reproduce tu voz con exactitud. Para la copia exacta, el servidor ya está preparado con ELEVENLABS_API_KEY; sin esa clave no se simula nada ni se dice que sea idéntica. Hermes nunca pondrá otra voz: si el clon gratuito falla, la respuesta queda en pantalla.'
                    : 'Para que Hermes suene exactamente como tu MP3 hace falta un proveedor autorizado de clonación. El servidor ya está preparado con ELEVENLABS_API_KEY; sin esa clave no se simula la voz ni se dice que la muestra está activa. Hermes no pondrá otra voz: si la necesitas mientras tanto, activa la casilla de voz del dispositivo.'}
                </p>
              </div>
            )}
          </section>

          <div className="flex justify-end">
            <button className="btn btn-primary" onClick={() => save.mutate(draft)} disabled={save.isPending}>
              <Save size={14} /> Guardar personalización
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
