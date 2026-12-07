/**
 * Voz real de Hermes.
 *
 * Dos motores, sin audio pregrabado:
 * 1. Voz neuronal del backend (ElevenLabs/OpenAI) cuando hay clave configurada.
 * 2. Web Speech API del navegador como respaldo gratuito y universal.
 *
 * El reconocimiento de voz usa SpeechRecognition del navegador. Si no existe,
 * la interfaz permite escribir la respuesta.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { readVoiceSettings, resolveVoice } from './hermesVoice';

export { pickSpanishMaleVoice } from './hermesVoice';

export type VoiceEngine = 'checking' | 'neural' | 'browser';

export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/**
 * Prepara el texto para leerlo en voz alta: quita marcas que el sintetizador
 * leería literalmente (corchetes de cita, asteriscos, enlaces) y expande las
 * abreviaturas más comunes para que suene a una explicación hablada.
 */
export function normalizeForSpeech(text: string): string {
  let out = text
    // Bloques de código, HTML y marcas de formato que el sintetizador leería
    // como letras sueltas o símbolos sin significado.
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, ' $1 ')
    .replace(/<[^>]{1,300}>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    // Correos electrónicos completos: leer «a punto b arroba c punto com» traba.
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    // Flechas y relaciones se convierten en palabras, no se borran.
    .replace(/\s*(?:→|⇒|➜|->)\s*/g, ' implica ')
    // Citas tipo [F1], [F2], [1] o [texto]: no deben pronunciarse.
    .replace(/\[[^\]]{0,160}\]/g, ' ')
    .replace(/\((?:f|fuente|ref)\.?\s*\d+\)/gi, ' ')
    // Encabezados, viñetas y numeración de lista al inicio de línea.
    .replace(/^[ \t]*#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]*[-*•·●○◦▪▫■□][ \t]+/gm, '')
    .replace(/^[ \t]*\d{1,3}[.)][ \t]+/gm, '')
    // Énfasis markdown y comillas tipográficas.
    .replace(/[*_~#>|^]/g, ' ')
    .replace(/[«»""„‟‘’]/g, ' ')
    // Símbolos que suenan mal o se leen como basura.
    .replace(/[•·●○◦▪▫■□]/g, ', ')
    .replace(/…/g, '. ')
    .replace(/[–—]/g, ', ')
    .replace(/→|⇒|➜/g, ' ')
    .replace(/&/g, ' y ')
    .replace(/%/g, ' por ciento ')
    .replace(/\+/g, ' más ')
    .replace(/=/g, ' igual a ')
    // Abreviaturas frecuentes (antes de quitar la barra).
    .replace(/\bEE\.\s?UU\./gi, 'Estados Unidos')
    .replace(/\bN\.?\s?[º°]\s*/g, 'número ')
    .replace(/\b[Nn]úm\.\s*/g, 'número ')
    .replace(/\b[Nn]um\.\s*/g, 'numeral ')
    .replace(/\barts\.\s*/gi, 'artículos ')
    .replace(/\bart\.\s*/gi, 'artículo ')
    .replace(/\bpágs\.\s*/gi, 'páginas ')
    .replace(/\bpág\.\s*/gi, 'página ')
    .replace(/\bS\/N\b/g, 'sin número')
    .replace(/\bS\/\.\s*/g, 'soles ')
    .replace(/\bDr\.\s*/g, 'doctor ')
    .replace(/\bDra\.\s*/g, 'doctora ')
    .replace(/\bSr\.\s*/g, 'señor ')
    .replace(/\bSra\.\s*/g, 'señora ')
    .replace(/\betc\./gi, 'etcétera')
    .replace(/\bvs\./gi, 'versus')
    .replace(/\bp\.\s?ej\./gi, 'por ejemplo')
    .replace(/\bCfr\./g, 'confróntese')
    .replace(/\bop\.\s?cit\./gi, 'obra citada')
    .replace(/\binc\.\s*/gi, 'inciso ')
    .replace(/\blit\.\s*/gi, 'literal ')
    .replace(/\baprox\./gi, 'aproximadamente')
    .replace(/\bcap\.\s*/gi, 'capítulo ')
    .replace(/\btít\.\s*/gi, 'título ')
    .replace(/\bsecc?\.\s*/gi, 'sección ')
    .replace(/\b[Aa]rtículo\s+(\d+)\s*[º°]/g, ' artículo $1')
    .replace(/§\s*/g, 'sección ')
    // Muletillas y risas que la IA a veces escribe y que la voz leería como
    // letras sueltas o sonidos raros.
    .replace(/\b(?:jaja(?:ja)*|jeje(?:je)*|jiji(?:ji)*|mmm+|eh+|em+)\b/gi, ' ')
    .replace(/\b[fF]\d{1,2}\b/g, ' ')
    // Cada salto de línea es una pausa de frase, no una letra pegada.
    .replace(/\s*\r?\n+\s*/g, '. ')
    // Cualquier grupo de signos seguidos («:.,», «, , , ...», «!!») se reduce
    // al último: la voz no debe leer «dos puntos punto».
    .replace(/[.,;:!?](?:[ \t]*[.,;:!?])+/g, (run) => run.replace(/[ \t]/g, '').slice(-1))
    // Restos de listas o risas al inicio: el texto no empieza con puntuación.
    .replace(/^[\s.,;:]+/, '')
    // Una apertura suelta al final («¿») tampoco se pronuncia.
    .replace(/[¿¡]\s*$/, '')
    // Última barrera: solo letras, números y puntuación básica. Elimina
    // emojis, flechas, barras y cualquier símbolo que haga tropezar la voz.
    .replace(/[^\p{L}\p{N}\s.,;:!?¿¡]/gu, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([¿¡])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

type SpeechChunk = { text: string; pause: number };

function splitForSpeech(text: string, max = 170): SpeechChunk[] {
  const clean = normalizeForSpeech(text);
  if (!clean) return [];

  const sentences = clean.match(/[^.!?;:]+[.!?;:]+|[^.!?;:]+$/g) ?? [clean];
  const chunks: SpeechChunk[] = [];
  let current = '';

  const pauseFor = (value: string) => {
    const last = value.trim().slice(-1);
    if (last === '.' || last === '!' || last === '?') return 200;
    if (last === ';' || last === ':') return 130;
    return 90;
  };

  const push = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    chunks.push({ text: trimmed, pause: pauseFor(trimmed) });
  };

  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length > max) {
      if (current) {
        push(current);
        current = '';
      }
      const words = sentence.split(' ');
      let part = '';
      for (const word of words) {
        if ((part + ' ' + word).trim().length > max) {
          push(part);
          part = word;
        } else {
          part = `${part} ${word}`.trim();
        }
      }
      if (part) current = part;
      continue;
    }
    if ((current + ' ' + sentence).trim().length > max) {
      if (current) push(current);
      current = sentence;
    } else {
      current = `${current} ${sentence}`.trim();
    }
  }
  if (current) push(current);
  return chunks;
}

