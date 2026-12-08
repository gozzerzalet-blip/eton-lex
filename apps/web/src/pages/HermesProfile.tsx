import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, Award, BookOpen, CalendarDays, Camera, Flame, Gamepad2, GraduationCap,
  ImageOff, LineChart, Loader2, Sparkles, Target, Trash2, TrendingUp, Trophy,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { hermes, type HermesProfileOverview } from '../lib/hermes';
import { useAuth } from '../lib/store';
import { Avatar, Badge, EmptyState, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const GAME_LABEL: Record<string, string> = {
  wordsearch: 'Sopa de letras',
  sudoku: 'Sudoku de conceptos',
  quiz: 'Preguntas y respuestas',
  crossword: 'Crucigrama',
  whoami: '¿Quién soy?',
  mystery: 'Casos misteriosos',
};

const fmtDate = (value: string | null | undefined) => {
  if (!value) return 'Sin fecha';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' });
};

const pct = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${value}%`);

export default function HermesProfile() {
  const { user, setUser } = useAuth();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const overview = useQuery({ queryKey: ['hermes', 'overview'], queryFn: hermes.profileOverview });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['hermes', 'overview'] });
    void queryClient.invalidateQueries({ queryKey: ['profile'] });
  };

  const removePhoto = useMutation({
    mutationFn: () => hermes.removeAvatar(),
    onSuccess: () => {
      if (user) setUser({ ...user, avatarUrl: null });
      refresh();
      toast.success('Foto eliminada. Se mostrarán tus iniciales.');
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const body = new FormData();
      body.append('avatar', file);
      const response = await api<{ avatarUrl: string }>('/users/me/avatar', { method: 'POST', body });
      if (user) setUser({ ...user, avatarUrl: response.avatarUrl });
      refresh();
      toast.success('Foto de perfil actualizada.');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  if (overview.isLoading) {
    return (
      <div className="w-full max-w-5xl space-y-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (overview.error || !overview.data) {
    return (
      <EmptyState
        icon={<LineChart size={22} />}
        title="No se pudo cargar tu perfil"
        description={(overview.error as Error | null)?.message ?? 'Inténtalo de nuevo en unos segundos.'}
        action={<button className="btn btn-sm" onClick={() => void overview.refetch()}>Reintentar</button>}
      />
    );
  }

  const data = overview.data;
  const { summary, user: account } = data;
  const hasActivity = summary.activities > 0 || summary.examsCompleted > 0 || summary.answers > 0;

  return (
    <div className="w-full max-w-5xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Mi perfil académico"
        description="Tus resultados reales, calculados a partir de tus exámenes, tutorías y juegos. No se muestran datos de otras cuentas."
      />

      {/* Identidad y foto */}
      <section className="card flex flex-wrap items-center gap-4 p-4 sm:p-5">
        <div className="relative">
          <Avatar name={account.name || user?.name} url={account.avatarUrl} size={76} />
          {uploading && (
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white">
              <Loader2 size={18} className="animate-spin" />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl leading-tight text-fg">{account.name || 'Estudiante'}</h2>
          <p className="truncate text-[12px] text-fg/45">{account.email}</p>
          <p className="mt-1 text-[11px] text-fg/35">Desde {fmtDate(account.memberSince)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <button className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
            {account.avatarUrl ? 'Cambiar foto' : 'Subir foto'}
          </button>
          {account.avatarUrl && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => removePhoto.mutate()}
              disabled={removePhoto.isPending}
            >
              {removePhoto.isPending ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              Eliminar
            </button>
          )}
        </div>
      </section>

      {!account.avatarUrl && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-fg/35">
          <ImageOff size={12} /> Solo tú puedes cambiar o eliminar tu foto.
        </p>
      )}

      {/* Resumen general */}
      <section className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard icon={<GraduationCap size={15} />} label="Promedio" value={pct(summary.averageScore)} hint={`${summary.examsCompleted} examen(es)`} />
        <StatCard icon={<Target size={15} />} label="Aciertos" value={pct(summary.correctRate)} hint={`${summary.answers} respuesta(s)`} />
        <StatCard icon={<Gamepad2 size={15} />} label="Juegos" value={pct(summary.gameAccuracy)} hint={`${summary.gamesCompleted} terminado(s)`} />
        <StatCard icon={<BookOpen size={15} />} label="Dominado" value={`${summary.tutorMastered}`} hint={`${summary.tutorPending} pendiente(s)`} />
        <StatCard icon={<Activity size={15} />} label="Actividades" value={`${summary.activities}`} hint="realizadas" />
        <StatCard icon={<Flame size={15} />} label="Racha" value={`${summary.streak} día(s)`} hint={`${summary.studyDays} día(s) de estudio`} />
      </section>

      {!hasActivity && (
        <p className="mt-3 rounded-xl border border-line/70 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
          Todavía no hay resultados. Haz una tutoría, un examen o un juego para que tus estadísticas se calculen con datos reales.
        </p>
      )}

      {/* Evolución */}
      <section className="card mt-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-display text-lg text-fg"><TrendingUp size={17} /> Evolución de exámenes</h3>
          {summary.bestScore !== null && (
            <Badge tone="neutral"><Trophy size={11} className="mr-1" /> Mejor nota: {summary.bestScore}%</Badge>
          )}
        </div>
        {data.evolution.length === 0 ? (
          <p className="mt-3 text-[12px] text-fg/45">Aún no hay exámenes terminados. Cuando los completes, verás aquí tu progreso.</p>
        ) : (
          <EvolutionChart points={data.evolution} />
        )}
      </section>

      {/* Observaciones calculadas */}
      <section className="card mt-4 p-4 sm:p-5">
        <h3 className="flex items-center gap-2 font-display text-lg text-fg"><Sparkles size={17} /> Observaciones</h3>
        <ul className="mt-3 space-y-2">
          {data.insights.map((insight) => (
            <li key={insight} className="flex gap-2 text-[12.5px] leading-relaxed text-fg/65">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-fg/30" />
              {insight}
            </li>
          ))}
        </ul>
      </section>

      {/* Métricas por curso */}
      <section className="mt-4">
        <h3 className="font-display text-lg text-fg">Rendimiento por curso</h3>
        {data.courses.length === 0 ? (
          <p className="mt-2 text-[12px] text-fg/45">Crea un curso y asígnale archivos para ver el desglose.</p>
        ) : (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {data.courses.map((course) => (
              <div key={course.id ?? 'none'} className="card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-fg">{course.name}</p>
                    <p className="text-[11px] text-fg/40">
                      {course.documents} archivo(s) · {course.activities} actividad(es)
                    </p>
                  </div>
                  <Badge tone={course.averageScore !== null && course.averageScore >= 70 ? 'success' : 'neutral'}>
                    {pct(course.averageScore)}
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                  <MiniMetric label="Exámenes" value={`${course.examsCompleted}`} />
                  <MiniMetric label="Aciertos" value={pct(course.correctRate)} />
                  <MiniMetric label="Juegos" value={pct(course.gameAccuracy)} />
                  <MiniMetric label="Dominado" value={`${course.tutorMastered}`} />
                  <MiniMetric label="Pendiente" value={`${course.tutorPending}`} />
                  <MiniMetric label="Última" value={fmtDate(course.lastActivity)} />
                </div>
                {course.correctRate !== null && (
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-fg/[.07]">
                    <div className="h-full rounded-full bg-fg/60" style={{ width: `${course.correctRate}%` }} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Fortalezas y dificultades */}
      {(data.strengths.length > 0 || data.weaknesses.length > 0) && (
        <section className="mt-4 grid gap-2 sm:grid-cols-2">
          <div className="card p-4">
            <h3 className="flex items-center gap-2 text-[13px] font-medium text-fg"><Award size={15} /> Fortalezas</h3>
            {data.strengths.length === 0 ? (
              <p className="mt-2 text-[11.5px] text-fg/40">Necesitas al menos dos respuestas por subtema para detectarlas.</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.strengths.map((item) => (
                  <span key={`${item.courseName}-${item.section}`} className="rounded-full border border-fg/15 bg-fg/[.04] px-2 py-1 text-[11px] text-fg/70">
                    {item.section} · {item.score}%
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="card p-4">
            <h3 className="flex items-center gap-2 text-[13px] font-medium text-fg"><Target size={15} /> Por reforzar</h3>
            {data.weaknesses.length === 0 ? (
              <p className="mt-2 text-[11.5px] text-fg/40">Sin dificultades detectadas con los datos actuales.</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.weaknesses.map((item) => (
                  <span key={`${item.courseName}-${item.section}`} className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300">
                    {item.section} · {item.score}%
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Historial de juegos y exámenes */}
      <section className="mt-4 grid gap-2 lg:grid-cols-2">
        <div className="card p-4">
          <h3 className="flex items-center gap-2 text-[13px] font-medium text-fg"><Gamepad2 size={15} /> Historial de juegos</h3>
          {data.recentGames.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-fg/40">Todavía no terminaste ninguna partida.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line/60">
              {data.recentGames.map((game) => (
                <li key={game.id} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg/70">
                    {GAME_LABEL[game.type] ?? game.type} · {game.documentName}
                  </span>
                  <span className="text-[11px] tabular-nums text-fg/45">{game.percent}%</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card p-4">
          <h3 className="flex items-center gap-2 text-[13px] font-medium text-fg"><CalendarDays size={15} /> Exámenes recientes</h3>
          {data.recentExams.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-fg/40">Aún no hay exámenes terminados.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line/60">
              {data.recentExams.map((exam) => (
                <li key={exam.id} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg/70">
                    {exam.documentName} · {exam.format === 'oral' ? 'oral' : 'escrito'}
                  </span>
                  <span className="text-[11px] tabular-nums text-fg/45">{exam.score}%</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function StatCard({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <div className="card p-3">
      <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-fg/40">
        {icon} {label}
      </span>
      <p className="mt-1 font-display text-xl leading-none text-fg">{value}</p>
      <p className="mt-1 text-[10.5px] text-fg/35">{hint}</p>
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-fg/[.03] px-2 py-1.5">
      <p className="text-[9.5px] uppercase tracking-[0.1em] text-fg/35">{label}</p>
      <p className="truncate text-[11px] tabular-nums text-fg/70">{value}</p>
    </div>
  );
}

function EvolutionChart({ points }: { points: HermesProfileOverview['evolution'] }) {
  const max = 100;
  return (
    <div className="mt-4">
      <div className="flex h-36 items-end gap-1.5">
        {points.map((point) => {
          const height = Math.max(4, Math.round((Math.min(point.score, max) / max) * 100));
          return (
            <div key={point.id} className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[9.5px] tabular-nums text-fg/40">{point.score}%</span>
              <div
                className={cn('w-full rounded-t-md transition-colors', point.score >= 70 ? 'bg-emerald-500/60' : point.score >= 55 ? 'bg-amber-500/60' : 'bg-rose-500/50')}
                style={{ height: `${height}%` }}
                title={`${point.documentName} · ${point.score}%`}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[10px] text-fg/35">
        <span>{fmtDate(points[0]?.date)}</span>
        <span>{fmtDate(points[points.length - 1]?.date)}</span>
      </div>
    </div>
  );
}
