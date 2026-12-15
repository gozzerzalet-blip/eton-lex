import { config } from '../../config.js';
import { ApiError } from '../../lib/http.js';
import { recordAiFailure, recordAiSuccess } from './health.js';

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: string; dataBase64: string };

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | Part[];
};

export type ProviderInfo = {
  configured: boolean;
  provider: string;
  model: string | null;
  keySource: string;
  embeddings: boolean;
  fallback: { provider: string; model: string | null; active: boolean } | null;
};

export function providerInfo(): ProviderInfo {
  return {
    configured: config.ai.configured,
    provider: config.ai.provider,
    model: config.ai.model || null,
    keySource: config.ai.keySource,
    embeddings: Boolean(config.ai.embeddingModel && config.ai.configured),
    fallback: config.ai.fallback.configured
      ? { provider: config.ai.fallback.provider, model: config.ai.fallback.model || null, active: true }
      : null,
  };
}

export type Target = {
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
};

export type UsageInfo = Record<string, unknown>;

/**
 * Opciones de streaming. `retryOnLimit` se usa solo en tareas de segundo plano
 * (precalentado de preguntas): si el plan gratuito pide esperar, se espera en
 * vez de degradar al generador local. En pantallas donde el estudiante espera,
 * se deja apagado para responder rápido con el respaldo.
 */
export type StreamOptions = { retryOnLimit?: boolean };

function primary(): Target {
  return {
    provider: config.ai.provider,
    model: config.ai.model,
    baseUrl: config.ai.baseUrl,
    apiKey: config.ai.apiKey,
  };
}

function fallback(): Target {
  return {
    provider: config.ai.fallback.provider,
    model: config.ai.fallback.model,
    baseUrl: config.ai.fallback.baseUrl,
    apiKey: config.ai.fallback.apiKey,
  };
}

function baseUrl(t: Target): string {
  if (t.baseUrl) return t.baseUrl.replace(/\/$/, '');
  switch (t.provider) {
    case 'openrouter':
      return 'https://openrouter.ai/api/v1';
    case 'ollama':
      return 'http://localhost:11434/v1';
    case 'pollinations':
      // Punto de acceso comunitario compatible con OpenAI y sin clave.
      return 'https://text.pollinations.ai';
    case 'openai':
    default:
      return 'https://api.openai.com/v1';
  }
}

/** Ruta de chat completions según el proveedor. */
function chatEndpoint(t: Target): string {
  const base = baseUrl(t);
  if (t.provider === 'pollinations') return base.endsWith('/openai') ? base : `${base}/openai`;
  return `${base}/chat/completions`;
}

/** Los modelos locales no tienen límite de tiempo; la nube se corta a los 2 min. */
function withTimeout(signal: AbortSignal | undefined, providerName: string): AbortSignal | undefined {
  if (providerName === 'ollama') return signal;
  const limit = AbortSignal.timeout(120_000);
  return signal ? AbortSignal.any([signal, limit]) : limit;
}

const textOf = (content: string | Part[]) =>
  typeof content === 'string' ? content : content.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n');

async function* sseLines(res: Response): AsyncGenerator<string> {
  if (!res.body) throw new ApiError(502, 'AI_STREAM', 'El proveedor no devolvió un flujo de respuesta.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';
    for (const evt of events) {
      for (const line of evt.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data && data !== '[DONE]') yield data;
        }
      }
    }
  }
}

async function readError(res: Response, provider: string): Promise<never> {
  let detail = '';
  try {
    const raw = await res.text();
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    detail = parsed.error?.message ?? raw.slice(0, 300);
  } catch {
    /* ignore */
  }
  if (res.status === 401 || res.status === 403) {
    recordAiFailure({ provider, status: res.status, code: 'AI_AUTH', message: detail || 'clave rechazada' });
    throw new ApiError(502, 'AI_AUTH', `El proveedor de IA rechazó la clave configurada (${provider}).`);
  }
  if (res.status === 429) {
    recordAiFailure({ provider, status: res.status, code: 'AI_RATE_LIMIT', message: detail || 'límite de uso' });
    throw new ApiError(429, 'AI_RATE_LIMIT', 'El proveedor de IA alcanzó su límite de uso. Intenta en unos minutos.');
  }
  recordAiFailure({ provider, status: res.status, code: 'AI_PROVIDER', message: detail || 'sin detalle' });
  throw new ApiError(502, 'AI_PROVIDER', `Error del proveedor de IA (${provider} ${res.status}): ${detail || 'sin detalle'}`);
}

function assertConfigured() {
  if (!config.ai.configured) {
    throw new ApiError(
      503,
      'AI_NOT_CONFIGURED',
      'ETON AI no está conectada. Configura AI_PROVIDER y AI_MODEL (con AI_API_KEY si el proveedor la exige) en el archivo .env del servidor para activar el asistente. La plataforma no simula respuestas de IA.',
    );
  }
  if (!config.ai.model) {
    throw new ApiError(503, 'AI_MODEL_MISSING', 'Falta AI_MODEL en la configuración del servidor.');
  }
}

