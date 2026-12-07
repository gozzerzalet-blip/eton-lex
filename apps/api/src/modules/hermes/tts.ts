/**
 * Voz de Hermes.
 *
 * Tres motores reales, sin audio pregrabado ni voz simulada:
 * 1. XTTS v2 en un espacio público de Hugging Face: clona la muestra oficial
 *    al instante, sin clave ni pago. Es el motor por defecto.
 * 2. ElevenLabs: clonación instantánea de mayor calidad (requiere clave).
 * 3. OpenAI: voz natural, pero NO es un clon de la muestra.
 *
 * La muestra oficial vive en `src/data/hermes-voice-sample.mp3`; su versión WAV
 * (`hermes-voice-sample.wav`) es la que recibe XTTS, porque ese servicio
 * descarga la referencia como WAV. El WAV se recorta (sin el silencio inicial)
 * y se normaliza para que el clon se parezca más a la grabación original. La
 * identidad vocal siempre se deriva del MP3 oficial: si cambia, se invalida el
 * clon y la caché de audio.
 *
 * Si ningún motor está disponible, `synthesize` devuelve `null` y el frontend
 * decide entre la voz del dispositivo (solo con permiso expreso) o el silencio.
 * Nunca se devuelve otra voz como si fuera la del estudiante.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from '../../config.js';
import { db } from '../../db/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_PATH = path.resolve(__dirname, '../../data/hermes-voice-sample.mp3');
const SAMPLE_WAV_PATH = path.resolve(__dirname, '../../data/hermes-voice-sample.wav');
const VOICE_META_KEY = 'hermes_tts_voice_id';
const SAMPLE_META_KEY = 'hermes_tts_sample_sha';
const MAX_CHARS = 1200;
// Sube cuando cambian los parámetros de síntesis (temperatura, silencios…).
// Forma parte de la clave de caché para no reproducir audio viejo con la
// receta anterior, que sonaba entrecortada.
const VOICE_RECIPE = 'xtts-natural-v2';
// El espacio recorta los silencios de forma agresiva (pausas de 300 ms → 100 ms)
// y eso corta respiraciones y hace que la voz suene entrecortada. Con la voz
// clonada conviene conservar la prosodia natural.
const REMOVE_SILENCE = false;

export type TtsAudio = { audio: Buffer; mime: string };

const cache = new Map<string, TtsAudio>();
const CACHE_LIMIT = 60;

// Caché en disco: un fragmento ya sintetizado sobrevive a reinicios del
// servidor y se comparte entre estudiantes. Es lo que permite que las frases
// de apertura y las explicaciones ya preparadas suenen al instante.
const DISK_CACHE_DIR = path.join(config.paths.data, 'tts-cache');
const DISK_CACHE_LIMIT = 400;
let diskWrites = 0;

function diskCachePath(key: string): string {
  return path.join(DISK_CACHE_DIR, `${key}.mp3`);
}

function readDiskCache(key: string): TtsAudio | null {
  try {
    const file = diskCachePath(key);
    if (!fs.existsSync(file)) return null;
    const audio = fs.readFileSync(file);
    if (audio.length === 0) return null;
    return { audio, mime: 'audio/mpeg' };
  } catch {
    return null;
  }
}

function pruneDiskCache() {
  try {
    const files = fs.readdirSync(DISK_CACHE_DIR).filter((name) => name.endsWith('.mp3'));
    if (files.length <= DISK_CACHE_LIMIT) return;
    const oldest = files
      .map((name) => {
        const full = path.join(DISK_CACHE_DIR, name);
        return { full, at: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => a.at - b.at)
      .slice(0, files.length - DISK_CACHE_LIMIT);
    for (const item of oldest) {
      try {
        fs.unlinkSync(item.full);
      } catch {
        /* archivo en uso: se reintenta en la próxima limpieza */
      }
    }
  } catch {
    /* sin carpeta todavía */
  }
}

function writeDiskCache(key: string, value: TtsAudio) {
  try {
    fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
    fs.writeFileSync(diskCachePath(key), value.audio);
    diskWrites += 1;
    if (diskWrites % 25 === 0) pruneDiskCache();
  } catch {
    /* sin permiso de escritura: la caché en memoria sigue funcionando */
  }
}

