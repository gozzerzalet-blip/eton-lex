import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Headphones, Lock, Palette, RotateCcw, Save, Sparkles, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, type HermesAccessory, type HermesGlassesShape, type HermesGlassesThickness, type HermesProfile,
} from '../lib/hermes';
import { HermesAvatar } from '../components/HermesAvatar';
import { useHermesVoice } from '../lib/useHermesVoice';
import { Badge, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const SHAPES: Array<{ id: HermesGlassesShape; label: string }> = [
  { id: 'round', label: 'Redondas' },
  { id: 'square', label: 'Cuadradas' },
  { id: 'oval', label: 'Ovaladas' },
  { id: 'rectangle', label: 'Rectangulares' },
];

const THICKNESS: Array<{ id: HermesGlassesThickness; label: string }> = [
  { id: 'thin', label: 'Fina' },
  { id: 'medium', label: 'Media' },
  { id: 'thick', label: 'Gruesa' },
];

const COLORS = ['#0a0a0a', '#3d3d42', '#74747a', '#b08a4f', '#3f6f8f', '#6b4f8f', '#9c3d4f', '#2f6b52'];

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
  voiceRate: 0.98,
  voicePitch: 0.9,
  voiceLang: 'es-PE',
  updatedAt: '',
};

export default function HermesCustomize() {
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const progress = useQuery({ queryKey: ['hermes', 'progress'], queryFn: hermes.progress });
  const voice = useHermesVoice();
  const [draft, setDraft] = useState<HermesProfile>(DEFAULTS);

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

  if (profile.isLoading) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:px-8">
      <SectionHeader
        eyebrow="Hermes"
        title="Personaliza a Hermes"
        description="Cambia solo los elementos que elijas: la forma y el color de las gafas, el grosor del marco, un accesorio y la voz. El resto del personaje se mantiene igual."
      />

      <div className="mt-4 grid gap-4 lg:grid-cols-[300px_1fr]">
        <div className="card sticky top-20 flex h-fit flex-col items-center p-5">
          <HermesAvatar
            size={220}
            state="idle"
            shape={draft.glassesShape}
            color={draft.glassesColor}
            thickness={draft.glassesThickness}
            accessory={draft.accessory}
          />
          <p className="mt-2 text-[11px] uppercase tracking-[0.18em] text-fg/35">Vista previa</p>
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
            <h2 className="flex items-center gap-2 font-display text-lg text-fg"><Palette size={17} /> Gafas</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <span className="label">Forma</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {SHAPES.map((shape) => (
                    <button
                      key={shape.id}
                      onClick={() => setDraft((d) => ({ ...d, glassesShape: shape.id }))}
                      className={cn('chip justify-center', draft.glassesShape === shape.id && 'chip-active')}
                    >
                      {shape.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="label">Grosor del marco</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {THICKNESS.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setDraft((d) => ({ ...d, glassesThickness: item.id }))}
                      className={cn('chip justify-center', draft.glassesThickness === item.id && 'chip-active')}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-2">
                <span className="label">Color del marco</span>
                <div className="flex flex-wrap items-center gap-2">
                  {COLORS.map((color) => (
                    <button
                      key={color}
                      onClick={() => setDraft((d) => ({ ...d, glassesColor: color }))}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-full border transition-transform hover:scale-105',
                        draft.glassesColor.toLowerCase() === color ? 'border-fg/60 ring-2 ring-fg/20' : 'border-line/70',
                      )}
                      style={{ backgroundColor: color }}
                      aria-label={`Color ${color}`}
                    >
                      {draft.glassesColor.toLowerCase() === color && <Check size={13} className="text-white" />}
                    </button>
                  ))}
                  <label className="ml-1 flex items-center gap-2 text-[11px] text-fg/50">
                    Otro
                    <input
                      type="color"
                      value={draft.glassesColor}
                      onChange={(event) => setDraft((d) => ({ ...d, glassesColor: event.target.value }))}
                      className="h-8 w-10 cursor-pointer rounded-md border border-line/70 bg-transparent p-0.5"
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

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
            <p className="mt-1 text-[12px] text-fg/45">
              Hermes usa las voces instaladas en tu navegador o sistema. Prioriza una voz masculina en español; si
              tu equipo no la tiene, puedes elegir otra o seguir en silencio y leer en pantalla.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="label">Voz del sistema ({spanishVoices.length} en español)</span>
                <select
                  className="input"
                  value={draft.voiceUri ?? ''}
                  onChange={(event) => setDraft((d) => ({ ...d, voiceUri: event.target.value || null }))}
                >
                  <option value="">Automática (mejor voz masculina en español)</option>
                  {spanishVoices.map((item) => (
                    <option key={item.voiceURI} value={item.voiceURI}>
                      {item.name} — {item.lang}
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
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button className="btn btn-sm" onClick={preview} disabled={!voice.supported}>
                <Volume2 size={13} /> Escuchar prueba
              </button>
              <button className="btn btn-ghost btn-sm" onClick={voice.stop} disabled={!voice.speaking}>Detener</button>
              <Badge tone="neutral">Las voces dependen de tu navegador y sistema</Badge>
            </div>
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