/** Espera cancelable: si la petición se aborta, no se queda dormida. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Cuánto pide esperar el proveedor cuando alcanza su límite gratuito. Se lee
 * del encabezado `Retry-After` y, si no viene, del mensaje de Pollinations
 * («Retry after 39s»). Sin dato, 46 s: el turno gratuito es de 45 s por IP.
 */
async function retryDelayMs(res: Response): Promise<number | null> {
  const header = res.headers.get('retry-after');
  let seconds = header ? Number(header) : Number.NaN;
  if (!Number.isFinite(seconds)) {
    let body = '';
    try {
      body = await res.clone().text();
    } catch {
      /* respuesta sin cuerpo legible */
    }
    const match =
      body.match(/retry\s*after\s*:?\s*(\d+)\s*s?/i) ??
      body.match(/"retry_after"\s*:\s*(\d+)/i) ??
      body.match(/"retryAfter"\s*:\s*(\d+)/i);
    if (match) seconds = Number(match[1]);
    else if (/free[_\s-]?limit/i.test(body)) seconds = 46;
  }
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(60_000, Math.ceil(seconds * 1000) + 750);
}

/**
 * Envía la petición y, si el proveedor gratuito responde 402/429, espera el
 * turno indicado y reintenta una sola vez. Nunca se reintenta a ciegas ni se
 * duplica texto: esto ocurre antes de empezar a transmitir la respuesta.
 */
async function fetchWithRateRetry(
  make: () => Promise<Response>,
  providerName: string,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await make();
  if (res.ok || (res.status !== 402 && res.status !== 429)) return res;
  const delay = await retryDelayMs(res);
  if (delay === null || signal?.aborted) return res;
  try {
    console.warn(`[ai] ${providerName} pidió esperar ${Math.ceil(delay / 1000)} s; se reintenta.`);
    await sleep(delay, signal);
  } catch {
    return res;
  }
  return make();
}

export async function* streamChat(
  messages: ChatMessage[],
  signal?: AbortSignal,
  onUsage?: (usage: UsageInfo) => void,
  maxTokens?: number,
  options?: StreamOptions,
): AsyncGenerator<string> {
  assertConfigured();
  const main = primary();
  let emitted = false;
  try {
    for await (const delta of streamChatWith(main, messages, signal, onUsage, maxTokens, options)) {
      emitted = true;
      yield delta;
    }
    recordAiSuccess(main.provider);
  } catch (err) {
    // Los errores HTTP ya quedaron registrados con su estado real. Aquí solo se
    // anotan los fallos de red, que antes eran invisibles para el operador.
    if (!(err instanceof ApiError) && !signal?.aborted) {
      recordAiFailure({
        provider: main.provider,
        status: null,
        code: 'AI_NETWORK',
        message: (err as Error).message,
      });
    }
    // Solo se cambia de proveedor si todavía no se mostró texto: así nunca se
    // mezclan dos respuestas ni se duplica lo ya enviado al usuario.
    if (emitted || signal?.aborted || !config.ai.fallback.configured) throw err;
    console.warn(
      `[ai] proveedor ${main.provider} falló (${(err as Error).message}); se usa el respaldo ${config.ai.fallback.provider}.`,
    );
    for await (const delta of streamChatWith(fallback(), messages, signal, onUsage, maxTokens, options)) yield delta;
    recordAiSuccess(config.ai.fallback.provider);
  }
}

/** Transmite usando un destino concreto (lo usa el router por capacidad). */
export async function* streamChatWith(
  t: Target,
  messages: ChatMessage[],
  signal?: AbortSignal,
  onUsage?: (usage: UsageInfo) => void,
  maxTokens?: number,
  options?: StreamOptions,
): AsyncGenerator<string> {
  if (t.provider === 'anthropic') {
    yield* streamAnthropic(t, messages, signal, onUsage, maxTokens);
    return;
  }
  if (t.provider === 'google') {
    yield* streamGoogle(t, messages, signal, onUsage, maxTokens);
    return;
  }
  yield* streamOpenAI(t, messages, signal, onUsage, maxTokens, options);
}

/** Paso de razonamiento: acumula la salida sin emitirla al usuario todavía. */
export async function completeChat(
  t: Target,
  messages: ChatMessage[],
  signal?: AbortSignal,
): Promise<{ text: string; usage: UsageInfo | null }> {
  let text = '';
  let usage: UsageInfo | null = null;
  for await (const delta of streamChatWith(t, messages, signal, (u) => { usage = u; })) {
    text += delta;
  }
  return { text, usage };
}

