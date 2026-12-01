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

export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/** Elige la mejor voz masculina en español disponible en este equipo. */
export function pickSpanishMaleVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const spanish = voices.filter((v) => v.lang?.toLowerCase().startsWith('es'));
  if (spanish.length === 0) return voices[0] ?? null;
  const score = (voice: SpeechSynthesisVoice) => {
    const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
    let value = 0;
    if (voice.lang.toLowerCase() === 'es-pe') value += 6;
    else if (voice.lang.toLowerCase() === 'es-es') value += 4;
    else if (voice.lang.toLowerCase().startsWith('es-')) value += 2;
    if (MALE_HINTS.some((hint) => name.includes(hint))) value += 10;
    if (FEMALE_HINTS.some((hint) => name.includes(hint))) value -= 8;
    if (voice.localService) value += 1;
    return value;
  };
  return [...spanish].sort((a, b) => score(b) - score(a))[0] ?? null;
}

function splitForSpeech(text: string, max = 190): string[] {
  const clean = text
    .replace(/\[F\d+\]/gi, ' ')
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?;:]+[.!?;:]?/g) ?? [clean];
  const chunks: string[] = [];
  let current = '';
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length > max) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const words = sentence.split(' ');
      let part = '';
      for (const word of words) {
        if ((part + ' ' + word).trim().length > max) {
          chunks.push(part.trim());
          part = word;
        } else {
          part = `${part} ${word}`.trim();
        }
      }
      if (part) current = part;
      continue;
    }
    if ((current + ' ' + sentence).trim().length > max) {
      if (current) chunks.push(current);
      current = sentence;
    } else {
      current = `${current} ${sentence}`.trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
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
        const utterance = new SpeechSynthesisUtterance(chunks[index]);
        if (chosen) utterance.voice = chosen;
        utterance.lang = options.lang ?? 'es-PE';
        utterance.rate = Math.min(1.4, Math.max(0.6, options.rate ?? 0.98));
        utterance.pitch = Math.min(1.4, Math.max(0.6, options.pitch ?? 0.9));
        utterance.volume = 1;
        if (index === 0) utterance.onstart = () => options.onStart?.();
        utterance.onboundary = (event) => options.onBoundary?.(event.charIndex);
        utterance.onend = () => {
          index += 1;
          speakNext();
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
