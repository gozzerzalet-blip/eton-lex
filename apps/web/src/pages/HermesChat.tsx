import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle, BookOpen, Loader2, Send,
} from 'lucide-react';
import { toast } from 'sonner';
import { hermes, type HermesChatMessage, type HermesCitation } from '../lib/hermes';
import { api } from '../lib/api';
import { type HermesState } from '../components/HermesAvatar';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { Badge, SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const STATE_LABEL: Record<HermesState, string> = {
  idle: 'En espera',
  listening: 'Atento',
  thinking: 'Pensando…',
  speaking: 'Explicando',
  correct: 'Respuesta correcta',
  partial: 'Respuesta parcial',
  incorrect: 'Respuesta incorrecta',
  unclear: 'No se entendió',
  surprised: 'Sorprendido',
  error: 'Problema de conexión',
  finished: 'Examen terminado',
};

export default function HermesChat() {
  const [documentId, setDocumentId] = useState<string>('');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<HermesChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [avatarState, setAvatarState] = useState<HermesState>('idle');
  const bottomRef = useRef<HTMLDivElement>(null);

  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: hermes.documents });
  const history = useQuery({
    queryKey: ['hermes', 'chat', documentId || 'all'],
    queryFn: () => hermes.history(documentId || null),
  });

  useEffect(() => {
    if (history.data) setMessages(history.data.messages);
    setAvatarState('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, history.data]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    const userMessage: HermesChatMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      content: text,
      citations: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setSending(true);
    setAvatarState('thinking');
    const assistantId = `local-a-${Date.now()}`;
    let answer = '';
    try {
      const response = await api<Response>(
        '/hermes/chat/stream',
        {
          method: 'POST',
          body: JSON.stringify({ message: text, documentId: documentId || null }),
        },
        { raw: true },
      );
      if (!response.body) throw new Error('El servidor no devolvió la respuesta.');
      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: 'assistant',
          content: '',
          citations: [],
          createdAt: new Date().toISOString(),
        },
      ]);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload: {
        citations?: HermesCitation[];
        noInfo?: boolean;
        fallback?: boolean;
      } | null = null;

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const lines = block.split('\n');
          const event = lines.find((line) => line.startsWith('event:'))?.slice(6).trim() ?? 'message';
          const dataLine = lines.find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine.slice(5).trim());
          if (event === 'delta' && typeof payload.text === 'string') {
            answer += payload.text;
            setMessages((prev) =>
              prev.map((message) => (message.id === assistantId ? { ...message, content: answer } : message)),
            );
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            throw new Error(payload.message || 'No se pudo completar la respuesta.');
          }
        }
      }

      if (!answer.trim()) throw new Error('La respuesta llegó vacía.');
      setMessages((prev) =>
        prev.map((message) =>
          message.id === assistantId
            ? { ...message, content: answer, citations: donePayload?.citations ?? [] }
            : message,
        ),
      );
      setAvatarState(donePayload?.noInfo ? 'partial' : 'correct');
      window.setTimeout(() => setAvatarState('idle'), 1600);
    } catch (err) {
      toast.error((err as Error).message);
      setAvatarState('error');
      setMessages((prev) => [
        ...prev.filter((message) => !(message.id === assistantId && !message.content.trim())),
        {
          id: `local-e-${Date.now()}`,
          role: 'assistant',
          content: 'No pude conectar con el servidor de Hermes. Tu mensaje no se guardó. Inténtalo otra vez.',
          citations: [],
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const readyDocs = (documents.data?.documents ?? []).filter((doc) => doc.status === 'ready');

  return (
    <div className="w-full max-w-5xl">
      <SectionHeader
        eyebrow="Hermes"
        title="Consultar a Hermes"
        description="Pregúntale por tu material: responde solo con lo que está en tus documentos y cada afirmación lleva su fuente. Todo por escrito."
      />

      <div className="card mt-4 grid gap-4 p-4 sm:grid-cols-[150px_1fr] sm:p-5">
        <div className="flex flex-col items-center gap-2">
          <HermesTutorAvatar size={140} state={avatarState} />
          <p className="text-[11px] uppercase tracking-[0.14em] text-fg/40">{STATE_LABEL[avatarState]}</p>
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor="hermes-doc">Documento de consulta</label>
          <select
            id="hermes-doc"
            className="input"
            value={documentId}
            onChange={(event) => setDocumentId(event.target.value)}
          >
            <option value="">Todos mis documentos</option>
            {readyDocs.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name} ({doc.format})
              </option>
            ))}
          </select>
          {documents.isLoading && <Skeleton className="mt-2 h-4 w-2/3" />}
          {!documents.isLoading && readyDocs.length === 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              No tienes documentos con texto. Sube uno en «Mis documentos» para que Hermes pueda responderte.
            </p>
          )}
        </div>
      </div>

      <div className="card mt-3 flex min-h-[46vh] flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {history.isLoading && <Skeleton className="h-20 w-3/4" />}
          {!history.isLoading && messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center">
              <BookOpen size={22} className="text-fg/25" />
              <p className="text-[13px] text-fg/60">Pregúntame algo sobre tu documento.</p>
              <p className="max-w-md text-[11.5px] text-fg/40">
                Por ejemplo: «¿Cuáles son los requisitos que menciona el texto?», «Explícame esta definición con
                palabras sencillas» o «¿Qué diferencia hay entre estos dos conceptos según el documento?».
              </p>
            </div>
          )}

          {messages.map((message) => (
            <MessageBubble key={message.id} message={message} />
          ))}

          {sending && (
            <div className="flex items-center gap-2 text-[12px] text-fg/40">
              <Loader2 size={14} className="animate-spin" /> Hermes está buscando en tus documentos…
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-line/70 p-3 sm:p-4">
          <div className="flex items-end gap-2">
            <textarea
              className="input min-h-[46px] max-h-40 resize-y py-2.5"
              rows={1}
              value={input}
              placeholder="Escribe tu pregunta…"
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <button className="btn btn-primary btn-sm h-[46px] px-4" onClick={() => void send()} disabled={sending || !input.trim()}>
              {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-fg/35">
            <span className="ml-auto">Enter envía · Shift+Enter salta de línea</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: HermesChatMessage }) {
  const isUser = message.role === 'user';
  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div className={cn('max-w-[88%] sm:max-w-[78%]', isUser && 'text-right')}>
        <div
          className={cn(
            'inline-block rounded-2xl px-3.5 py-2.5 text-left text-[13px] leading-relaxed whitespace-pre-wrap',
            isUser
              ? 'bg-fg text-paper'
              : 'border border-line/60 bg-paper/70 text-fg/85',
          )}
        >
          {message.content}
        </div>
        {!isUser && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <CitationList citations={message.citations} />
          </div>
        )}
      </div>
    </div>
  );
}

export function CitationList({ citations }: { citations: HermesCitation[] }) {
  if (!citations || citations.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 print:hidden">
      {citations.map((citation) => (
        <Badge key={`${citation.ref}-${citation.chunkIndex}`} tone="neutral">
          {citation.label}
        </Badge>
      ))}
    </div>
  );
}