async function* streamOpenAI(t: Target, messages: ChatMessage[], signal?: AbortSignal, onUsage?: (usage: UsageInfo) => void, maxTokens?: number, options?: StreamOptions): AsyncGenerator<string> {
  const body = {
    model: t.model,
    stream: true,
    temperature: config.ai.temperature,
    max_tokens: maxTokens ?? config.ai.maxTokens,
    messages: messages.map((m) => ({
      role: m.role,
      content:
        typeof m.content === 'string'
          ? m.content
          : m.content.map((p) =>
              p.type === 'text'
                ? { type: 'text', text: p.text }
                : { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.dataBase64}` } },
            ),
    })),
  };
  const send = () =>
    fetch(chatEndpoint(t), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(t.apiKey ? { authorization: `Bearer ${t.apiKey}` } : {}),
        ...(t.provider === 'openrouter' ? { 'HTTP-Referer': config.webOrigin[0], 'X-Title': 'ETON LEX' } : {}),
      },
      body: JSON.stringify(body),
      signal: withTimeout(signal, t.provider),
    });
  const res = options?.retryOnLimit
    ? await fetchWithRateRetry(send, t.provider, signal)
    : await send();
  if (!res.ok) await readError(res, t.provider);

  for await (const data of sseLines(res)) {
    try {
      const json = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }>; usage?: UsageInfo };
      if (json.usage) onUsage?.(json.usage);
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) yield delta;
    } catch {
      /* fragmento incompleto: se ignora */
    }
  }
}

async function* streamAnthropic(t: Target, messages: ChatMessage[], signal?: AbortSignal, onUsage?: (usage: UsageInfo) => void, maxTokens?: number): AsyncGenerator<string> {
  const system = messages.filter((m) => m.role === 'system').map((m) => textOf(m.content)).join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system');
  const body = {
    model: t.model,
    max_tokens: maxTokens ?? config.ai.maxTokens,
    temperature: config.ai.temperature,
    system,
    stream: true,
    messages: rest.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content:
        typeof m.content === 'string'
          ? m.content
          : m.content.map((p) =>
              p.type === 'text'
                ? { type: 'text', text: p.text }
                : { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.dataBase64 } },
            ),
    })),
  };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': t.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: withTimeout(signal, t.provider),
  });
  if (!res.ok) await readError(res, 'anthropic');

  for await (const data of sseLines(res)) {
    try {
      const json = JSON.parse(data) as { type?: string; delta?: { type?: string; text?: string }; usage?: UsageInfo };
      if (json.usage) onUsage?.(json.usage);
      if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta.text) {
        yield json.delta.text;
      }
    } catch {
      /* ignore */
    }
  }
}

async function* streamGoogle(t: Target, messages: ChatMessage[], signal?: AbortSignal, onUsage?: (usage: UsageInfo) => void, maxTokens?: number): AsyncGenerator<string> {
  const system = messages.filter((m) => m.role === 'system').map((m) => textOf(m.content)).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts:
        typeof m.content === 'string'
          ? [{ text: m.content }]
          : m.content.map((p) =>
              p.type === 'text'
                ? { text: p.text }
                : { inline_data: { mime_type: p.mime, data: p.dataBase64 } },
            ),
    }));
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(t.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(t.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents,
      systemInstruction: { parts: [{ text: system }] },
      generationConfig: { temperature: config.ai.temperature, maxOutputTokens: maxTokens ?? config.ai.maxTokens },
    }),
    signal: withTimeout(signal, t.provider),
  });
  if (!res.ok) await readError(res, 'google');

  for await (const data of sseLines(res)) {
    try {
      const json = JSON.parse(data) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; usageMetadata?: UsageInfo };
      if (json.usageMetadata) onUsage?.(json.usageMetadata);
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      if (text) yield text;
    } catch {
      /* ignore */
    }
  }
}

export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  if (!config.ai.embeddingModel || !config.ai.configured || texts.length === 0) return null;
  const provider = config.ai.provider;

  if (provider === 'google') {
    const out: number[][] = [];
    for (const text of texts) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.ai.embeddingModel)}:embedContent?key=${encodeURIComponent(config.ai.apiKey)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: `models/${config.ai.embeddingModel}`, content: { parts: [{ text }] } }),
        },
      );
      if (!res.ok) await readError(res, 'google-embeddings');
      const json = (await res.json()) as { embedding?: { values?: number[] } };
      if (json.embedding?.values) out.push(json.embedding.values);
    }
    return out;
  }

  const res = await fetch(`${baseUrl({ provider, model: config.ai.model, baseUrl: config.ai.baseUrl, apiKey: config.ai.apiKey })}/embeddings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.ai.apiKey ? { authorization: `Bearer ${config.ai.apiKey}` } : {}),
    },
    body: JSON.stringify({ model: config.ai.embeddingModel, input: texts }),
  });
  if (!res.ok) await readError(res, `${provider}-embeddings`);
  const json = (await res.json()) as { data?: Array<{ embedding: number[] }> };
  return json.data?.map((d) => d.embedding) ?? null;
}
