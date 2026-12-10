import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, BookOpenCheck, FileText, Flame, FolderOpen, Gamepad2, GraduationCap, MessageSquare, Mic, Network, Palette, Sparkles, Upload, UsersRound,
} from 'lucide-react';
import { hermes, MODE_INFO, type HermesStudyMode } from '../lib/hermes';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { HermesReminderCard } from '../components/HermesReminderCard';
import { Badge, Skeleton } from '../components/ui';

export default function Hermes() {
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: () => hermes.documents() });
  const courses = useQuery({ queryKey: ['hermes', 'courses'], queryFn: hermes.courses });
  const progress = useQuery({ queryKey: ['hermes', 'progress'], queryFn: hermes.progress });
  const exams = useQuery({ queryKey: ['hermes', 'exams'], queryFn: hermes.exams });

  const docs = documents.data?.documents ?? [];
  const ready = docs.filter((d) => d.status === 'ready');
  const summary = progress.data?.summary;
  const recent = (exams.data?.exams ?? []).slice(0, 3);

  return (
    <div className="w-full max-w-6xl">
      <section className="card relative overflow-hidden p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-fg/[.03] blur-2xl" />
        <div className="relative grid items-center gap-6 sm:grid-cols-[190px_1fr]">
          <div className="flex justify-center sm:justify-start">
            <HermesTutorAvatar size={180} state={ready.length > 0 ? 'idle' : 'thinking'} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg/40">Tu tutor académico</p>
            <h1 className="mt-2 font-display text-3xl leading-tight text-fg sm:text-[2.6rem]">Hola, soy Hermes.</h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-fg/60">
              Estudio tus documentos y te examino solo sobre lo que está escrito en ellos. Te pregunto, leo
              tus respuestas, te corrijo y te indico la página exacta para que lo compruebes tú mismo.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to="/hermes/documentos" className="btn btn-primary btn-sm">
                <Upload size={14} /> Subir un documento
              </Link>
              <Link to="/hermes/hablar" className="btn btn-sm">
                <MessageSquare size={14} /> Conversar con Hermes
              </Link>
              <Link to="/hermes/cuestionarios" className="btn btn-sm">
                <GraduationCap size={14} /> Crear un examen
              </Link>
              <Link to="/hermes/grupos" className="btn btn-sm">
                <UsersRound size={14} /> Tutoría en grupo
              </Link>
            </div>
            {ready.length === 0 && (
              <p className="mt-3 rounded-xl border border-line/70 bg-fg/[.03] px-3 py-2 text-[12px] text-fg/55">
                Para empezar, sube un PDF, DOCX o TXT con el material que estás estudiando. Hermes no responde
                con conocimiento inventado: si algo no está en el documento, te lo dice.
              </p>
            )}
          </div>
        </div>
      </section>

      <HermesReminderCard />

      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<FileText size={16} />}
          label="Documentos listos"
          value={documents.isLoading ? '—' : String(ready.length)}
          hint={`${docs.length} archivo(s) subido(s)`}
        />
        <StatCard
          icon={<BookOpenCheck size={16} />}
          label="Exámenes completados"
          value={summary ? String(summary.examsCompleted) : '—'}
          hint={summary ? `${summary.answers} respuesta(s) registradas` : 'Aún sin exámenes'}
        />
        <StatCard
          icon={<Sparkles size={16} />}
          label="Promedio"
          value={summary && summary.examsCompleted > 0 ? `${summary.averageScore}%` : '—'}
          hint={summary && summary.examsCompleted > 0 ? `Mejor: ${summary.bestScore}%` : 'Se calcula con exámenes terminados'}
        />
        <StatCard
          icon={<Flame size={16} />}
          label="Días de estudio"
          value={summary ? String(summary.studyDays) : '—'}
          hint={summary ? `Racha actual: ${summary.streak} día(s)` : 'Sin actividad todavía'}
        />
      </section>

      <section className="mt-8">
        <div className="mb-3">
          <h2 className="font-display text-xl text-fg">¿Qué quieres hacer?</h2>
          <p className="mt-1 text-[12px] text-fg/45">Elige una actividad. Tus cursos mantienen el material y el avance separados.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <Link to="/hermes/tutoria" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <BookOpenCheck size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Tutoría</span>
              <span className="block text-[11px] text-fg/45">Aprende el documento subtema por subtema.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/cuestionarios?formato=oral" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <Mic size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Examen oral</span>
              <span className="block text-[11px] text-fg/45">Una pregunta por turno; responde dictando.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/cuestionarios?formato=escrito" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <GraduationCap size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Examen escrito</span>
              <span className="block text-[11px] text-fg/45">Preguntas organizadas, nota y recomendaciones.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/hablar" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <MessageSquare size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Hablar con Hermes</span>
              <span className="block text-[11px] text-fg/45">Consultas académicas sobre el tema que estudias.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/juegos" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <Gamepad2 size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Jugando con Hermes</span>
              <span className="block text-[11px] text-fg/45">Sopa de letras, crucigramas, casos y más.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/esquema" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <Network size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Esquema jerárquico</span>
              <span className="block text-[11px] text-fg/45">Temas, subtemas y conceptos del archivo.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/cursos" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <FolderOpen size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Mis cursos</span>
              <span className="block text-[11px] text-fg/45">
                {courses.data ? `${courses.data.courses.length} curso(s) · ${ready.length} archivo(s) listo(s)` : 'Organiza tus materias y archivos.'}
              </span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
          <Link to="/hermes/grupos" className="card group flex items-center gap-3 p-4 transition-colors hover:bg-fg/[.03]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
              <UsersRound size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">Tutoría en grupo</span>
              <span className="block text-[11px] text-fg/45">Crea una sala o entra con un código.</span>
            </span>
            <ArrowRight size={14} className="text-fg/25 group-hover:text-fg/50" />
          </Link>
        </div>
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-xl text-fg">Cómo puedes estudiar</h2>
            <p className="mt-1 text-[12px] text-fg/45">Hermes adapta las preguntas al modo que elijas. Todo sale del documento.</p>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(MODE_INFO) as HermesStudyMode[]).map((mode) => (
            <div key={mode} className="card p-4">
              <p className="text-[13px] font-medium text-fg">{MODE_INFO[mode].label}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-fg/50">{MODE_INFO[mode].description}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-8 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="card p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg text-fg">Tus documentos</h2>
            <Link to="/hermes/documentos" className="text-[12px] text-fg/45 hover:text-fg">
              Ver todos <ArrowRight size={12} className="inline" />
            </Link>
          </div>
          <div className="mt-3 space-y-2">
            {documents.isLoading && <Skeleton className="h-14 w-full" />}
            {!documents.isLoading && docs.length === 0 && (
              <p className="py-6 text-center text-[12px] text-fg/40">Todavía no has subido material de estudio.</p>
            )}
            {docs.slice(0, 4).map((doc) => (
              <div key={doc.id} className="flex items-center gap-3 rounded-xl border border-line/60 px-3 py-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-fg/[.05] text-fg/60">
                  <FileText size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-fg/85">{doc.name}</p>
                  <p className="truncate text-[11px] text-fg/40">
                    {doc.format} · {doc.pages ? `${doc.pages} pág.` : 'sin paginación'} · {doc.chunks} fragmento(s)
                  </p>
                </div>
                <Badge tone={doc.status === 'ready' ? 'success' : 'warn'}>
                  {doc.status === 'ready' ? 'Listo' : 'Sin texto'}
                </Badge>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg text-fg">Últimos exámenes</h2>
            <Link to="/hermes/cuestionarios" className="text-[12px] text-fg/45 hover:text-fg">
              Historial <ArrowRight size={12} className="inline" />
            </Link>
          </div>
          <div className="mt-3 space-y-2">
            {!exams.isLoading && recent.length === 0 && (
              <p className="py-6 text-center text-[12px] text-fg/40">Aún no hay exámenes creados.</p>
            )}
            {recent.map((exam) => (
              <Link
                key={exam.id}
                to={`/hermes/cuestionarios?exam=${exam.id}`}
                className="flex items-center gap-3 rounded-xl border border-line/60 px-3 py-2.5 transition-colors hover:bg-fg/[.03]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-fg/[.05] text-fg/60">
                  {exam.format === 'oral' ? <Mic size={15} /> : <GraduationCap size={15} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-fg/85">{exam.documentName}</p>
                  <p className="text-[11px] text-fg/40">
                    {exam.format === 'oral' ? 'Oral' : 'Escrito'} · {exam.answered}/{exam.total} respondidas
                  </p>
                </div>
                <span className="text-[12px] tabular-nums text-fg/60">
                  {exam.status === 'completed' && exam.score !== null ? `${exam.score}%` : 'En curso'}
                </span>
              </Link>
            ))}
          </div>
          <Link to="/hermes/personalizar" className="mt-4 flex items-center gap-2 rounded-xl border border-line/60 px-3 py-2.5 text-[12px] text-fg/60 hover:bg-fg/[.03]">
            <Palette size={14} /> Personaliza los accesorios de Hermes
            <ArrowRight size={12} className="ml-auto" />
          </Link>
        </div>
      </section>
    </div>
  );
}

function StatCard({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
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