/**
 * Fragmentos para la voz neuronal. Son amplios a propósito: el clon gratuito
 * cobra un costo fijo por petición, así que conviene pedir frases completas.
 * El servidor acepta hasta 1200 caracteres; 900 deja margen.
 */
export function speechParts(text: string): SpeechChunk[] {
  return splitForSpeech(text, 900);
}

export type SpeakOptions = {
  rate?: number;
  pitch?: number;
  voiceUri?: string | null;
  lang?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onBoundary?: (charIndex: number) => void;
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * WAV mudo de 0,15 s. Se reproduce dentro del mismo toque que inicia la voz
 * para desbloquear el elemento de audio; así el MP3 real puede sonar después
 * de esperar a la red sin que el navegador lo bloquee por falta de gesto.
 */
const SILENT_WAV_URL = (() => {
  const sampleRate = 8000;
  const samples = Math.floor(sampleRate * 0.15);
  const buffer = new ArrayBuffer(44 + samples);
  const view = new DataView(buffer);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  write(36, 'data');
  view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i += 1) view.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
})();

function primeAudio(audio: HTMLAudioElement) {
  try {
    audio.src = SILENT_WAV_URL;
    void audio.play().catch(() => {});
  } catch {
    /* sin audio disponible: se intentará igualmente al llegar el MP3 */
  }
}

const OFFICIAL_VOICE_PENDING =
  'Tu voz oficial todavía no está activada y no se usará otra voz. El servidor no tiene un motor de clonación disponible; revisa la conexión o habilita la voz del dispositivo en Personalizar → Voz.';