// Una misma frase pedida dos veces (prefetch + reproducción) comparte la misma
// síntesis en curso en vez de encolar dos trabajos en el espacio gratuito.
const inflight = new Map<string, Promise<TtsAudio | null>>();

export type SynthesizeOptions = { priority?: 'high' | 'low' };

/**
 * Prepara en segundo plano el audio de frases que Hermes dirá pronto. Se usa
 * al abrir la tutoría y al conocer la siguiente etapa: cuando llega el turno,
 * el audio ya está en caché y suena sin espera.
 */
export function prefetch(texts: string[], options: SynthesizeOptions = {}) {
  const queue = [...new Set(texts.map((text) => text.trim()).filter(Boolean))].slice(0, 8);
  if (queue.length === 0) return;
  void (async () => {
    for (const text of queue) {
      try {
        await synthesize(text, { priority: options.priority ?? 'low' });
      } catch {
        /* el prefetch nunca debe romper la clase */
      }
    }
  })();
}

/**
 * Frases que Hermes dice siempre al empezar. Se sintetizan al arrancar el
 * servidor, cuando nadie espera: al pulsar «Comenzar» o «Continuar» ya están
 * en la caché de disco y arrancan al instante.
 */
export function warmVoice() {
  if (!config.voice.configured) return;
  prefetch(['Empecemos la clase.', 'Continuamos donde lo dejamos.', 'Te escucho.'], {
    priority: 'low',
  });
}

