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

const MALE_HINTS = [
  'jorge', 'diego', 'carlos', 'pablo', 'juan', 'enrique', 'alonso', 'gonzalo',
  'manuel', 'andres', 'andrés', 'miguel', 'raul', 'raúl', 'pedro', 'javier',
  'male', 'hombre', 'masculino', 'ricardo', 'sergio', 'arturo', 'gerardo',
  'alvaro', 'álvaro', 'arnau', 'dario', 'darío', 'elias', 'elías', 'esteban',
  'julio', 'lorenzo', 'nil', 'pelayo', 'saul', 'saúl', 'teo', 'tomas', 'tomás',
  'bruno', 'emiliano', 'liberto', 'luciano', 'nestor', 'néstor', 'octavio',
  'valentin', 'valentín', 'liberato', 'aidan', 'carlo', 'cesar', 'césar',
];
const FEMALE_HINTS = [
  'monica', 'mónica', 'paulina', 'helena', 'laura', 'sabina', 'lucia', 'lucía',
  'carmen', 'esperanza', 'isabela', 'maria', 'maría', 'lupe', 'penelope',
  'penélope', 'sofia', 'sofía', 'ximena', 'camila', 'salome', 'salomé',
  'elvira', 'triana', 'vera', 'dalia', 'renata', 'valeria', 'female', 'mujer',
  'catalina', 'elena', 'irene', 'lidia', 'nuria', 'paloma', 'susana', 'teresa',
];

const NATURAL_HINTS = [
  'natural', 'neural', 'premium', 'enhanced', 'wavenet', 'studio', 'siri',
  'google', 'online', 'en línea', 'multilingual', 'multilingüe',
];
const ROBOTIC_HINTS = ['compact', 'espeak', 'eloquence', 'pico', 'festival', 'robot', 'básica', 'basica'];

export type VoiceEngine = 'checking' | 'neural' | 'browser';

export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/**
 * Elige la voz más natural disponible en español, con preferencia masculina.
 * Prioriza voces neuronales (Google, Microsoft Natural/Online) sobre las
 * voces compactas del sistema, que suenan metálicas.
 */
export function pickSpanishMaleVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const spanish = voices.filter((v) => v.lang?.toLowerCase().startsWith('es'));
  if (spanish.length === 0) return voices[0] ?? null;
  const score = (voice: SpeechSynthesisVoice) => {
    const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
    const lang = voice.lang.toLowerCase();
    let value = 0;
    if (lang === 'es-pe') value += 10;
    else if (lang === 'es-mx' || lang === 'es-419' || lang === 'es-us') value += 8;
    else if (lang === 'es-es') value += 6;
    else value += 2;
    if (NATURAL_HINTS.some((hint) => name.includes(hint))) value += 20;
    if (name.includes('microsoft') && name.includes('online')) value += 4;
    if (ROBOTIC_HINTS.some((hint) => name.includes(hint))) value -= 20;
    if (MALE_HINTS.some((hint) => name.includes(hint))) value += 12;
    if (FEMALE_HINTS.some((hint) => name.includes(hint))) value -= 25;
    if (voice.localService) value += 1;
    return value;
  };
  return [...spanish].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * Prepara el texto para leerlo en voz alta: quita marcas que el sintetizador
 * leería literalmente (corchetes de cita, asteriscos, enlaces) y expande las
 * abreviaturas más comunes para que suene a una explicación hablada.
 */
