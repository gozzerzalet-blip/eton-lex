import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown, ChevronRight, ClipboardCopy, Download, Loader2, Minus, Plus,
  RefreshCw, Sparkles, TreePine,
} from 'lucide-react';
import { toast } from 'sonner';
import { hermes, type HermesOutlineNode } from '../lib/hermes';
import { Badge, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

function toMarkdown(node: HermesOutlineNode, depth = 0): string {
  const line = `${'  '.repeat(depth)}- **${node.title}**${node.page ? ` (p. ${node.page})` : ''}${node.summary ? ` — ${node.summary}` : ''}`;
  return [line, ...node.children.map((child) => toMarkdown(child, depth + 1))].join('\n');
}

export default function HermesOutline() {
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  const [courseId, setCourseId] = useState('');
  const [documentId, setDocumentId] = useState(params.get('document') ?? '');
  const [zoom, setZoom] = useState(100);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<HermesOutlineNode | null>(null);

  const courses = useQuery({ queryKey: ['hermes', 'courses'], queryFn: hermes.courses });
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: () => hermes.documents() });
  const analysis = useQuery({
    queryKey: ['hermes', 'analysis', documentId],
    queryFn: () => hermes.analysis(documentId),
    enabled: Boolean(documentId),
    staleTime: 5 * 60 * 1000,
  });

  const refresh = useMutation({
    mutationFn: () => hermes.refreshAnalysis(documentId),
    onSuccess: (data) => {
      queryClient.setQueryData(['hermes', 'analysis', documentId], data);
      setExpanded(new Set(data.analysis.outline.children.map((child) => child.id)));
      toast.success('Esquema actualizado desde el documento.');
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const docs = useMemo(
    () => (documents.data?.documents ?? []).filter((doc) => !courseId || doc.courseId === courseId),
    [documents.data, courseId],
  );

  useEffect(() => {
    if (documentId && !docs.some((doc) => doc.id === documentId)) {
      const doc = (documents.data?.documents ?? []).find((item) => item.id === documentId);
      if (doc) setCourseId(doc.courseId ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents.data]);

  const outline = analysis.data?.analysis.outline;
  useEffect(() => {
    if (outline) {
      setExpanded(new Set(outline.children.map((child) => child.id)));
      setSelected(outline);
    }
  }, [outline?.id, documentId]);

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copy = async () => {
    if (!outline) return;
    try {
      await navigator.clipboard.writeText(toMarkdown(outline));
      toast.success('Esquema copiado en formato de texto.');
    } catch {
      toast.error('El navegador no permitió copiar. Usa la descarga.');
    }
  };

  const download = (format: 'md' | 'json') => {
    if (!outline || !analysis.data) return;
    const content = format === 'md' ? toMarkdown(outline) : JSON.stringify(analysis.data.analysis, null, 2);
    const blob = new Blob([content], { type: format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `esquema-${analysis.data.analysis.documentName.replace(/[^\w\-]+/g, '-').slice(0, 60)}.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full max-w-6xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Esquema jerárquico"
        description="Convierte un archivo en un árbol de temas y subtemas con el orden y los títulos reales del documento. Puedes expandir, copiar y descargar el esquema."
      />

      <div className="card mt-4 grid gap-3 p-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="outline-course">Curso</label>
          <select
            id="outline-course"
            className="input"
            value={courseId}
            onChange={(event) => {
              setCourseId(event.target.value);
              setDocumentId('');
            }}
          >
            <option value="">Todos mis cursos</option>
            {(courses.data?.courses ?? []).map((course) => (
              <option key={course.id} value={course.id}>{course.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="outline-doc">Archivo</label>
          <select
            id="outline-doc"
            className="input"
            value={documentId}
            onChange={(event) => setDocumentId(event.target.value)}
          >
            <option value="">Elige un documento</option>
            {docs.map((doc) => (
              <option key={doc.id} value={doc.id} disabled={doc.status !== 'ready'}>
                {doc.name}{doc.status !== 'ready' ? ' (sin texto)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!documentId && (
        <div className="card mt-4 flex flex-col items-center gap-2 px-6 py-10 text-center">
          <TreePine size={26} className="text-fg/25" />
          <p className="text-[13px] text-fg/65">Elige un archivo para construir su esquema.</p>
          <p className="max-w-md text-[11.5px] text-fg/40">
            Hermes respeta los títulos, el orden y las referencias del documento. No agrega temas que no estén escritos.
          </p>
        </div>
      )}

      {analysis.isLoading && <Skeleton className="mt-4 h-64 w-full" />}
      {analysis.error && (
        <p className="mt-4 rounded-xl bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
          {(analysis.error as Error).message}
        </p>
      )}

      {analysis.data && outline && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge tone={analysis.data.analysis.generatedBy === 'ai' ? 'success' : 'neutral'}>
              {analysis.data.analysis.generatedBy === 'ai' ? 'Analizado con IA' : 'Análisis extractivo'}
            </Badge>
            <span className="text-[11px] text-fg/40">
              {analysis.data.analysis.concepts.length} concepto(s) · {analysis.data.analysis.documentName}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button className="btn btn-ghost btn-sm" onClick={() => setZoom((value) => Math.max(70, value - 10))} title="Reducir">
                <Minus size={14} />
              </button>
              <span className="w-10 text-center text-[11px] tabular-nums text-fg/45">{zoom}%</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setZoom((value) => Math.min(150, value + 10))} title="Ampliar">
                <Plus size={14} />
              </button>
              <button className="btn btn-sm" onClick={() => void copy()}>
                <ClipboardCopy size={14} /> Copiar
              </button>
              <button className="btn btn-sm" onClick={() => download('md')}>
                <Download size={14} /> Markdown
              </button>
              <button className="btn btn-sm" onClick={() => download('json')}>
                <Download size={14} /> JSON
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => refresh.mutate()}
                disabled={refresh.isPending}
                title="Volver a analizar el documento"
              >
                {refresh.isPending ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              </button>
            </div>
          </div>

          <div className="mt-3 grid gap-3 lg:grid-cols-[1.5fr_1fr]">
            <div className="card max-h-[68vh] overflow-auto p-4">
              <div style={{ fontSize: `${zoom}%` }}>
                <TreeNode
                  node={outline}
                  depth={0}
                  expanded={expanded}
                  onToggle={toggle}
                  onSelect={setSelected}
                  selectedId={selected?.id ?? null}
                  defaultOpen
                />
              </div>
            </div>
            <div className="card h-fit p-4">
              {selected ? (
                <>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-fg/40">Concepto seleccionado</p>
                  <h3 className="mt-2 font-display text-lg leading-snug text-fg">{selected.title}</h3>
                  {selected.page && <p className="mt-1 text-[11px] text-fg/40">Página {selected.page}</p>}
                  <p className="mt-3 whitespace-pre-wrap text-[12.5px] leading-relaxed text-fg/65">
                    {selected.summary || 'Este nodo agrupa los subtemas que aparecen debajo en el esquema.'}
                  </p>
                  {selected.children.length > 0 && (
                    <p className="mt-3 text-[11px] text-fg/40">
                      {selected.children.length} rama(s) dependen de este concepto.
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[12px] text-fg/45">Toca cualquier nodo para leer su explicación y su página.</p>
              )}

              <div className="mt-5">
                <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-fg/40">
                  <Sparkles size={12} /> Conceptos clave
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {analysis.data.analysis.concepts.slice(0, 12).map((concept) => (
                    <span key={concept.id} className="rounded-full border border-line/70 px-2 py-0.5 text-[10.5px] text-fg/55">
                      {concept.term}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function TreeNode({
  node,
  depth,
  expanded,
  onToggle,
  onSelect,
  selectedId,
  defaultOpen,
}: {
  node: HermesOutlineNode;
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onSelect: (node: HermesOutlineNode) => void;
  selectedId: string | null;
  defaultOpen?: boolean;
}) {
  const isOpen = defaultOpen || expanded.has(node.id);
  const hasChildren = node.children.length > 0;
  return (
    <div className={cn(depth > 0 && 'ml-3 border-l border-line/50 pl-3')}>
      <div
        className={cn(
          'group flex items-start gap-1.5 rounded-lg px-1.5 py-1 transition-colors',
          selectedId === node.id ? 'bg-fg/[.06]' : 'hover:bg-fg/[.03]',
        )}
      >
        <button
          type="button"
          className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg/40 hover:text-fg"
          onClick={() => (hasChildren ? onToggle(node.id) : onSelect(node))}
          aria-label={hasChildren ? (isOpen ? 'Contraer' : 'Expandir') : 'Ver concepto'}
        >
          {hasChildren ? (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="h-1.5 w-1.5 rounded-full bg-fg/30" />}
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { onSelect(node); if (hasChildren) onToggle(node.id); }}>
          <span className={cn('block leading-snug text-fg/85', depth === 0 ? 'text-[14px] font-semibold' : depth === 1 ? 'text-[12.5px] font-medium' : 'text-[12px]')}>
            {node.title}
          </span>
          {node.page && <span className="text-[10px] text-fg/35">p. {node.page}</span>}
        </button>
      </div>
      {hasChildren && isOpen && (
        <div className="mt-0.5">
          {node.children.map((child) => (
            <TreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
              onSelect={onSelect}
              selectedId={selectedId}
            />
          ))}
        </div>
      )}
    </div>
  );
}
