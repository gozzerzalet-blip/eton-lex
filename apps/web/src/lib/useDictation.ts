import { useCallback, useEffect, useRef, useState } from 'react';

type DictationRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

function recognitionCtor(): (new () => DictationRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => DictationRecognition;
    webkitSpeechRecognition?: new () => DictationRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Dictado por voz para escribir respuestas. Solo convierte voz en texto: no
 * reproduce audio ni inicia conversaciones habladas.
 */
export function useDictation(onTranscript: (text: string) => void) {
  const [supported] = useState(() => Boolean(recognitionCtor()));
  const [listening, setListening] = useState(false);
  const ref = useRef<DictationRecognition | null>(null);
  const callbackRef = useRef(onTranscript);
  callbackRef.current = onTranscript;

  const stop = useCallback(() => {
    try {
      ref.current?.stop();
    } catch {
      /* ya estaba detenido */
    }
    setListening(false);
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || ref.current) return;
    const recognition = new Ctor();
    recognition.lang = 'es-PE';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i += 1) {
        text += event.results[i][0].transcript;
      }
      callbackRef.current(text.trim());
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => {
      setListening(false);
      ref.current = null;
    };
    ref.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      ref.current = null;
      setListening(false);
    }
  }, []);

  useEffect(
    () => () => {
      try {
        ref.current?.abort();
      } catch {
        /* nada que limpiar */
      }
    },
    [],
  );

  return { supported, listening, start, stop };
}