export function useHermesVoice() {
  const [supported] = useState(isSpeechSynthesisSupported);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);
  // `preparing` cubre el tiempo entre pulsar «Hablar» y el primer sonido. Sin
  // este estado, el botón parecía no responder y el estudiante lo pulsaba otra
  // vez, cancelando la síntesis que ya estaba en camino.
  const [preparing, setPreparing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<VoiceEngine>('checking');
  const generationRef = useRef(0);
  const lastTextRef = useRef('');
  const lastOptionsRef = useRef<SpeakOptions>({});
  const lastSpokenRef = useRef('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const pendingUrlRef = useRef<Promise<string> | null>(null);
  // Permite que «Detener» corte también la petición de voz en curso, en vez de
  // dejar al espacio gratuito generando audio que ya nadie va a escuchar.
  const fetchAbortRef = useRef<AbortController | null>(null);
  const preparingRef = useRef(false);
  const speakingRef = useRef(false);
  const recognitionRef = useRef<any>(null);
  const listenCancelRef = useRef<(() => void) | null>(null);
  const serverBlockedRef = useRef(false);
  const exactVoiceRef = useRef(false);
  // El mismo texto se reutiliza al repetir o al volver a una explicación: no
  // hace falta pedirlo otra vez al servidor ni esperar la red.
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const TTS_CACHE_LIMIT = 32;

  useEffect(() => {
    if (!supported) return;
    const load = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) setVoices(list);
    };
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    const timer = window.setTimeout(load, 600);
    return () => {
      window.clearTimeout(timer);
      window.speechSynthesis.removeEventListener('voiceschanged', load);
      generationRef.current += 1;
      window.speechSynthesis.cancel();
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          /* ya detenido */
        }
      }
    };
  }, [supported]);

  useEffect(() => {
    let alive = true;
    api<{ configured: boolean; exactVoice?: boolean }>('/hermes/tts/status')
      .then((status) => {
        if (!alive) return;
        exactVoiceRef.current = Boolean(status.exactVoice);
        setEngine(status.configured ? 'neural' : 'browser');
      })
      .catch(() => {
        if (alive) setEngine('browser');
      });
    return () => {
      alive = false;
    };
  }, []);

  const cleanupAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.onplay = null;
      audio.pause();
      audio.src = '';
    }
    if (objectUrlRef.current) {
      const url = objectUrlRef.current;
      objectUrlRef.current = null;
      // Los audios ya sintetizados se conservan para «Repetir». Solo se libera
      // lo que no está en la caché (por ejemplo, un fragmento a medias).
      if (![...ttsCacheRef.current.values()].includes(url)) URL.revokeObjectURL(url);
    }
  }, []);

  /**
   * Libera el audio que se estaba sintetizando por adelantado. Sin esto, al
   * detener o repetir una respuesta quedaría un blob huérfano en memoria.
   */
  const revokePending = useCallback(() => {
    const pending = pendingUrlRef.current;
    pendingUrlRef.current = null;
    if (!pending) return;
    void pending
      .then((url) => {
        if (![...ttsCacheRef.current.values()].includes(url)) URL.revokeObjectURL(url);
      })
      .catch(() => {});
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    revokePending();
    if (supported) window.speechSynthesis.cancel();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    listenCancelRef.current?.();
    listenCancelRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        /* ya detenido */
      }
    }
    cleanupAudio();
    audioRef.current = null;
    preparingRef.current = false;
    speakingRef.current = false;
    setPreparing(false);
    setSpeaking(false);
    setPaused(false);
  }, [cleanupAudio, revokePending, supported]);

  const speakBrowser = useCallback(
    (text: string, options: SpeakOptions, generation: number) => {
      if (!supported) {
        setSpeaking(false);
        setError('Este navegador no ofrece síntesis de voz. Puedes leer las respuestas en pantalla.');
        return;
      }
      const chunks = splitForSpeech(text);
      if (chunks.length === 0) {
        setSpeaking(false);
        return;
      }
      setSpeaking(true);
      speakingRef.current = true;
      preparingRef.current = false;
      setPreparing(false);
      setPaused(false);

      const available = window.speechSynthesis.getVoices();
      // Todos los modos comparten la misma resolución de voz: si el perfil no
      // fija una, se usa (y se recuerda) la mejor voz natural del dispositivo.
      const chosen =
        (options.voiceUri && available.find((v) => v.voiceURI === options.voiceUri)) ||
        resolveVoice(available);

      let index = 0;
      const speakNext = () => {
        if (generation !== generationRef.current) return;
        if (index >= chunks.length) {
          setSpeaking(false);
          speakingRef.current = false;
          setPaused(false);
          options.onEnd?.();
          return;
        }
        const chunk = chunks[index];
        const utterance = new SpeechSynthesisUtterance(chunk.text);
        if (chosen) utterance.voice = chosen;
        utterance.lang = chosen?.lang ?? options.lang ?? 'es-PE';
        utterance.rate = Math.min(1.4, Math.max(0.6, options.rate ?? 1));
        utterance.pitch = Math.min(1.4, Math.max(0.6, options.pitch ?? 1));
        utterance.volume = 1;
        if (index === 0) utterance.onstart = () => options.onStart?.();
        utterance.onboundary = (event) => options.onBoundary?.(event.charIndex);
        utterance.onend = () => {
          if (generation !== generationRef.current) return;
          index += 1;
          window.setTimeout(() => {
            if (generation === generationRef.current) speakNext();
          }, chunk.pause);
        };
        utterance.onerror = (event) => {
          if (generation !== generationRef.current) return;
          if ((event as SpeechSynthesisErrorEvent).error === 'canceled') return;
          setSpeaking(false);
          speakingRef.current = false;
          setError('No se pudo reproducir la voz en este equipo. Intenta con otro navegador o elige otra voz.');
        };
        window.speechSynthesis.speak(utterance);
      };
      speakNext();
    },
    [supported],
  );

  const speak = useCallback(
    (text: string, options: SpeakOptions = {}, force = false) => {
      const clean = text.trim();
      if (!clean) return;
      // Si el mismo texto ya se está preparando o sonando, no se cancela: esa
      // era la causa de tener que pulsar «Repetir» varias veces.
      if (!force && clean === lastSpokenRef.current && (preparingRef.current || speakingRef.current)) {
        return;
      }
      const stored = readVoiceSettings();
      const settings: SpeakOptions = {
        ...options,
        voiceUri: options.voiceUri ?? stored.voiceUri,
        rate: options.rate ?? stored.rate,
        pitch: options.pitch ?? stored.pitch,
        lang: options.lang ?? stored.lang,
      };
      lastTextRef.current = text;
      lastSpokenRef.current = clean;
      lastOptionsRef.current = settings;
      generationRef.current += 1;
      const generation = generationRef.current;

      revokePending();
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      if (supported) window.speechSynthesis.cancel();
      cleanupAudio();
      setError(null);

      // El elemento de audio se crea y se activa en el mismo toque del botón.
      // Después de esperar a la red, el navegador ya permite reproducir el MP3.
      const sessionAudio = new Audio();
      sessionAudio.preload = 'auto';
      audioRef.current = sessionAudio;
      primeAudio(sessionAudio);

      const allowDevice = stored.allowDeviceVoice;
      const useBrowser = allowDevice && (serverBlockedRef.current || engine === 'browser');
      if (useBrowser) {
        audioRef.current = null;
        setEngine((current) => (current === 'checking' ? 'browser' : current));
        speakBrowser(text, settings, generation);
        return;
      }
      // Sin voz oficial y sin permiso explícito, Hermes prefiere el silencio a
      // poner otra voz. El usuario puede habilitar la voz del dispositivo en
      // Personalizar → Voz.
      if (!allowDevice && engine === 'browser') {
        audioRef.current = null;
        preparingRef.current = false;
        speakingRef.current = false;
        setPreparing(false);
        setSpeaking(false);
        setPaused(false);
        settings.onEnd?.();
        setError(OFFICIAL_VOICE_PENDING);
        return;
      }

      preparingRef.current = true;
      speakingRef.current = false;
      setPreparing(true);
      setSpeaking(false);
      setPaused(false);
      let started = false;
      let providerConfigured = engine === 'neural';
      let autoplayBlocked = false;

      void (async () => {
        try {
          // Si el estado aún no llegó, se consulta antes de decidir. Así una
          // voz oficial clonada nunca se sustituye por la del dispositivo solo
          // porque la primera comprobación todavía estaba en curso.
          if (engine === 'checking') {
            try {
              const status = await api<{ configured: boolean; exactVoice?: boolean }>('/hermes/tts/status');
              exactVoiceRef.current = Boolean(status.exactVoice);
              providerConfigured = Boolean(status.configured);
              if (!status.configured) {
                setEngine('browser');
                audioRef.current = null;
                preparingRef.current = false;
                setPreparing(false);
                if (allowDevice) {
                  speakBrowser(text, settings, generation);
                } else {
                  speakingRef.current = false;
                  setSpeaking(false);
                  setPaused(false);
                  settings.onEnd?.();
                  setError(OFFICIAL_VOICE_PENDING);
                }
                return;
              }
              setEngine('neural');
            } catch {
              /* sin estado: se intenta el servidor y, si falla, se informa */
            }
          }
          if (generation !== generationRef.current) return;

          // Fragmentos amplios: el clon gratuito cobra un costo fijo por
          // petición, así que conviene pedir frases completas. Se preparan
          // TODOS antes de empezar a sonar: la voz nunca se detiene a mitad de
          // una explicación esperando el siguiente fragmento.
          const parts = speechParts(text);
          if (parts.length === 0) {
            preparingRef.current = false;
            speakingRef.current = false;
            setPreparing(false);
            setSpeaking(false);
            settings.onEnd?.();
            return;
          }

          // Cada fragmento se pide con un reintento y un límite de tiempo. Si
          // el servicio gratuito se queda colgado, se corta esa petición en
          // vez de dejar la clase esperando para siempre.
          const fetchPart = (part: SpeechChunk): Promise<string> => {
            const cached = ttsCacheRef.current.get(part.text);
            if (cached) return Promise.resolve(cached);
            const promise = (async () => {
              let lastError: unknown = null;
              for (let attempt = 0; attempt < 2; attempt += 1) {
                const controller = new AbortController();
                fetchAbortRef.current = controller;
                const timeout = window.setTimeout(
                  () => controller.abort(),
                  Math.min(180_000, Math.max(45_000, part.text.length * 300)),
                );
                try {
                  const response = await api<Response>(
                    '/hermes/tts',
                    {
                      method: 'POST',
                      body: JSON.stringify({ text: part.text }),
                      signal: controller.signal,
                    },
                    { raw: true },
                  );
                  if (!response.ok) throw new Error(`tts-${response.status}`);
                  const blob = await response.blob();
                  if (blob.size === 0) throw new Error('tts-empty');
                  const url = URL.createObjectURL(blob);
                  ttsCacheRef.current.set(part.text, url);
                  if (ttsCacheRef.current.size > TTS_CACHE_LIMIT) {
                    const oldestKey = ttsCacheRef.current.keys().next().value;
                    if (oldestKey && oldestKey !== part.text) {
                      const oldestUrl = ttsCacheRef.current.get(oldestKey);
                      ttsCacheRef.current.delete(oldestKey);
                      if (oldestUrl && oldestUrl !== objectUrlRef.current) URL.revokeObjectURL(oldestUrl);
                    }
                  }
                  return url;
                } catch (err) {
                  lastError = err;
                  // Si «Detener» abortó la petición, no se reintenta: sería
                  // gastar el servicio gratuito en audio que ya no se usará.
                  if (controller.signal.aborted || generation !== generationRef.current) break;
                  if (attempt === 0) await sleep(500);
                } finally {
                  window.clearTimeout(timeout);
                  if (fetchAbortRef.current === controller) fetchAbortRef.current = null;
                }
              }
              throw lastError instanceof Error ? lastError : new Error('tts');
            })();
            // El error se maneja al reproducir; esta marca evita que el
            // navegador lo reporte como rechazo no controlado.
            void promise.catch(() => {});
            return promise;
          };

          // El espacio gratuito sintetiza de una en una, así que se piden en
          // serie y después se reproducen seguidas, sin pausas artificiales.
          const urls: string[] = [];
          let failed = 0;
          for (const part of parts) {
            if (generation !== generationRef.current) return;
            try {
              const url = await fetchPart(part);
              if (generation !== generationRef.current) {
                if (![...ttsCacheRef.current.values()].includes(url)) URL.revokeObjectURL(url);
                return;
              }
              urls.push(url);
            } catch {
              failed += 1;
            }
          }

          if (generation !== generationRef.current) return;
          if (urls.length === 0 && failed > 0) throw new Error('tts-no-audio');

          let played = 0;
          for (let index = 0; index < urls.length; index += 1) {
            if (generation !== generationRef.current) return;
            const url = urls[index];
            objectUrlRef.current = url;
            const audio = audioRef.current ?? new Audio();
            audioRef.current = audio;
            // Detiene el WAV mudo de activación antes de cargar el audio real:
            // si su evento «ended» llegara después, cortaría la explicación.
            audio.pause();
            audio.currentTime = 0;
            audio.src = url;
            audio.playbackRate = Math.min(1.4, Math.max(0.6, settings.rate ?? 1));
            try {
              await new Promise<void>((resolve, reject) => {
                audio.onended = () => resolve();
                audio.onerror = () => reject(new Error('tts-audio'));
                audio.onplay = () => {
                  if (started) return;
                  started = true;
                  preparingRef.current = false;
                  speakingRef.current = true;
                  setPreparing(false);
                  setSpeaking(true);
                  options.onStart?.();
                };
                audio.play().catch((err) => {
                  if ((err as DOMException)?.name === 'NotAllowedError') autoplayBlocked = true;
                  reject(err);
                });
              });
            } catch {
              failed += 1;
              cleanupAudio();
              if (autoplayBlocked) break;
              continue;
            }
            played += 1;
            cleanupAudio();
            if (generation !== generationRef.current) return;
            // Solo una respiración breve entre fragmentos, nunca una espera.
            if (index < urls.length - 1) await sleep(60);
          }

          if (generation !== generationRef.current) return;
          if (played === 0 && failed > 0) throw new Error('tts-no-audio');
          audioRef.current = null;
          preparingRef.current = false;
          speakingRef.current = false;
          setPreparing(false);
          setSpeaking(false);
          setPaused(false);
          settings.onEnd?.();
        } catch {
          if (generation !== generationRef.current) return;
          revokePending();
          cleanupAudio();
          audioRef.current = null;
          preparingRef.current = false;
          speakingRef.current = false;
          setPreparing(false);
          setSpeaking(false);
          setPaused(false);
          if (autoplayBlocked) {
            settings.onEnd?.();
            setError('El navegador bloqueó el audio. Toca «Repetir» para escucharlo.');
            return;
          }
          // Si hay una voz oficial configurada, o el usuario pidió no usar
          // otras voces, no se sustituye por la del dispositivo: se informa.
          if (providerConfigured || exactVoiceRef.current || !allowDevice) {
            settings.onEnd?.();
            setError(
              providerConfigured || exactVoiceRef.current
                ? 'La voz oficial de Hermes no está disponible en este momento. No se cambia a otra voz. Revisa la conexión con el servicio de clonación y vuelve a intentarlo.'
                : OFFICIAL_VOICE_PENDING,
            );
            return;
          }
          // El usuario permitió explícitamente la voz del dispositivo y no hay
          // proveedor de clonación: se usa para no dejar la respuesta muda.
          serverBlockedRef.current = true;
          setEngine('browser');
          if (started) {
            settings.onEnd?.();
            setError('La voz neuronal se interrumpió. Puedes repetir la respuesta con la voz del navegador.');
            return;
          }
          speakBrowser(text, settings, generation);
        }
      })();
    },
    [cleanupAudio, engine, revokePending, speakBrowser, supported],
  );

  const pause = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      setPaused(true);
      return;
    }
    if (!supported || !speaking) return;
    window.speechSynthesis.pause();
    setPaused(true);
  }, [speaking, supported]);

  const resume = useCallback(() => {
    if (audioRef.current) {
      void audioRef.current.play();
      setPaused(false);
      return;
    }
    if (!supported) return;
    window.speechSynthesis.resume();
    setPaused(false);
  }, [supported]);

  const repeat = useCallback(() => {
    if (lastTextRef.current) speak(lastTextRef.current, lastOptionsRef.current, true);
  }, [speak]);

  /**
   * Prepara el audio de frases que Hermes dirá pronto. No reproduce nada: solo
   * calienta la caché del servidor para que el turno suene sin espera.
   */
  const prefetch = useCallback(
    (texts: string[]) => {
      if (engine === 'browser') return;
      const parts = texts
        .flatMap((text) => speechParts(text).map((part) => part.text))
        .filter((text) => !ttsCacheRef.current.has(text));
      const unique = [...new Set(parts)].slice(0, 4);
      if (unique.length === 0) return;
      void api('/hermes/tts/prefetch', {
        method: 'POST',
        body: JSON.stringify({ texts: unique }),
      }).catch(() => {
        /* el prefetch es una mejora, nunca un requisito */
      });
    },
    [engine],
  );

  /** Verdadero mientras Hermes prepara o reproduce voz (para no cortarla). */
  const isActive = useCallback(() => preparingRef.current || speakingRef.current, []);

  const listen = useCallback(
    (options: { lang?: string; timeoutMs?: number; onInterim?: (text: string) => void } = {}) =>
      new Promise<{ transcript: string; confidence: number | null }>((resolve, reject) => {
        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SR) {
          reject(new Error('El reconocimiento de voz no está disponible en este navegador. Puedes escribir tu respuesta.'));
          return;
        }
        const recognition = new SR();
        recognition.lang = options.lang ?? 'es-PE';
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 1;
        recognitionRef.current = recognition;

        let transcript = '';
        let interim = '';
        let confidence: number | null = null;
        let settled = false;
        let timer = 0;

        const cleanup = () => {
          window.clearTimeout(timer);
          if (recognitionRef.current === recognition) recognitionRef.current = null;
          if (listenCancelRef.current === finishCanceled) listenCancelRef.current = null;
        };

        // Cancelar no debe rechazar: la clase en vivo necesita distinguir
        // «el estudiante pulsó Detener» de un error real del micrófono.
        const finishCanceled = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ transcript: '', confidence: null });
        };
        listenCancelRef.current = finishCanceled;

        timer = window.setTimeout(() => {
          try {
            recognition.stop();
          } catch {
            /* ya detenido */
          }
        }, options.timeoutMs ?? 25_000);

        recognition.onresult = (event: any) => {
          interim = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const text = String(result[0]?.transcript ?? '');
            if (result.isFinal) {
              transcript += `${text} `;
              if (typeof result[0]?.confidence === 'number') confidence = result[0].confidence;
            } else {
              interim += text;
            }
          }
          options.onInterim?.(`${transcript}${interim}`.replace(/\s+/g, ' ').trim());
        };
        recognition.onerror = (event: any) => {
          if (settled) return;
          if (recognitionRef.current !== recognition) {
            finishCanceled();
            return;
          }
          settled = true;
          cleanup();
          const code = String(event?.error ?? '');
          const message =
            code === 'not-allowed' || code === 'service-not-allowed'
              ? 'No diste permiso al micrófono. Actívalo en el navegador o escribe tu respuesta.'
              : code === 'no-speech'
                ? 'No escuché ninguna voz. Acércate al micrófono y vuelve a intentarlo.'
                : code === 'audio-capture'
                  ? 'No se encontró un micrófono disponible.'
                  : code === 'network'
                    ? 'El reconocimiento de voz necesita conexión y no está disponible ahora.'
                    : 'No se pudo escuchar la respuesta. Inténtalo otra vez o escribe.';
          reject(new Error(message));
        };
        recognition.onend = () => {
          if (settled) return;
          if (recognitionRef.current !== recognition) {
            finishCanceled();
            return;
          }
          settled = true;
          cleanup();
          const finalText = `${transcript}${interim}`.replace(/\s+/g, ' ').trim();
          if (!finalText) {
            reject(new Error('No se escuchó ninguna respuesta. Inténtalo otra vez o escribe.'));
            return;
          }
          resolve({ transcript: finalText, confidence });
        };
        try {
          recognition.start();
        } catch {
          settled = true;
          cleanup();
          reject(new Error('No se pudo iniciar el micrófono. Puedes escribir tu respuesta.'));
        }
      }),
    [],
  );

  const cancelListen = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    listenCancelRef.current?.();
    listenCancelRef.current = null;
    if (!recognition) return;
    try {
      recognition.abort();
    } catch {
      /* ya detenido */
    }
  }, []);

  return {
    supported,
    voices,
    speaking,
    preparing,
    paused,
    error,
    engine,
    speak,
    stop,
    pause,
    resume,
    repeat,
    prefetch,
    isActive,
    listen,
    cancelListen,
  };
}
