import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BarChart3, CheckCircle2, FileText, Flame, Target, TrendingUp } from 'lucide-react';
import { hermes } from '../lib/hermes';
import { Badge, SectionHeader, Skeleton } from '../components/ui';

export default function HermesProgress() {
  const progress = useQuery({ queryKey: ['hermes', 'progress'], queryFn: hermes.progress });

  if (progress.isLoading) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <Skeleton className="h-28 w-full" />
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 w-full" />)}
        </div>
      </div>
    );
  }

  if (progress.error) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <p className="text-sm text-rose-600">{(progress.error as Error).message}</p>
      </div>
    );
  }

  const data = progress.data;
  if (!data) return null;
  const summary = data.summary;
  const answered = Math.max(1, summary.answers);
  const distribution = [
    { label: 'Correctas', value: summary.correct, className: 'bg-emerald-500/70' },
    { label: 'Parciales', value: summary.partial, className: 'bg-amber-500/70' },
    { label: 'Incorrectas', value: summary.incorrect, className: 'bg-rose-500/70' },
    { label: 'Sin entender', value: summary.unclear, className: 'bg-sky-500/70' },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:px-8">
      <SectionHeader
        eyebrow="Hermes"
        title="Mi progreso"
        description="Datos reales de tus exámenes: puntajes, temas donde fallas y actividad registrada. Sin métricas inventadas."
        action={
          <Link to="/hermes/cuestionarios" className="btn btn-primary btn-sm">
            Practicar ahora <ArrowRight size={13} />
          </Link>
        }
      />

      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric icon={<Target size={15} />} label="Promedio" value={summary.examsCompleted ? `${summary.averageScore}%` : '—'} hint={`${summary.examsCompleted} examen(es) terminado(s)`} />
        <Metric icon={<TrendingUp size={15} />} label="Mejor puntaje" value={summary.examsCompleted ? `${summary.bestScore}%` : '—'} hint={`${summary.examsTotal} examen(es) en total`} />
        <Metric icon={<Flame size={15} />} label="Días de estudio" value={String(summary.studyDays)} hint={`Racha actual: ${summary.streak} día(s)`} />
        <Metric icon={<FileText size={15} />} label="Material estudiado" value={String(summary.documents)} hint={`${summary.documentChars.toLocaleString('es-PE')} caracteres procesados`} />
      </section>

      <section className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="card p-5">
          <h2 className="font-display text-lg text-fg">Cómo respondes</h2>
          <p className="mt-1 text-[12px] text-fg/45">{summary.answers} respuesta(s) registradas en total.</p>
          <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-fg/[.06]">
            {distribution.map((item) => (
              <div
                key={item.label}
                className={item.className}
                style={{ width: `${(item.value / answered) * 100}%` }}
                title={`${item.label}: ${item.value}`}
              />
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {distribution.map((item) => (
              <div key={item.label} className="flex items-center gap-2 text-[12px] text-fg/60">
                <span className={`h-2.5 w-2.5 rounded-full ${item.className}`} />
                <span className="flex-1">{item.label}</span>
                <span className="tabular-nums text-fg/80">{item.value}</span>
              </div>
            ))}
          </div>
          {summary.answers === 0 && (
            <p className="mt-4 rounded-xl bg-fg/[.03] px-3 py-2 text-[12px] text-fg/45">
              Todavía no has respondido preguntas. Crea un cuestionario para empezar a medir tu avance.
            </p>
          )}
        </div>

        <div className="card p-5">
          <h2 className="font-display text-lg text-fg">Precisión por sección</h2>
          <p className="mt-1 text-[12px] text-fg/45">Agrupado por la sección que Hermes extrajo del documento.</p>
          <div className="mt-4 space-y-3">
            {data.sections.length === 0 && <p className="py-6 text-center text-[12px] text-fg/40">Aún no hay secciones evaluadas.</p>}
            {data.sections.map((section) => (
              <div key={section.section}>
                <div className="flex items-center justify-between gap-3 text-[12px]">
                  <span className="min-w-0 truncate text-fg/65">{section.section}</span>
                  <span className="shrink-0 tabular-nums text-fg/50">{section.score}% · {section.total}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fg/[.06]">
                  <div
                    className={section.score >= 70 ? 'h-full rounded-full bg-emerald-500/70' : section.score >= 40 ? 'h-full rounded-full bg-amber-500/70' : 'h-full rounded-full bg-rose-500/70'}
                    style={{ width: `${Math.max(3, section.score)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          {data.weakTopics.length > 0 && (
            <div className="mt-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-fg/40">Necesitas reforzar</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.weakTopics.map((topic) => (
                  <Badge key={topic.section} tone="warn">{topic.section} · {topic.score}%</Badge>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="mt-4 card p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg text-fg">Actividad reciente</h2>
          <Link to="/hermes/cuestionarios" className="text-[12px] text-fg/45 hover:text-fg">Ver exámenes <ArrowRight size={12} className="inline" /></Link>
        </div>
        <div className="mt-3 space-y-1.5">
          {data.recentExams.length === 0 && (
            <p className="py-6 text-center text-[12px] text-fg/40">Sin exámenes todavía.</p>
          )}
          {data.recentExams.map((exam) => (
            <Link
              key={exam.id}
              to={`/hermes/cuestionarios?exam=${exam.id}`}
              className="flex items-center gap-3 rounded-xl border border-line/60 px-3 py-2.5 transition-colors hover:bg-fg/[.03]"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-fg/[.05] text-fg/55">
                {exam.status === 'completed' ? <CheckCircle2 size={15} /> : <BarChart3 size={15} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] text-fg/80">{exam.documentName}</p>
                <p className="text-[11px] text-fg/40">
                  {exam.format === 'oral' ? 'Oral' : 'Escrito'} · {exam.total} pregunta(s) ·{' '}
                  {new Date(exam.createdAt.replace(' ', 'T') + 'Z').toLocaleDateString('es-PE', { day: '2-digit', month: 'short' })}
                </p>
              </div>
              <span className="text-[12px] tabular-nums text-fg/60">
                {exam.status === 'completed' && exam.score !== null ? `${exam.score}%` : 'En curso'}
              </span>
              <ArrowRight size={13} className="text-fg/25" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function Metric({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 text-fg/45">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-fg/[.05]">{icon}</span>
        <span className="text-[11px] uppercase tracking-[0.14em]">{label}</span>
      </div>
      <p className="mt-3 text-2xl font-medium tabular-nums text-fg">{value}</p>
      <p className="mt-1 text-[11px] text-fg/40">{hint}</p>
    </div>
  );
}
