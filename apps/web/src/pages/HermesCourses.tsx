import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, Check, FileText, FolderPlus, GraduationCap, Loader2, Pencil, Plus,
  Trash2, Upload, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { hermes, formatBytes, type HermesCourse, type HermesDocument } from '../lib/hermes';
import { EmptyState, SectionHeader, Skeleton } from '../components/ui';
import { timeAgo, cn } from '../lib/utils';

export default function HermesCourses() {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('course');
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [uploading, setUploading] = useState(false);

  const courses = useQuery({ queryKey: ['hermes', 'courses'], queryFn: hermes.courses });
  const documents = useQuery({
    queryKey: ['hermes', 'documents', selectedId ?? 'all'],
    queryFn: () => hermes.documents(selectedId),
  });

  const selected = useMemo(
    () => (courses.data?.courses ?? []).find((course) => course.id === selectedId) ?? null,
    [courses.data?.courses, selectedId],
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['hermes', 'courses'] });
    void queryClient.invalidateQueries({ queryKey: ['hermes', 'documents'] });
  };

  const create = useMutation({
    mutationFn: () => hermes.createCourse(name.trim()),
    onSuccess: (data) => {
      setName('');
      invalidate();
      setParams({ course: data.course.id });
      toast.success('Curso creado.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const rename = useMutation({
    mutationFn: (course: HermesCourse) => hermes.renameCourse(course.id, renameValue.trim()),
    onSuccess: () => {
      setRenaming(null);
      invalidate();
      toast.success('Nombre actualizado.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const remove = useMutation({
    mutationFn: (course: HermesCourse) => hermes.removeCourse(course.id),
    onSuccess: () => {
      invalidate();
      setParams({});
      toast.success('Curso eliminado. Sus archivos quedaron en «Sin curso».');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const removeDoc = useMutation({
    mutationFn: (id: string) => hermes.removeDocument(id),
    onSuccess: () => {
      invalidate();
      toast.success('Archivo eliminado.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const result = await hermes.upload(Array.from(files).slice(0, 3), selectedId);
      const failed = result.documents.filter((doc) => doc.error);
      const ok = result.documents.length - failed.length;
      if (ok > 0) toast.success(`${ok} archivo(s) subido(s) al curso.`);
      failed.forEach((doc) => toast.error(`${doc.name}: ${doc.error}`));
      invalidate();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const replaceDoc = async (doc: HermesDocument, file: File) => {
    if (!window.confirm(`¿Reemplazar «${doc.name}» por «${file.name}»? El avance de tutoría y exámenes de ese archivo se reiniciará.`)) {
      return;
    }
    setUploading(true);
    try {
      const result = await hermes.upload([file], doc.courseId ?? selectedId);
      const created = result.documents.find((item) => !item.error && item.id);
      if (!created?.id) {
        const failed = result.documents.find((item) => item.error);
        throw new Error(failed?.error || 'No se pudo subir el archivo nuevo.');
      }
      await hermes.removeDocument(doc.id);
      invalidate();
      toast.success('Archivo reemplazado.');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const list = documents.data?.documents ?? [];

  if (selectedId && selected) {
    return (
      <div className="w-full max-w-5xl">
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-ghost btn-sm" onClick={() => setParams({})}>
            <ArrowLeft size={14} /> Mis cursos
          </button>
          <button
            className="btn btn-sm ml-auto"
            onClick={() => {
              setRenaming(selected.id);
              setRenameValue(selected.name);
            }}
          >
            <Pencil size={13} /> Renombrar
          </button>
          <button
            className="btn btn-sm !text-rose-600 dark:!text-rose-400"
            onClick={() => {
              if (window.confirm(`¿Eliminar el curso «${selected.name}»? Los archivos no se borran.`)) {
                remove.mutate(selected);
              }
            }}
          >
            <Trash2 size={13} /> Eliminar curso
          </button>
        </div>

        {renaming === selected.id ? (
          <div className="card mt-3 flex flex-wrap items-end gap-2 p-4">
            <label className="block min-w-[220px] flex-1">
              <span className="label">Nuevo nombre</span>
              <input
                className="input"
                value={renameValue}
                maxLength={80}
                onChange={(event) => setRenameValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && renameValue.trim()) rename.mutate(selected);
                }}
              />
            </label>
            <button
              className="btn btn-primary btn-sm"
              disabled={!renameValue.trim() || rename.isPending}
              onClick={() => rename.mutate(selected)}
            >
              <Check size={13} /> Guardar
            </button>
            <button className="btn btn-sm" onClick={() => setRenaming(null)}>
              <X size={13} /> Cancelar
            </button>
          </div>
        ) : (
          <SectionHeader
            eyebrow="Curso"
            title={selected.name}
            description="Sube varios archivos y estúdialos por separado. Hermes nunca mezcla este curso con otro."
          />
        )}

        <div className="card mt-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <div>
              <h2 className="font-display text-lg text-fg">Archivos del curso</h2>
              <p className="mt-0.5 text-[11.5px] text-fg/40">
                {list.length} archivo(s) · PDF, DOCX o TXT con texto seleccionable.
              </p>
            </div>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.txt,.md"
              className="hidden"
              onChange={(event) => void upload(event.target.files)}
            />
            <button
              className="btn btn-primary btn-sm ml-auto"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              Subir archivos
            </button>
          </div>

          <div className="mt-4 space-y-2">
            {documents.isLoading && <Skeleton className="h-16 w-full" />}
            {!documents.isLoading && list.length === 0 && (
              <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[12px] text-fg/40">
                Este curso todavía no tiene archivos. Sube el primero.
              </p>
            )}
            {list.map((doc: HermesDocument) => (
              <div key={doc.id} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-line/70 px-3 py-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-fg/[.05] text-fg/60">
                  <FileText size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-fg/85">{doc.name}</p>
                  <p className="truncate text-[11px] text-fg/40">
                    {doc.format} · {doc.pages ? `${doc.pages} pág.` : 'sin paginación'} · {formatBytes(doc.size)} · {doc.chunks} fragmento(s)
                  </p>
                </div>
                {doc.status === 'ready' ? (
                  <>
                    <Link to={`/hermes/tutoria?document=${doc.id}`} className="btn btn-sm">
                      <BookOpen size={13} /> Tutoría
                    </Link>
                    <Link to={`/hermes/cuestionarios?document=${doc.id}`} className="btn btn-sm">
                      <GraduationCap size={13} /> Examen
                    </Link>
                  </>
                ) : (
                  <span className="text-[11px] text-amber-700 dark:text-amber-300">Sin texto legible</span>
                )}
                <label
                  className={cn('btn btn-ghost btn-sm cursor-pointer', uploading && 'pointer-events-none opacity-50')}
                  title="Reemplazar este archivo por otro"
                >
                  <Upload size={13} /> Reemplazar
                  <input
                    type="file"
                    className="hidden"
                    accept=".pdf,.doc,.docx,.txt,.md"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.currentTarget.value = '';
                      if (file) void replaceDoc(doc, file);
                    }}
                  />
                </label>
                <button
                  className="btn btn-ghost btn-sm !text-rose-600 dark:!text-rose-400"
                  title="Eliminar archivo"
                  onClick={() => {
                    if (window.confirm(`¿Eliminar «${doc.name}»?`)) removeDoc.mutate(doc.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-5xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Mis cursos"
        description="Organiza tus materiales por materia. Cada curso guarda sus propios archivos y su avance por separado."
      />

      <div className="card mt-4 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-display text-lg text-fg">
          <FolderPlus size={17} /> Crear un curso
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            className="input min-w-[220px] flex-1"
            value={name}
            maxLength={80}
            placeholder="Ej. Derecho Civil"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && name.trim()) create.mutate();
            }}
          />
          <button
            className="btn btn-primary btn-sm"
            disabled={!name.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Crear curso
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {courses.isLoading && [0, 1].map((item) => <Skeleton key={item} className="h-28 w-full" />)}
        {courses.isError && (
          <div className="card col-span-full p-6 text-center">
            <p className="text-[13px] text-fg/60">
              No pudimos cargar tus cursos. {(courses.error as Error)?.message}
            </p>
          </div>
        )}
        {!courses.isLoading && (courses.data?.courses.length ?? 0) === 0 && (
          <div className="col-span-full">
            <EmptyState
              icon={<BookOpen size={20} />}
              title="Todavía no tienes cursos"
              description="Crea un curso para agrupar tus archivos por materia. También puedes seguir usando «Mis documentos» sin curso."
            />
          </div>
        )}
        {(courses.data?.courses ?? []).map((course) => (
          <div key={course.id} className="card p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
                <BookOpen size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-fg/90">{course.name}</p>
                <p className="text-[11px] text-fg/40">
                  {course.documents} archivo(s) · {course.ready} listo(s) · {timeAgo(course.createdAt)}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="btn btn-primary btn-sm"
                onClick={() => setParams({ course: course.id })}
              >
                <BookOpen size={13} /> Abrir curso
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setRenaming(course.id);
                  setRenameValue(course.name);
                }}
              >
                <Pencil size={13} /> Editar
              </button>
              <button
                className="btn btn-ghost btn-sm !text-rose-600 dark:!text-rose-400"
                onClick={() => {
                  if (window.confirm(`¿Eliminar el curso «${course.name}»? Los archivos no se borran.`)) {
                    remove.mutate(course);
                  }
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            {renaming === course.id && (
              <div className="mt-3 flex gap-2">
                <input
                  className="input"
                  value={renameValue}
                  maxLength={80}
                  onChange={(event) => setRenameValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && renameValue.trim()) rename.mutate(course);
                  }}
                />
                <button
                  className="btn btn-primary btn-sm"
                  disabled={!renameValue.trim() || rename.isPending}
                  onClick={() => rename.mutate(course)}
                >
                  <Check size={13} />
                </button>
                <button className="btn btn-sm" onClick={() => setRenaming(null)}>
                  <X size={13} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
