import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle, BookOpen, CheckCircle2, Eye, FileText, Gamepad2, Loader2, Network, RefreshCw, Trash2, Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatBytes, hermes, type HermesDocument } from '../lib/hermes';
import { Badge, EmptyState, Modal, SectionHeader, Skeleton } from '../components/ui';

export default function HermesDocuments() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<HermesDocument | null>(null);
  const [dragging, setDragging] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [replaceId, setReplaceId] = useState<string | null>(null);

  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: () => hermes.documents() });
  const courses = useQuery({ queryKey: ['hermes', 'courses'], queryFn: hermes.courses });
  const preview = useQuery({
    queryKey: ['hermes', 'documents', previewId, 'preview'],
    queryFn: () => hermes.preview(previewId as string),
    enabled: Boolean(previewId),
  });

  const upload = useMutation({
    mutationFn: (files: File[]) => hermes.upload(files),
    onSuccess: (data) => {
      const ok = data.documents.filter((d) => !d.error);
      const failed = data.documents.filter((d) => d.error);
      ok.forEach((doc) => {
        if (doc.status === 'empty' || doc.note?.toLowerCase().includes('no se detectó texto')) {
          toast.warning(`${doc.name ?? 'Documento'}: ${doc.note ?? 'sin texto legible'}`);
        } else {
          toast.success(`${doc.name ?? 'Documento'} listo`, { description: doc.note ?? undefined });
        }
      });
      failed.forEach((doc) => toast.error(`${doc.name ?? 'Archivo'}: ${doc.error}`));
      queryClient.invalidateQueries({ queryKey: ['hermes', 'documents'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'progress'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const move = useMutation({
    mutationFn: (input: { id: string; courseId: string | null }) =>
      hermes.moveDocument(input.id, input.courseId),
    onSuccess: () => {
      toast.success('Documento organizado por curso.');
      queryClient.invalidateQueries({ queryKey: ['hermes', 'documents'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'courses'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => hermes.removeDocument(id),
    onSuccess: () => {
      toast.success('Documento eliminado');
      setPreviewId(null);
      queryClient.invalidateQueries({ queryKey: ['hermes', 'documents'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'progress'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'exams'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'courses'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const replace = useMutation({
    mutationFn: async (file: File) => {
      const target = replaceTarget.current;
      const created = await hermes.upload([file], target?.courseId ?? null);
      const doc = created.documents.find((d) => !d.error);
      if (!doc?.id) throw new Error(created.documents[0]?.error ?? 'No se pudo procesar el archivo nuevo.');
      if (target) await hermes.removeDocument(target.id);
      return created;
    },
    onSuccess: (data) => {
      const doc = data.documents[0];
      toast.success(`${doc?.name ?? 'Documento'} reemplazado`, { description: doc?.note ?? undefined });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'documents'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'progress'] });
      queryClient.invalidateQueries({ queryKey: ['hermes', 'courses'] });
    },
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => setReplaceId(null),
  });

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const accepted = Array.from(files).slice(0, 3);
    const invalid = accepted.filter(
      (f) => !/\.(pdf|docx|doc|txt|md)$/i.test(f.name) && !/pdf|word|text/.test(f.type),
    );
    if (invalid.length > 0) {
      toast.error(`Formato no compatible: ${invalid.map((f) => f.name).join(', ')}. Usa PDF, DOCX o TXT.`);
      return;
    }
    upload.mutate(accepted);
  };

  const docs = documents.data?.documents ?? [];
  const busy = upload.isPending || replace.isPending;

  return (
    <div className="w-full max-w-5xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Mis documentos"
        description="Hermes estudia exactamente el texto de estos archivos. Si un PDF viene escaneado y no tiene texto, te lo dice: no inventa su contenido."
        action={
          <button className="btn btn-primary btn-sm" onClick={() => inputRef.current?.click()} disabled={busy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {busy ? 'Procesando…' : 'Subir archivos'}
          </button>
        }
      />

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,.doc,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        multiple
        className="hidden"
        onChange={(event) => {
          handleFiles(event.target.files);
          event.currentTarget.value = '';
        }}
      />
      <input
        ref={replaceRef}
        type="file"
        accept=".pdf,.docx,.doc,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) replace.mutate(file);
          event.currentTarget.value = '';
        }}
      />

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          handleFiles(event.dataTransfer.files);
        }}
        className={`card mt-5 flex flex-col items-center justify-center gap-2 border-dashed px-6 py-9 text-center transition-colors ${
          dragging ? 'border-fg/40 bg-fg/[.04]' : ''
        }`}
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-fg/[.05] text-fg/60">
          <Upload size={20} />
        </span>
        <p className="text-[13px] text-fg/75">Arrastra tus apuntes aquí o elige un archivo</p>
        <p className="text-[11px] text-fg/40">PDF con texto, DOCX o TXT · hasta 3 archivos · 10 MB por archivo</p>
      </div>

      <div className="mt-6 space-y-2">
        {documents.isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}

        {!documents.isLoading && docs.length === 0 && (
          <EmptyState
            icon={<FileText size={22} />}
            title="Todavía no hay documentos"
            description="Sube el capítulo, la separata o el texto que tienes que estudiar. Hermes construirá preguntas solo con ese contenido."
            action={
              <button className="btn btn-primary btn-sm" onClick={() => inputRef.current?.click()}>
                <Upload size={14} /> Subir mi primer documento
              </button>
            }
          />
        )}

        {docs.map((doc) => (
          <article key={doc.id} className="card p-4">
            <div className="flex flex-wrap items-start gap-3">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
                <FileText size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-[14px] font-medium text-fg">{doc.name}</h3>
                  <Badge tone={doc.status === 'ready' ? 'success' : 'warn'}>
                    {doc.status === 'ready' ? 'Texto extraído' : 'Sin texto legible'}
                  </Badge>
                  <span className="text-[11px] text-fg/35">{doc.format}</span>
                </div>
                <p className="mt-1 text-[11.5px] text-fg/45">
                  {formatBytes(doc.size)}
                  {doc.pages ? ` · ${doc.pages} página(s)` : ' · sin paginación'}
                  {' · '}
                  {doc.chars.toLocaleString('es-PE')} caracteres · {doc.chunks} fragmento(s)
                </p>
                {doc.status !== 'ready' && (
                  <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] text-amber-800 dark:text-amber-300">
                    <AlertCircle size={13} className="mt-0.5 shrink-0" />
                    No se detectó texto. Si es un PDF escaneado necesitas OCR, que no está configurado en el servidor; Hermes no inventará su contenido.
                  </p>
                )}
                {(courses.data?.courses.length ?? 0) > 0 && (
                  <label className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-fg/45">
                    Curso
                    <select
                      className="input h-8 w-auto max-w-[240px] py-0 text-[11.5px]"
                      value={doc.courseId ?? ''}
                      disabled={move.isPending}
                      onChange={(event) => move.mutate({ id: doc.id, courseId: event.target.value || null })}
                    >
                      <option value="">Sin curso</option>
                      {(courses.data?.courses ?? []).map((course) => (
                        <option key={course.id} value={course.id}>
                          {course.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <button className="btn btn-ghost btn-sm" onClick={() => setPreviewId(doc.id)}>
                  <Eye size={13} /> Ver texto
                </button>
                {doc.status === 'ready' && (
                  <>
                    <Link to={`/hermes/tutoria?document=${doc.id}`} className="btn btn-ghost btn-sm" title="Estudiar con tutoría">
                      <BookOpen size={13} /> Tutoría
                    </Link>
                    <Link to={`/hermes/cuestionarios?document=${doc.id}`} className="btn btn-sm" title="Crear un examen de este archivo">
                      <CheckCircle2 size={13} /> Examen
                    </Link>
                    <Link to={`/hermes/juegos?document=${doc.id}`} className="btn btn-ghost btn-sm" title="Jugar con este archivo">
                      <Gamepad2 size={13} /> Jugar
                    </Link>
                    <Link to={`/hermes/esquema?document=${doc.id}`} className="btn btn-ghost btn-sm" title="Ver el esquema jerárquico">
                      <Network size={13} /> Esquema
                    </Link>
                  </>
                )}
                <button
                  className="btn btn-ghost btn-sm"
                  title="Reemplazar por otro archivo"
                  disabled={busy}
                  onClick={() => {
                    replaceTarget.current = doc;
                    setReplaceId(doc.id);
                    replaceRef.current?.click();
                  }}
                >
                  {replace.isPending && replaceId === doc.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                </button>
                <button
                  className="btn btn-ghost btn-sm text-rose-600 dark:text-rose-400"
                  title="Eliminar documento"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`¿Eliminar «${doc.name}»? También se eliminarán los exámenes creados con él.`)) {
                      remove.mutate(doc.id);
                    }
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>

      <Modal open={Boolean(previewId)} onClose={() => setPreviewId(null)} title={preview.data?.document.name ?? 'Texto procesado'} width="max-w-3xl">
        {preview.isLoading && <div className="space-y-2 py-4"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /></div>}
        {preview.error && <p className="py-4 text-sm text-rose-600">{(preview.error as Error).message}</p>}
        {preview.data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-fg/45">
              <Badge tone={preview.data.document.status === 'ready' ? 'success' : 'warn'}>
                {preview.data.document.status === 'ready' ? 'Listo para estudiar' : 'Sin texto'}
              </Badge>
              <span>{preview.data.document.pages ? `${preview.data.document.pages} página(s)` : 'Sin paginación'}</span>
              <span>·</span>
              <span>{preview.data.totalChunks} fragmento(s) con página/sección</span>
            </div>
            {preview.data.document.ocrNote && (
              <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
                {preview.data.document.ocrNote}
              </p>
            )}
            <div className="max-h-[46vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-line/60 bg-paper/60 p-4 text-[12.5px] leading-relaxed text-fg/75">
              {preview.data.preview || 'No hay texto extraído en este archivo.'}
            </div>
            {preview.data.truncated && <p className="text-[11px] text-fg/40">Vista parcial: se muestran los primeros 14.000 caracteres del documento procesado.</p>}
            {preview.data.chunks.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-fg/40">Fragmentos y ubicación</p>
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {preview.data.chunks.map((chunk) => (
                    <div key={chunk.id} className="rounded-lg border border-line/50 px-2.5 py-2 text-[11.5px] text-fg/55">
                      <span className="mr-2 font-medium text-fg/70">
                        #{chunk.index + 1} · pág. {chunk.page ?? 's/n'}
                      </span>
                      {chunk.section ? `· ${chunk.section} · ` : ''}
                      {chunk.excerpt}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
