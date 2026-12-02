/**
 * Voz real de Hermes: Web Speech API del navegador (SpeechSynthesis) y
 * reconocimiento de voz (SpeechRecognition). No hay audio grabado ni voces
 * falsas: si el navegador no las ofrece, la interfaz lo dice y permite
 * escribir o leer la respuesta.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const MALE_HINTS = [
  'jorge', 'diego', 'carlos', 'pablo', 'juan', 'enrique', 'alonso', 'gonzalo',
  'manuel', 'andres', 'andrés', 'miguel', 'raul', 'raúl', 'pedro', 'javier',
  'male', 'hombre', 'masculino', 'ricardo', 'sergio', 'arturo', 'gerardo',
];
const FEMALE_HINTS = [
  'monica', 'mónica', 'paulina', 'helena', 'laura', 'sabina', 'lucia', 'lucía',
  'carmen', 'esperanza', 'isabela', 'maria', 'maría', 'lupe', 'penelope',
  'penélope', 'sofia', 'sofía', 'ximena', 'camila', 'salome', 'salomé',
  'elvira', 'triana', 'vera', 'dalia', 'renata', 'valeria', 'female', 'mujer',
];

const NATURAL_HINTS = ['natural', 'neural', 'premium', 'enhanced', 'wavenet', 'studio', 'siri', 'google'];
const ROBOTIC_HINTS = ['compact', 'espeak', 'eloquence', 'pico', 'festival', 'robot', 'básica', 'basica'];

export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/**
 * Elige la voz más natural disponible en español, con preferencia masculina.
 * Prioriza voces neuronales/naturales (Google, Microsoft Natural, etc.) sobre
 * las voces compactas del sistema, que suenan metálicas.
 */
export function pickSpanishMaleVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const spanish = voices.filter((v) => v.lang?.toLowerCase().startsWith('es'));
  if (spanish.length === 0) return voices[0] ?? null;
  const score = (voice: SpeechSynthesisVoice) => {
    const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
    const lang = voice.lang.toLowerCase();
    let value = 0;
    if (lang === 'es-pe') value += 8;
    else if (lang === 'es-mx' || lang === 'es-419' || lang === 'es-us') value += 6;
    else if (lang === 'es-es') value += 4;
    else value += 2;
    if (NATURAL_HINTS.some((hint) => name.includes(hint))) value += 16;
    if (ROBOTIC_HINTS.some((hint) => name.includes(hint))) value -= 14;
    if (MALE_HINTS.some((hint) => name.includes(hint))) value += 10;
    if (FEMALE_HINTS.some((hint) => name.includes(hint))) value -= 9;
    if (voice.localService) value += 2;
    if (voice.default) value += 1;
    return value;
  };
  return [...spanish].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * Prepara el texto para leerlo en voz alta: quita marcas que el sintetizador
 * leería literalmente (corchetes de cita, asteriscos, enlaces) y expande las
 * abreviaturas jurídicas más comunes para que suene a una explicación hablada.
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
    if (last === '.' || last === '!' || last === '?') return 180;
    if (last === ';' || last === ':') return 120;
    return 80;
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

export function useHermesVoice() {
  const [supported] = useState(isSpeechSynthesisSupported);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generationRef = useRef(0);
  const lastTextRef = useRef('');
  const lastOptionsRef = useRef<SpeakOptions>({});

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

  const stop = useCallback(() => {
    if (!supported) return;
    generationRef.current += 1;
    window.speechSynthesis.cancel();
    setSpeaking(false);
    setPaused(false);
  }, [supported]);

  const speak = useCallback(
    (text: string, options: SpeakOptions = {}) => {
      if (!supported) {
        setError('Este navegador no ofrece síntesis de voz. Puedes leer las respuestas en pantalla.');
        return;
      }
      const chunks = splitForSpeech(text);
      if (chunks.length === 0) return;
      lastTextRef.current = text;
      lastOptionsRef.current = options;
      generationRef.current += 1;
      const generation = generationRef.current;
      window.speechSynthesis.cancel();
      setError(null);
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
        // Usar el idioma real de la voz elegida evita acentos mezclados.
        utterance.lang = chosen?.lang ?? options.lang ?? 'es-PE';
        utterance.rate = Math.min(1.4, Math.max(0.6, options.rate ?? 1));
        utterance.pitch = Math.min(1.4, Math.max(0.6, options.pitch ?? 1));
        utterance.volume = 1;
        if (index === 0) utterance.onstart = () => options.onStart?.();
        utterance.onboundary = (event) => options.onBoundary?.(event.charIndex);
        utterance.onend = () => {
          if (generation !== generationRef.current) return;
          index += 1;
          // Pausa breve entre ideas: da respiración y evita el ritmo de robot.
          if (index >= chunks.length) {
            speakNext();
            return;
          }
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

  const pause = useCallback(() => {
    if (!supported || !speaking) return;
    window.speechSynthesis.pause();
    setPaused(true);
  }, [speaking, supported]);

  const resume = useCallback(() => {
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
    speak,
    stop,
    pause,
    resume,
    repeat,
    listen,
  };
}
