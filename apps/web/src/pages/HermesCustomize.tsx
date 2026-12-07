import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Headphones, Lock, MessageSquare, RotateCcw, Save, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { hermes, type HermesAccessory, type HermesProfile } from '../lib/hermes';
import { HermesAvatar, type HermesState } from '../components/HermesAvatar';
import { SectionHeader, Skeleton } from '../components/ui';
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
  const [draft, setDraft] = useState<HermesProfile>(DEFAULTS);
  const [previewState, setPreviewState] = useState<HermesState>('idle');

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
        description="El personaje es tu icono original. Puedes añadirle un accesorio desbloqueado. Hermes trabaja en modo texto: ya no habla ni escucha, todo aparece en pantalla."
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
          </div>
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
            <h2 className="flex items-center gap-2 font-display text-lg text-fg"><MessageSquare size={17} /> Modo texto</h2>
            <p className="mt-1 text-[12px] leading-relaxed text-fg/45">
              Hermes ya no reproduce audio ni usa micrófono en ningún modo: tutoría, chat, exámenes y grupos son
              completamente por escrito. Así puedes leer cada explicación, pregunta y corrección a tu propio ritmo.
            </p>
            <ul className="mt-3 space-y-1.5 text-[12px] leading-relaxed text-fg/55">
              <li>Las explicaciones aparecen primero en lenguaje sencillo y después en lenguaje jurídico.</li>
              <li>Las preguntas se responden escribiendo y se corrigen por su significado, no por la redacción literal.</li>
              <li>El examen final también es escrito y entrega la nota sobre 20 al terminar.</li>
            </ul>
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