/** Huella de la muestra oficial: si cambia, el clon anterior deja de ser válido. */
function sampleSha(): string | null {
  try {
    if (!fs.existsSync(SAMPLE_PATH)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(SAMPLE_PATH)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Huella del WAV que recibe XTTS. Se calcula aparte del MP3 porque el WAV se
 * limpia (sin silencio inicial, volumen normalizado): si cambia el archivo de
 * referencia, la copia subida al espacio debe renovarse.
 */
function wavSha(): string | null {
  try {
    if (!fs.existsSync(SAMPLE_WAV_PATH)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(SAMPLE_WAV_PATH)).digest('hex');
  } catch {
    return null;
  }
}

function metaValue(key: string): string | null {
  try {
    const row = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get(key) as
      | { value?: string }
      | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

function setMeta(key: string, value: string) {
  db.prepare(
    'INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

/**
 * La identidad vocal pertenece a la muestra, no al modelo de IA. Si la muestra
 * oficial cambia (nueva grabación), se descarta el identificador clonado para
 * que el proveedor vuelva a crear la voz desde el audio correcto. Así ninguna
 * actualización puede dejar activo un clon de una muestra anterior.
 */
function syncReference(): string | null {
  const current = sampleSha();
  if (!current) return null;
  const saved = metaValue(SAMPLE_META_KEY);
  if (saved !== current) {
    try {
      db.prepare('DELETE FROM schema_meta WHERE key = ?').run(VOICE_META_KEY);
    } catch {
      /* sin tabla todavía: se reintenta en la próxima petición */
    }
    setMeta(SAMPLE_META_KEY, current);
  }
  return current;
}

export function ttsStatus() {
  const reference = syncReference();
  const provider = config.voice.provider;
  const configured = config.voice.configured;
  const voiceId = config.voice.voiceId || storedVoiceId();
  const wavAvailable = fs.existsSync(SAMPLE_WAV_PATH);
  // XTTS no guarda un identificador: clona al instante desde la muestra WAV.
  const cloned =
    provider === 'xtts' ? configured && wavAvailable : Boolean(configured && voiceId);
  // Solo ElevenLabs reproduce la voz oficial con fidelidad de clon. XTTS usa
  // tu timbre, pero es una aproximación: no se anuncia como "voz exacta".
  const exactVoice = Boolean(configured && provider === 'elevenlabs' && voiceId);
  return {
    configured,
    provider,
    engine: configured ? 'neural' : 'browser',
    technique:
      provider === 'xtts'
        ? 'zero-shot-clone'
        : provider === 'elevenlabs'
          ? 'instant-clone'
          : provider === 'openai'
            ? 'generic-voice'
            : 'none',
    providerLabel:
      provider === 'xtts'
        ? 'XTTS v2 (clon gratuito)'
        : provider === 'elevenlabs'
          ? 'ElevenLabs'
          : provider === 'openai'
            ? 'OpenAI'
            : 'Sin proveedor',
    model: provider === 'xtts' ? 'xtts-v2' : config.voice.model,
    maxChars: MAX_CHARS,
    cloned,
    exactVoice,
    approximate: Boolean(configured && provider === 'xtts'),
    referenceHash: reference,
    referenceBytes: fs.existsSync(SAMPLE_PATH) ? fs.statSync(SAMPLE_PATH).size : 0,
    sampleAvailable: fs.existsSync(SAMPLE_PATH),
    sampleUrl: '/api/hermes/tts/sample',
    reason: !configured
      ? 'No hay proveedor de voz configurado. La muestra oficial no se está usando. Por defecto Hermes no reproduce otra voz; el estudiante puede habilitar la voz del dispositivo en Personalizar → Voz.'
      : exactVoice
        ? 'La muestra de voz oficial está clonada en ElevenLabs y se usa en todos los modos.'
        : provider === 'xtts'
          ? wavAvailable
            ? 'Hermes habla con un clon de tu muestra oficial generado con XTTS. Conserva tu timbre, pero no es una copia idéntica. Con GPU responde en segundos; si la cuota gratuita se agota, usa un respaldo de CPU más lento. Para la reproducción exacta y rápida hace falta ElevenLabs.'
            : 'XTTS está configurado, pero falta la versión WAV de la muestra oficial; no se generará otra voz.'
          : provider === 'elevenlabs'
            ? 'El proveedor de clonación está configurado. La voz se creará desde la muestra oficial en la primera reproducción.'
            : 'Hay una voz neuronal activa, pero no es un clon de la muestra oficial.',
  };
}

/** Devuelve la muestra original para que el estudiante pueda compararla. */
export function voiceSample(): TtsAudio | null {
  try {
    if (!fs.existsSync(SAMPLE_PATH)) return null;
    return { audio: fs.readFileSync(SAMPLE_PATH), mime: 'audio/mpeg' };
  } catch {
    return null;
  }
}

function storedVoiceId(): string | null {
  return metaValue(VOICE_META_KEY);
}

function saveVoiceId(id: string) {
  setMeta(VOICE_META_KEY, id);
}

function cleanup(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, MAX_CHARS);
}

function remember(key: string, value: TtsAudio) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, value);
  writeDiskCache(key, value);
}

async function elevenLabsVoiceId(): Promise<string> {
  if (config.voice.voiceId) return config.voice.voiceId;
  const saved = storedVoiceId();
  if (saved) return saved;

  if (!fs.existsSync(SAMPLE_PATH)) {
    throw new Error('No se encontró la muestra de voz de Hermes para clonarla.');
  }

  const form = new FormData();
  form.append('name', 'Hermes');
  form.append('description', 'Voz de Hermes creada con la muestra de voz del usuario.');
  form.append(
    'files',
    new Blob([fs.readFileSync(SAMPLE_PATH)], { type: 'audio/mpeg' }),
    'hermes-voice-sample.mp3',
  );

  const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
    method: 'POST',
    headers: { 'xi-api-key': config.voice.elevenLabsKey },
    body: form,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`ElevenLabs no pudo crear la voz (${response.status}). ${detail.slice(0, 200)}`);
  }

  const data = (await response.json()) as { voice_id?: string };
  if (!data.voice_id) throw new Error('ElevenLabs no devolvió el identificador de la voz.');
  saveVoiceId(data.voice_id);
  return data.voice_id;
}

async function elevenLabs(text: string): Promise<TtsAudio> {
  const voiceId = await elevenLabsVoiceId();
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': config.voice.elevenLabsKey,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: config.voice.model,
        voice_settings: {
          // Estilo alto y estabilidad baja: la voz suena más animada y alegre,
          // manteniendo el timbre exacto de la muestra clonada.
          stability: 0.35,
          similarity_boost: 0.85,
          style: 0.5,
          use_speaker_boost: true,
        },
      }),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`ElevenLabs no pudo sintetizar la voz (${response.status}). ${detail.slice(0, 200)}`);
  }
  return { audio: Buffer.from(await response.arrayBuffer()), mime: 'audio/mpeg' };
}