export function normalizeForSpeech(text: string): string {
  let out = text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\[[^\]]{0,80}\]/g, ' ')
    .replace(/[*_`#>|~]/g, ' ')
    .replace(/[«»""]/g, ' ')
    .replace(/[•·]/g, ', ');

  out = out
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
    .replace(/\b[Aa]rtículo\s+(\d+)\s*[º°]/g, 'artículo $1')
    .replace(/§\s*/g, 'sección ')
    .replace(/\s*—\s*/g, ', ')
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

export function useHermesVoice() {
  const [supported] = useState(isSpeechSynthesisSupported);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<VoiceEngine>('checking');
  const generationRef = useRef(0);
  const lastTextRef = useRef('');
  const lastOptionsRef = useRef<SpeakOptions>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const serverBlockedRef = useRef(false);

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
    };
  }, [supported]);

  useEffect(() => {
    let alive = true;
    api<{ configured: boolean }>('/hermes/tts/status')
      .then((status) => {
        if (alive) setEngine(status.configured ? 'neural' : 'browser');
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
      audio.pause();
      audio.src = '';
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    if (supported) window.speechSynthesis.cancel();
    cleanupAudio();
    setSpeaking(false);
    setPaused(false);
  }, [cleanupAudio, supported]);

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
      setPaused(false);

      const chosen =
        (options.voiceUri &&
          window.speechSynthesis.getVoices().find((v) => v.voiceURI === options.voiceUri)) ||
        pickSpanishMaleVoice(window.speechSynthesis.getVoices());

      let index = 0;
      const speakNext = () => {
        if (generation !== generationRef.current) return;
        if (index >= chunks.length) {
          setSpeaking(false);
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
          setError('No se pudo reproducir la voz en este equipo. Intenta con otro navegador o elige otra voz.');
        };
        window.speechSynthesis.speak(utterance);
      };
      speakNext();
    },
    [supported],
  );

  const speak = useCallback(
    (text: string, options: SpeakOptions = {}) => {
      const clean = text.trim();
      if (!clean) return;
      lastTextRef.current = text;
      lastOptionsRef.current = options;
      generationRef.current += 1;
      const generation = generationRef.current;

      if (supported) window.speechSynthesis.cancel();
      cleanupAudio();
      setError(null);

      const useBrowser = serverBlockedRef.current || engine === 'browser' || !engine;
      if (useBrowser) {
        setEngine((current) => (current === 'checking' ? 'browser' : current));
        speakBrowser(text, options, generation);
        return;
      }

      setSpeaking(true);
      setPaused(false);
      let started = false;

      void (async () => {
        try {
          const parts = splitForSpeech(text, 360);
          for (let index = 0; index < parts.length; index += 1) {
            if (generation !== generationRef.current) return;
            const response = await api<Response>(
              '/hermes/tts',
              { method: 'POST', body: JSON.stringify({ text: parts[index].text }) },
              { raw: true },
            );
            if (!response.ok) throw new Error(`tts-${response.status}`);
            const blob = await response.blob();
            if (blob.size === 0) throw new Error('tts-empty');
            const url = URL.createObjectURL(blob);
            objectUrlRef.current = url;
            const audio = new Audio(url);
            audioRef.current = audio;
            audio.playbackRate = Math.min(1.4, Math.max(0.6, options.rate ?? 1));
            await new Promise<void>((resolve, reject) => {
              audio.onended = () => resolve();
              audio.onerror = () => reject(new Error('tts-audio'));
              audio.onplay = () => {
                if (started) return;
                started = true;
                options.onStart?.();
              };
              audio.play().catch(reject);
            });
            cleanupAudio();
            if (generation !== generationRef.current) return;
            if (index < parts.length - 1) await sleep(parts[index].pause);
          }
          if (generation !== generationRef.current) return;
          setSpeaking(false);
          setPaused(false);
          options.onEnd?.();
        } catch {
          if (generation !== generationRef.current) return;
          cleanupAudio();
          // El servicio neuronal no está disponible: se usa la voz del
          // navegador en lugar de dejar al usuario sin audio.
          serverBlockedRef.current = true;
          setEngine('browser');
          if (started) {
            setSpeaking(false);
            setPaused(false);
            options.onEnd?.();
            setError('La voz neuronal se interrumpió. Puedes repetir la respuesta con la voz del navegador.');
            return;
          }
          speakBrowser(text, options, generation);
        }
      })();
    },
    [cleanupAudio, engine, speakBrowser, supported],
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
    if (lastTextRef.current) speak(lastTextRef.current, lastOptionsRef.current);
  }, [speak]);

  const listen = useCallback(
    (options: { lang?: string; timeoutMs?: number } = {}) =>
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

        let transcript = '';
        let interim = '';
        let confidence: number | null = null;
        let settled = false;
        const timer = window.setTimeout(() => {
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
        };
        recognition.onerror = (event: any) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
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
          settled = true;
          window.clearTimeout(timer);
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
          window.clearTimeout(timer);
          reject(new Error('No se pudo iniciar el micrófono. Puedes escribir tu respuesta.'));
        }
      }),
    [],
  );

  return {
    supported,
    voices,
    speaking,
    paused,
    error,
    engine,
    speak,
    stop,
    pause,
    resume,
    repeat,
    listen,
  };
}