/**
 * Clon gratuito con XTTS v2.
 *
 * El espacio de Hugging Face recibe la muestra WAV una vez y la reutiliza para
 * cada frase. La llamada usa el mismo evento que el botón «Generate Audio» de
 * su interfaz: es la única ruta que acepta un archivo subido (su endpoint
 * público de URL está roto y descarga la referencia con extensión .wav, lo que
 * rompe los MP3). Si el espacio se reinicia, la referencia caduca y se sube de
 * nuevo automáticamente.
 */
type XttsReference = {
  path: string;
  url: string;
  size: number;
  orig_name: string;
  mime_type: string;
  is_stream: false;
  meta: { _type: 'gradio.FileData' };
};

const XTTS_CONCURRENCY = 2;
type XttsSpaceState = {
  reference: { hash: string; file: XttsReference } | null;
  upload: Promise<XttsReference> | null;
  fnIndex: number | null;
};
const xttsStates = new Map<string, XttsSpaceState>();
const xttsBlockedUntil = new Map<string, number>();
let xttsActive = 0;
// La cola atiende primero lo que el estudiante está esperando y deja el
// prefetch para los huecos. Sin esto, preparar audio por adelantado podía
// retrasar justo la frase que ya debía sonar.
const xttsQueue: { priority: number; run: () => void }[] = [];

function xttsBase(space: string): string {
  return space.replace(/\/+$/, '');
}

function xttsState(space: string): XttsSpaceState {
  let state = xttsStates.get(space);
  if (!state) {
    state = { reference: null, upload: null, fnIndex: null };
    xttsStates.set(space, state);
  }
  return state;
}

/** Cabeceras de Hugging Face: el token (si existe) sube la cuota de ZeroGPU. */
function xttsHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (config.voice.hfToken) {
    headers.authorization = `Bearer ${config.voice.hfToken}`;
    headers['x-ip-token'] = config.voice.hfToken;
  }
  return headers;
}

/** Limita las síntesis simultáneas para no saturar la cola gratuita. */
async function xttsSlot<T>(work: () => Promise<T>, priority: 'high' | 'low' = 'high'): Promise<T> {
  if (xttsActive >= XTTS_CONCURRENCY) {
    await new Promise<void>((resolve) => {
      xttsQueue.push({ priority: priority === 'high' ? 0 : 1, run: resolve });
      xttsQueue.sort((a, b) => a.priority - b.priority);
    });
  }
  xttsActive += 1;
  try {
    return await work();
  } finally {
    xttsActive -= 1;
    xttsQueue.shift()?.run();
  }
}

/** Descubre el índice del evento «Generate Audio» (no expuesto por nombre). */
async function xttsFn(space: string): Promise<number> {
  const state = xttsState(space);
  if (state.fnIndex !== null) return state.fnIndex;
  try {
    const response = await fetch(`${xttsBase(space)}/config`, {
      headers: xttsHeaders(),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`config ${response.status}`);
    const data = (await response.json()) as {
      components?: { id: number; type: string; props?: { value?: unknown } }[];
      dependencies?: {
        id: number;
        api_name?: string | false | null;
        inputs?: number[];
        targets?: (number | [number, string])[];
      }[];
    };
    const buttons = new Map<number, string>();
    for (const component of data.components ?? []) {
      if (component.type === 'button') {
        buttons.set(component.id, String(component.props?.value ?? ''));
      }
    }
    const event = (data.dependencies ?? []).find((item) => {
      if (item.api_name) return false;
      if (!Array.isArray(item.inputs) || item.inputs.length !== 20) return false;
      return (item.targets ?? []).some((target) => {
        const id = Array.isArray(target) ? target[0] : target;
        return /generate/i.test(buttons.get(id) ?? '');
      });
    });
    state.fnIndex = typeof event?.id === 'number' ? event.id : 8;
  } catch {
    state.fnIndex = 8;
  }
  return state.fnIndex;
}

async function uploadXttsReference(space: string): Promise<XttsReference> {
  const hash = wavSha();
  if (!hash) throw new Error('No se encontró la muestra oficial de voz.');
  const state = xttsState(space);
  if (state.reference?.hash === hash) return state.reference.file;
  if (!fs.existsSync(SAMPLE_WAV_PATH)) {
    throw new Error('Falta la muestra WAV que necesita el clon gratuito.');
  }
  if (!state.upload) {
    state.upload = (async () => {
      const form = new FormData();
      form.append(
        'files',
        new Blob([fs.readFileSync(SAMPLE_WAV_PATH)], { type: 'audio/wav' }),
        'hermes-voice-sample.wav',
      );
      const response = await fetch(
        `${xttsBase(space)}/gradio_api/upload?upload_id=${encodeURIComponent(`hermes-${hash.slice(0, 16)}`)}`,
        {
          method: 'POST',
          headers: xttsHeaders(),
          body: form,
          signal: AbortSignal.timeout(45_000),
        },
      );
      if (!response.ok) {
        throw new Error(`El clon gratuito no aceptó la muestra (${response.status}).`);
      }
      const paths = (await response.json()) as unknown;
      const path = Array.isArray(paths) ? String(paths[0] ?? '') : '';
      if (!path) throw new Error('El clon gratuito no devolvió la ruta de la muestra.');
      const file: XttsReference = {
        path,
        url: `${xttsBase(space)}/gradio_api/file=${path}`,
        size: fs.statSync(SAMPLE_WAV_PATH).size,
        orig_name: 'hermes-voice-sample.wav',
        mime_type: 'audio/wav',
        is_stream: false,
        meta: { _type: 'gradio.FileData' },
      };
      state.reference = { hash, file };
      return file;
    })().finally(() => {
      state.upload = null;
    });
  }
  return state.upload;
}

async function xttsOnce(space: string, text: string, timeoutMs: number): Promise<TtsAudio> {
  const file = await uploadXttsReference(space);
  const fn = await xttsFn(space);
  const session = `hermes${crypto.randomBytes(8).toString('hex')}`;
  const data = [
    text,
    'Spanish',
    // Un poco más de expresividad y un ritmo algo más pausado: Hermes suena
    // cálido y tranquilo, no apurado.
    0.75,
    0.95,
    file,
    'guzel_ses_rapide.wav',
    true,
    true,
    5,
    1,
    30,
    50,
    0.85,
    // No recortar los silencios: el recorte agresivo (300 ms → 100 ms) corta
    // respiraciones y pausas naturales y hace que la voz suene entrecortada.
    REMOVE_SILENCE,
    -45,
    300,
    100,
    'Native XTTS splitting',
    250,
    false,
  ];

  const join = await fetch(`${xttsBase(space)}/gradio_api/queue/join`, {
    method: 'POST',
    headers: xttsHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ data, event_data: null, fn_index: fn, trigger_id: fn, session_hash: session }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!join.ok) {
    throw new Error(`El clon gratuito no aceptó la petición (${join.status}).`);
  }

  const stream = await fetch(
    `${xttsBase(space)}/gradio_api/queue/data?session_hash=${session}`,
    { headers: xttsHeaders(), signal: AbortSignal.timeout(timeoutMs) },
  );
  if (!stream.ok) {
    throw new Error(`El clon gratuito no respondió (${stream.status}).`);
  }
  const raw = await stream.text();
  let completed: any = null;
  let failure: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data: ')) continue;
    let message: any;
    try {
      message = JSON.parse(line.slice(6));
    } catch {
      continue;
    }
    if (message?.msg === 'process_completed') completed = message;
    if (message?.msg === 'unexpected_error') failure = String(message.message ?? '');
  }
  if (!completed) {
    throw new Error(failure || 'El clon gratuito no terminó a tiempo.');
  }
  if (!completed.success) {
    const detail = String(
      completed.output?.error ?? completed.output?.title ?? completed.title ?? 'error desconocido',
    );
    if (/not found|no encontrad|inv[aá]lid|archivo|file/i.test(detail)) {
      xttsState(space).reference = null;
    }
    throw new Error(`El clon gratuito no pudo sintetizar: ${detail}`);
  }
  const url = completed.output?.data?.[0]?.url;
  if (typeof url !== 'string' || !url) {
    throw new Error('El clon gratuito no devolvió audio.');
  }
  const audio = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!audio.ok) {
    throw new Error(`No se pudo descargar el audio clonado (${audio.status}).`);
  }
  const bytes = Buffer.from(await audio.arrayBuffer());
  if (bytes.length === 0) throw new Error('El clon gratuito devolvió audio vacío.');
  return { audio: bytes, mime: 'audio/mpeg' };
}

/** Un reintento por espacio: la referencia subida caduca al reiniciarse. */
async function xttsAttempt(space: string, text: string, timeoutMs: number): Promise<TtsAudio> {
  try {
    return await xttsOnce(space, text, timeoutMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/muestra|file|not found|inv[aá]lid|acept/i.test(message)) throw error;
    xttsState(space).reference = null;
    return xttsOnce(space, text, timeoutMs);
  }
}

async function xtts(text: string, options: SynthesizeOptions = {}): Promise<TtsAudio> {
  const primary = xttsBase(config.voice.xttsSpace);
  const fallback = xttsBase(config.voice.xttsFallbackSpace);
  const spaces = [...new Set([primary, fallback].filter(Boolean))];
  let lastError: unknown = null;

  for (const [index, space] of spaces.entries()) {
    if ((xttsBlockedUntil.get(space) ?? 0) > Date.now()) continue;
    try {
      // El espacio con GPU responde en segundos; el de CPU es el respaldo sin
      // cuota, más lento pero siempre disponible.
      const timeoutMs = index === 0 ? 120_000 : 240_000;
      return await xttsSlot(() => xttsAttempt(space, text, timeoutMs), options.priority ?? 'high');
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : '';
      if (/zero.?gpu|quota|runs limit|exceeded/i.test(message)) {
        // La cuota anónima de ZeroGPU se agota por IP: se evita durante una hora
        // y se usa el respaldo de CPU en lugar de dejar al estudiante sin voz.
        xttsBlockedUntil.set(space, Date.now() + 60 * 60 * 1000);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('El clon gratuito no está disponible en este momento.');
}

async function openai(text: string): Promise<TtsAudio> {
  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.voice.openaiKey}`,
      'content-type': 'application/json',
      accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      model: config.voice.openaiModel,
      voice: config.voice.openaiVoice,
      input: text,
      instructions:
        'Habla en español latinoamericano con tono cálido, juvenil, alegre y natural, como un tutor que conversa y disfruta enseñar. Usa pausas breves, entonación humana y una sonrisa en la voz, sin exagerar ni sonar infantil.',
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`OpenAI no pudo sintetizar la voz (${response.status}). ${detail.slice(0, 200)}`);
  }
  return { audio: Buffer.from(await response.arrayBuffer()), mime: 'audio/mpeg' };
}

/** Devuelve audio real o `null` cuando no hay proveedor configurado. */
export async function synthesize(
  text: string,
  options: SynthesizeOptions = {},
): Promise<TtsAudio | null> {
  if (!config.voice.configured) return null;
  // Asegura que el clon corresponda a la muestra oficial vigente.
  const reference = syncReference();
  const clean = cleanup(text);
  if (!clean) return null;

  // La clave incluye la identidad vocal (proveedor + clon + huella de la
  // muestra): si cambia la voz oficial, no se reutiliza audio de la anterior.
  const identity = config.voice.voiceId || storedVoiceId() || 'auto';
  const key = crypto
    .createHash('sha1')
    .update(`${config.voice.provider}:${VOICE_RECIPE}:${identity}:${reference ?? 'sin-muestra'}:${clean}`)
    .digest('hex');
  const cached = cache.get(key);
  if (cached) return cached;

  const onDisk = readDiskCache(key);
  if (onDisk) {
    // Se recupera del disco: disponible al instante tras un reinicio.
    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, onDisk);
    return onDisk;
  }

  const running = inflight.get(key);
  if (running) return running;

  const job = (async (): Promise<TtsAudio | null> => {
    const result =
      config.voice.provider === 'elevenlabs'
        ? await elevenLabs(clean)
        : config.voice.provider === 'xtts'
          ? await xtts(clean, options)
          : await openai(clean);

    if (result.audio.length === 0) throw new Error('El proveedor de voz devolvió audio vacío.');
    remember(key, result);
    return result;
  })();

  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}
