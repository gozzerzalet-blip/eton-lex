import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  BookOpen, Check, ChevronRight, FileText, Lightbulb, Mic, MicOff, PenLine, Play, RotateCcw,
  SkipForward, Sparkles, Square, Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  hermes, hermesTutor, formatBytes,
  type HermesDocument, type HermesExplainStep, type HermesTutorExplain, type HermesTutorStage,
  type HermesTutorState, type HermesTutorStatus,
} from '../lib/hermes';
import { HermesTutorAvatar } from '../components/HermesTutorAvatar';
import { type HermesState } from '../components/HermesAvatar';
import { useHermesVoice } from '../lib/useHermesVoice';
import { SectionHeader, Skeleton } from '../components/ui';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<HermesTutorStatus, string> = {
  pending: 'Pendiente',
  evaluating: 'En clase',
  understood: 'Aprendida',
  needs_review: 'Necesita refuerzo',
  skipped: 'Saltada',
};

const STATUS_TONE: Record<HermesTutorStatus, string> = {
  pending: 'bg-fg/[.06] text-fg/50',
  evaluating: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  understood: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  needs_review: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  skipped: 'bg-rose-500/10 text-rose-600 dark:text-rose-300',
};

const AVATAR_LABEL: Record<HermesState, string> = {
  idle: 'Hermes te espera',
  speaking: 'Hermes te explica',
  listening: 'Hermes te escucha',
  thinking: 'Hermes piensa',
  correct: 'Hermes confirma',
  partial: 'Hermes precisa la idea',
  incorrect: 'Hermes te acompaña',
  unclear: 'Hermes no te entendió',
  surprised: 'Hermes se sorprende',
  error: 'Hermes tuvo un problema',
  finished: '¡Felicitaciones!',
};

/** Orden obligatorio de la clase, visible para que el estudiante sepa dónde está. */
const STAGES: Array<{ id: HermesTutorStage; label: string; hint: string }> = [
  { id: 'simple', label: 'Entender', hint: 'Desde cero' },
  { id: 'legal', label: 'Lenguaje jurídico', hint: 'Términos correctos' },
  { id: 'check', label: 'Comprobar', hint: 'Una pregunta a la vez' },
  { id: 'memory', label: 'Memorizar', hint: 'Para el examen' },
];

const STAGE_INDEX: Record<HermesTutorStage, number> = { simple: 0, legal: 1, check: 2, memory: 3 };

const STAGE_FALLBACK_TEXT: Record<HermesTutorStage, string> = {
  simple: 'Vamos a entender esta idea desde cero, con un ejemplo de la vida real.',
  legal: 'Ahora la misma idea, con el término jurídico correcto.',
  check: 'Te hago una pregunta corta para comprobar que la idea principal quedó clara.',
  memory: 'Fijemos la definición, las palabras clave y una frase que puedas usar en el examen.',
};

/** Se lanza cuando el estudiante pulsa «Detener»: corta el bucle de voz sin error. */
class LiveStopped extends Error {}

type LivePhase = 'idle' | 'speaking' | 'listening' | 'thinking' | 'finished';

const LIVE_PHASE_LABEL: Record<LivePhase, string> = {
  idle: 'Listo',
  speaking: 'Hermes habla',
  listening: 'Te escucho',
  thinking: 'Revisando',
  finished: 'Terminado',
};

export default function HermesTutor() {
  const qc = useQueryClient();
  const voice = useHermesVoice();
  const profile = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const documents = useQuery({ queryKey: ['hermes', 'documents'], queryFn: hermes.documents });

  const ready = useMemo(
    () => (documents.data?.documents ?? []).filter((doc) => doc.status === 'ready'),
    [documents.data],
  );

  const [docId, setDocId] = useState(() => localStorage.getItem('hermes-tutor-doc') ?? '');
  const [answer, setAnswer] = useState('');
  const [avatar, setAvatar] = useState<HermesState>('idle');
  const [listening, setListening] = useState(false);
  const [showIndex, setShowIndex] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);
  const answerRef = useRef<HTMLTextAreaElement | null>(null);
  // Clase en vivo: Hermes explica, pregunta y vuelve a escuchar sin que el
  // estudiante tenga que pulsar nada. Solo hay un botón para detener.
  const [live, setLive] = useState(false);
  const [livePhase, setLivePhase] = useState<LivePhase>('idle');
  const [interim, setInterim] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const liveRef = useRef(false);
  const runRef = useRef(0);
  const stopSpeechRef = useRef<(() => void) | null>(null);
  const stateRef = useRef<HermesTutorState | undefined>(undefined);
  const profileRef = useRef(profile.data?.profile);

  useEffect(() => {
    if (docId) localStorage.setItem('hermes-tutor-doc', docId);
  }, [docId]);

  const stateQuery = useQuery({
    queryKey: ['hermes', 'tutor', docId],
    queryFn: () => hermesTutor.state(docId),
    enabled: Boolean(docId),
  });
  const state = stateQuery.data;
  const current = state?.current ?? null;

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    profileRef.current = profile.data?.profile;
  }, [profile.data?.profile]);

  useEffect(() => {
    if (!current) setAvatar('idle');
  }, [current?.id]);

  // Una sola configuración de voz para toda la aplicación: chat, tutoría,
  // exámenes y grupos leen exactamente los mismos ajustes del perfil.
  const speak = (text: string, mood: HermesState = 'speaking') => {
    const settings = profile.data?.profile;
    voice.speak(text, {
      voiceUri: settings?.voiceUri ?? null,
      rate: settings?.voiceRate ?? 1,
      pitch: settings?.voicePitch ?? 1,
      lang: settings?.voiceLang ?? 'es-PE',
      onStart: () => setAvatar(mood),
      onEnd: () => setAvatar((prev) => (prev === mood ? 'idle' : prev)),
    });
  };

  const applyState = (next: HermesTutorState) => qc.setQueryData(['hermes', 'tutor', docId], next);

  /** Texto exacto que Hermes pronuncia en cada etapa. Se usa igual para
   *  prefabricar el audio y para hablarlo: así la caché siempre acierta. */
  const stageSpeech = (
    section: NonNullable<HermesTutorState['current']>,
    stage: HermesTutorStage,
  ) => {
    if (stage === 'simple') {
      return section.simple
        ? `Apartado ${section.position + 1}: ${section.title}. ${section.simple}`
        : '';
    }
    if (stage === 'legal') return section.legal ?? '';
    if (stage === 'check') return section.question ?? '';
    return section.memory
      ? `${section.memory}\n\nPalabras clave: ${(section.keywords ?? []).join(', ')}`
      : '';
  };

  // Al abrir la tutoría se adelanta la explicación del apartado actual y el
  // audio de lo que Hermes dirá primero. El estudiante decide con calma
  // mientras la voz se prepara; al pulsar, ya está lista.
  const prewarmRef = useRef<{ key: string; promise: Promise<HermesTutorExplain> } | null>(null);
  useEffect(() => {
    if (!docId || !current || liveRef.current) return;
    if (current.stage === 'simple' && !current.simple) {
      const key = `${docId}:${current.id}`;
      if (!prewarmRef.current || prewarmRef.current.key !== key) {
        const promise = hermesTutor.explain(docId, { step: 'simple', sectionId: current.id });
        prewarmRef.current = { key, promise };
        void promise
          .then((result) => {
            if ('state' in result) {
              applyState(result.state);
              stateRef.current = result.state;
            }
          })
          .catch(() => {
            /* si falla, «Comenzar clase» lo reintenta */
          });
      }
      return;
    }
    const texts = ['Empecemos la clase.', 'Continuamos donde lo dejamos.'];
    // Solo la etapa actual: es lo próximo que Hermes dirá. Preparar etapas
    // futuras gastaría el servicio gratuito en audio que quizá no se use.
    const currentText = stageSpeech(current, current.stage);
    if (currentText) texts.push(currentText);
    voice.prefetch(texts);
    // `voice.prefetch` es estable; los campos incluidos son los que cambian el texto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    docId,
    current?.id,
    current?.stage,
    current?.simple,
    current?.legal,
    current?.question,
    current?.memory,
    current?.keywords,
    voice.prefetch,
  ]);

  const explain = useMutation({
    mutationFn: (options: { sectionId?: string; step?: HermesExplainStep }) =>
      hermesTutor.explain(docId, options),
    onMutate: () => {
      setAvatar('thinking');
      setFeedbackNote(null);
    },
    onSuccess: (result) => {
      applyState(result.state);
      setNotice(null);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      if (result.fallback) {
        setNotice('El motor de lenguaje no está disponible ahora: te muestro el texto literal del documento.');
      }
      const text =
        result.stage === 'simple'
          ? result.simple
          : result.stage === 'legal'
            ? result.legal
            : result.stage === 'check'
              ? result.question
              : `${result.memory ?? ''}\n\nPalabras clave: ${(result.keywords ?? []).join(', ')}`;
      setAvatar(result.stage === 'memory' ? 'correct' : 'speaking');
      if (text?.trim()) speak(text, result.stage === 'memory' ? 'correct' : 'speaking');
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  const answerMutation = useMutation({
    mutationFn: (text: string) => hermesTutor.answer(docId, text),
    onMutate: () => setAvatar('thinking'),
    onSuccess: (result) => {
      applyState(result.state);
      if (result.done) {
        setAvatar('finished');
        return;
      }
      setAnswer('');
      setFeedbackNote(result.feedback);
      const mood: HermesState =
        result.verdict === 'correct' ? 'correct' : result.verdict === 'partial' ? 'partial' : 'incorrect';
      setAvatar(mood);

      if (result.stage === 'memory') {
        speak(
          `${result.feedback}\n\n${result.memory ?? ''}\n\nPalabras clave: ${(result.keywords ?? []).join(', ')}`,
          'correct',
        );
      } else if (result.stage === 'simple' && result.reteach) {
        speak(`${result.feedback}\n\n${result.reteach}`, 'incorrect');
      } else {
        speak(`${result.feedback}\n\n${result.question ?? ''}`, mood);
      }
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  const complete = useMutation({
    mutationFn: () => hermesTutor.complete(docId, current?.id),
    onMutate: () => setAvatar('thinking'),
    onSuccess: (result) => {
      applyState(result.state);
      setFeedbackNote(null);
      if (result.done) return;
      if (result.next) {
        // Encadena el siguiente apartado sin obligar a reiniciar la clase.
        explain.mutate({ sectionId: result.next.id, step: 'simple' });
      } else {
        setAvatar('finished');
        speak(
          'Terminamos todo el documento. Cada apartado quedó entendido, explicado con términos jurídicos y fijado para el examen.',
          'finished',
        );
      }
    },
    onError: (error) => {
      setAvatar('error');
      toast.error((error as Error).message);
    },
  });

  const skip = useMutation({
    mutationFn: (sectionId?: string) => hermesTutor.skip(docId, sectionId),
    onSuccess: (result) => {
      applyState(result.state);
      setAvatar('idle');
      setNotice('Apartado saltado. Queda anotado en “Lo que te falta”.');
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const busy = explain.isPending || answerMutation.isPending || complete.isPending || skip.isPending;

  const setPhaseAndAvatar = (next: LivePhase) => {
    setLivePhase(next);
    setAvatar(
      next === 'speaking'
        ? 'speaking'
        : next === 'listening'
          ? 'listening'
          : next === 'thinking'
            ? 'thinking'
            : next === 'finished'
              ? 'finished'
              : 'idle',
    );
  };

  const voiceSettings = () => {
    const settings = profileRef.current;
    return {
      voiceUri: settings?.voiceUri ?? null,
      rate: settings?.voiceRate ?? 1,
      pitch: settings?.voicePitch ?? 1,
      lang: settings?.voiceLang ?? 'es-PE',
    };
  };

  const assertLive = (token: number) => {
    if (!liveRef.current || token !== runRef.current) throw new LiveStopped();
  };

  const waitLive = (ms: number, token: number) =>
    new Promise<void>((resolve) => window.setTimeout(resolve, ms)).then(() => assertLive(token));

  /** Habla y resuelve cuando termina (o cuando el estudiante pulsa Detener). */
  const speakLive = async (text: string, mood: HermesState, token: number) => {
    const clean = text.trim();
    if (!clean) return;
    setPhaseAndAvatar('speaking');
    setAvatar(mood);
    await new Promise<void>((resolve) => {
      let settled = false;
      let watchdog: number | undefined;
      const cancel = () => {
        voice.stop();
        finish();
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        if (watchdog) window.clearTimeout(watchdog);
        if (stopSpeechRef.current === cancel) stopSpeechRef.current = null;
        resolve();
      };
      stopSpeechRef.current = cancel;
      // Red de seguridad: si el audio realmente se queda colgado, la clase no
      // puede esperar para siempre. Pero mientras Hermes esté preparando o
      // hablando, el plazo se renueva: nunca se corta una explicación a medias.
      const startedAt = Date.now();
      const guard = () => {
        if (settled) return;
        if (Date.now() - startedAt < 300_000 && voice.isActive()) {
          watchdog = window.setTimeout(guard, 20_000);
          return;
        }
        if (Date.now() - startedAt >= 300_000) voice.stop();
        finish();
      };
      watchdog = window.setTimeout(guard, Math.max(20_000, clean.length * 260));
      try {
        voice.speak(
          clean,
          {
            ...voiceSettings(),
            onStart: () => {
              setPhaseAndAvatar('speaking');
              setAvatar(mood);
            },
            onEnd: finish,
          },
          true,
        );
      } catch {
        finish();
      }
    });
    assertLive(token);
  };

  const listenLive = async (token: number) => {
    setPhaseAndAvatar('listening');
    setInterim('');
    // Deja que el altavoz termine de sonar antes de abrir el micrófono.
    await waitLive(450, token);
    const result = await new Promise<{ transcript: string; confidence: number | null }>((resolve, reject) => {
      voice
        .listen({
          lang: voiceSettings().lang,
          timeoutMs: 20_000,
          onInterim: (text) => setInterim(text),
        })
        .then(resolve)
        .catch(reject)
        .finally(() => setInterim(''));
    });
    assertLive(token);
    return result;
  };

  const explainLive = async (step: HermesExplainStep, sectionId?: string) => {
    setPhaseAndAvatar('thinking');
    const result = await hermesTutor.explain(docId, { step, sectionId });
    if ('state' in result) {
      applyState(result.state);
      stateRef.current = result.state;
    }
    return result;
  };

  const answerLive = async (text: string) => {
    setPhaseAndAvatar('thinking');
    const result = await hermesTutor.answer(docId, text);
    applyState(result.state);
    stateRef.current = result.state;
    return result;
  };

  const completeLive = async (sectionId?: string) => {
    setPhaseAndAvatar('thinking');
    const result = await hermesTutor.complete(docId, sectionId);
    applyState(result.state);
    stateRef.current = result.state;
    return result;
  };

  const skipLive = async (sectionId?: string) => {
    setPhaseAndAvatar('thinking');
    const result = await hermesTutor.skip(docId, sectionId);
    applyState(result.state);
    stateRef.current = result.state;
    return result;
  };

  const stopLive = () => {
    liveRef.current = false;
    runRef.current += 1;
    const cancel = stopSpeechRef.current;
    stopSpeechRef.current = null;
    cancel?.();
    voice.cancelListen();
    voice.stop();
    setInterim('');
    setLive(false);
    setPhaseAndAvatar('idle');
  };

  const finishLive = async (token: number, message?: string) => {
    if (message) await speakLive(message, 'finished', token);
    liveRef.current = false;
    setLive(false);
    setPhaseAndAvatar('finished');
    window.setTimeout(() => {
      if (!liveRef.current) setPhaseAndAvatar('idle');
    }, 5000);
  };

  /**
   * Órdenes habladas. Solo se interpretan frases cortas: una respuesta larga
   * que mencione «ejemplo» no debe confundirse con una orden.
   */
  const parseCommand = (text: string) => {
    const folded = text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[¿?¡!.,;:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = folded.split(' ').filter(Boolean);
    if (words.length === 0 || words.length > 8) return null;
    if (/^(detente|deten|para|parar|pausa|pausar|silencio|callate|alto)$/.test(folded)) return 'stop';
    if (/\b(repite|repetir|otra vez|no te escuche|no escuche)\b/.test(folded)) return 'repeat';
    if (/\b(mas sencillo|mas simple|no entendi|no entiendo|explicame mejor|explica mejor|otra forma)\b/.test(folded)) {
      return 'simpler';
    }
    if (/\b(otro ejemplo|un ejemplo|ejemplo)\b/.test(folded)) return 'example';
    if (/\b(siguiente|saltar|salta|pasa|continuemos|continua|avanza)\b/.test(folded)) return 'skip';
    if (/\b(juridico|juridica|terminos juridicos|en derecho)\b/.test(folded)) return 'legal';
    if (/\b(preguntame|hazme una pregunta)\b/.test(folded)) return 'question';
    return null;
  };

  const handleCommand = async (
    command: string,
    section: NonNullable<HermesTutorState['current']>,
    token: number,
  ): Promise<{ action: 'continue' | 'return' | 'stop'; question?: string }> => {
    if (command === 'stop') {
      stopLive();
      return { action: 'stop' };
    }
    if (command === 'skip') {
      await skipLive(section.id);
      await speakLive('Dejamos este apartado para después. Pasamos al siguiente.', 'surprised', token);
      return { action: 'return' };
    }
    if (command === 'simpler' || command === 'example') {
      const result = await explainLive(command, section.id);
      if ('done' in result && result.done) return { action: 'return' };
      await speakLive(result.simple ?? 'Te lo explico de otra forma.', 'incorrect', token);
      const check = await explainLive('check', section.id);
      return { action: 'continue', question: 'question' in check ? check.question : undefined };
    }
    if (command === 'legal') {
      const result = await explainLive('legal', section.id);
      if ('done' in result && result.done) return { action: 'return' };
      await speakLive(result.legal ?? '', 'speaking', token);
      const check = await explainLive('check', section.id);
      return { action: 'continue', question: 'question' in check ? check.question : undefined };
    }
    // «Repite» y «pregúntame»: el bucle vuelve a leer la pregunta.
    return { action: 'continue' };
  };

  const askAndListen = async (
    question: string,
    section: NonNullable<HermesTutorState['current']>,
    token: number,
  ) => {
    let activeQuestion = question;
    let misses = 0;

    while (liveRef.current && token === runRef.current) {
      await speakLive(activeQuestion, 'speaking', token);
      let heard = '';
      try {
        const result = await listenLive(token);
        heard = result.transcript.trim();
      } catch (error) {
        if (error instanceof LiveStopped) throw error;
        const message = (error as Error).message;
        if (/permiso|micr[oó]fono|no se encontr[oó]|reconocimiento de voz no/i.test(message)) {
          stopLive();
          setNotice(`${message} Puedes escribir tu respuesta abajo.`);
          setManualOpen(true);
          return;
        }
        misses += 1;
        if (misses >= 2) {
          await speakLive('No te escuché. Acércate al micrófono y repite tu respuesta.', 'surprised', token);
        }
        continue;
      }

      if (!heard) {
        misses += 1;
        if (misses % 2 === 0) {
          await speakLive('No te escuché. Repite tu respuesta, por favor.', 'surprised', token);
        }
        continue;
      }
      misses = 0;

      const command = parseCommand(heard);
      if (command) {
        const outcome = await handleCommand(command, section, token);
        if (outcome.action === 'stop' || outcome.action === 'return') return;
        if (outcome.question) activeQuestion = outcome.question;
        continue;
      }

      let result;
      try {
        result = await answerLive(heard);
      } catch (error) {
        if (error instanceof LiveStopped) throw error;
        await speakLive('No pude revisar tu respuesta. Inténtalo otra vez.', 'error', token);
        continue;
      }

      if (result.done) {
        await finishLive(token, 'Terminamos todo el documento. Muy bien.');
        return;
      }

      if (result.stage === 'memory') {
        const memoryText = `${result.feedback}\n\n${result.memory ?? ''}\n\nPalabras clave: ${(result.keywords ?? []).join(', ')}`;
        await speakLive(memoryText, 'correct', token);
        const done = await completeLive(section.id);
        if (done.done || !done.next) {
          await finishLive(token, 'Terminamos todo el documento. Cada apartado quedó aprendido.');
        }
        return;
      }

      if (result.stage === 'check' && result.question) {
        activeQuestion = result.question;
        await speakLive(result.feedback, 'correct', token);
        continue;
      }

      if (result.stage === 'simple' && result.reteach) {
        await speakLive(`${result.feedback}\n\n${result.reteach}`, 'incorrect', token);
        const check = await explainLive('check', section.id);
        if ('done' in check && check.done) return;
        activeQuestion = check.question ?? activeQuestion;
        continue;
      }

      await speakLive(result.feedback, 'partial', token);
    }
  };

  const runLive = async (token: number) => {
    let st = stateRef.current;
    if (!st) {
      st = await hermesTutor.state(docId);
      applyState(st);
      stateRef.current = st;
    }

    while (liveRef.current && token === runRef.current) {
      st = stateRef.current;
      if (!st) break;
      const section = st.current;
      if (!section) {
        if (st.finished) {
          await finishLive(token, 'Terminamos todo el documento. Muy bien.');
        } else {
          await finishLive(token, 'No quedan apartados pendientes. Puedes repasar lo que te falta cuando quieras.');
        }
        return;
      }

      try {
        if (section.stage === 'simple') {
          let simple = section.simple;
          if (!simple) {
            const result = await explainLive('simple', section.id);
            if ('done' in result && result.done) return;
            simple = result.simple ?? '';
          }
          await speakLive(
            `Apartado ${section.position + 1}: ${section.title}. ${simple}`,
            'speaking',
            token,
          );
          const legal = await explainLive('legal', section.id);
          if ('done' in legal && legal.done) return;
          await speakLive(legal.legal ?? '', 'speaking', token);
          const check = await explainLive('check', section.id);
          if ('done' in check && check.done) return;
          await askAndListen(check.question ?? '', section, token);
        } else if (section.stage === 'legal') {
          let legal = section.legal;
          if (!legal) {
            const result = await explainLive('legal', section.id);
            if ('done' in result && result.done) return;
            legal = result.legal ?? '';
          }
          await speakLive(legal, 'speaking', token);
          const check = await explainLive('check', section.id);
          if ('done' in check && check.done) return;
          await askAndListen(check.question ?? '', section, token);
        } else if (section.stage === 'check') {
          let question = section.question;
          if (!question) {
            const result = await explainLive('check', section.id);
            if ('done' in result && result.done) return;
            question = result.question ?? '';
          }
          await askAndListen(question ?? '', section, token);
        } else if (section.stage === 'memory') {
          const memory = `${section.memory ?? ''}\n\nPalabras clave: ${section.keywords.join(', ')}`;
          await speakLive(memory, 'correct', token);
          const done = await completeLive(section.id);
          if (done.done || !done.next) {
            await finishLive(token, 'Terminamos todo el documento. Cada apartado quedó aprendido.');
            return;
          }
        }
      } catch (error) {
        if (error instanceof LiveStopped) return;
        await speakLive('Tuve un problema para continuar. Lo intentamos otra vez.', 'error', token);
        await waitLive(1200, token);
      }
    }
  };

  /**
   * Dos entradas distintas, no un botón disfrazado:
   * - «Comenzar clase» vuelve a explicar el apartado actual desde cero.
   * - «Continuar clase» retoma exactamente la etapa guardada y habla desde ahí.
   */
  const startLive = async (mode: 'start' | 'continue') => {
    if (liveRef.current || busy || !docId) return;
    liveRef.current = true;
    const token = ++runRef.current;
    setLive(true);
    setManualOpen(false);
    setNotice(null);
    setFeedbackNote(null);
    try {
      // Se habla dentro del mismo toque para desbloquear el audio del navegador.
      await speakLive(
        mode === 'start' ? 'Empecemos la clase.' : 'Continuamos donde lo dejamos.',
        'speaking',
        token,
      );

      let st = stateRef.current;
      if (!st) {
        st = await hermesTutor.state(docId);
        applyState(st);
        stateRef.current = st;
      }

      if (mode === 'start') {
        const target = st.current;
        if (!target) {
          const weak = st.weak[0];
          if (!weak) {
            await speakLive('Ya aprendiste todos los apartados de este documento.', 'finished', token);
            liveRef.current = false;
            setLive(false);
            setPhaseAndAvatar('finished');
            return;
          }
          const reset = await explainLive('simple', weak.id);
          if ('done' in reset && reset.done) {
            liveRef.current = false;
            setLive(false);
            setPhaseAndAvatar('idle');
            return;
          }
        } else if (!target.simple) {
          // Vuelve a la explicación sencilla del apartado actual. Si ya está
          // generada (se adelantó al abrir la página), se reutiliza tal cual:
          // su audio ya está en caché y empieza a sonar sin esperar.
          const key = `${docId}:${target.id}`;
          const prewarm = prewarmRef.current;
          let reset: HermesTutorExplain | null = null;
          if (prewarm && prewarm.key === key) {
            try {
              reset = await prewarm.promise;
              applyState(reset.state);
              stateRef.current = reset.state;
            } catch {
              reset = null;
            }
          }
          if (!reset) reset = await explainLive('simple', target.id);
          if ('done' in reset && reset.done) {
            liveRef.current = false;
            setLive(false);
            setPhaseAndAvatar('idle');
            return;
          }
        }
      }

      await runLive(token);
    } catch (error) {
      if (!(error instanceof LiveStopped)) {
        setNotice((error as Error).message);
        stopLive();
      }
    }
  };

  /**
   * Botón manual de respaldo: lee la etapa actual sin abrir el micrófono.
   */
  const startClass = () => {
    if (busy) return;
    if (!current) {
      explain.mutate({ step: 'simple' });
      return;
    }
    if (current.stage === 'check' && current.question) {
      speak(current.question, 'speaking');
      return;
    }
    if (current.stage === 'legal' && current.legal) {
      speak(current.legal, 'speaking');
      return;
    }
    if (current.stage === 'memory' && current.memory) {
      speak(`${current.memory}\n\nPalabras clave: ${current.keywords.join(', ')}`, 'correct');
      return;
    }
    if (current.stage === 'simple' && current.simple) {
      speak(current.simple, 'speaking');
      return;
    }
    explain.mutate({ sectionId: current.id, step: current.stage });
  };

  const startMic = async () => {
    if (listening) return;
    // Nunca se escucha mientras Hermes habla: el micrófono transcribiría su
    // propia voz y la respuesta quedaría contaminada.
    voice.stop();
    setListening(true);
    setAvatar('listening');
    try {
      const result = await voice.listen({ lang: profile.data?.profile.voiceLang ?? 'es-PE' });
      setAnswer((prev) => `${prev} ${result.transcript}`.trim());
      setAvatar('idle');
    } catch (error) {
      toast.error((error as Error).message);
      setAvatar('idle');
    } finally {
      setListening(false);
    }
  };

  const currentText = (() => {
    if (!current) return '';
    if (current.stage === 'simple') return current.simple ?? STAGE_FALLBACK_TEXT.simple;
    if (current.stage === 'legal') return current.legal ?? STAGE_FALLBACK_TEXT.legal;
    if (current.stage === 'check') return current.question ?? STAGE_FALLBACK_TEXT.check;
    return `${current.memory ?? STAGE_FALLBACK_TEXT.memory}\n\nPalabras clave: ${current.keywords.join(', ')}`;
  })();

  if (!docId) {
    return (
      <div>
        <SectionHeader
          eyebrow="Hermes"
          title="Tutoría de estudio"
          description="Hermes te enseña el documento completo, apartado por apartado: primero desde cero, luego con términos jurídicos, después comprueba que entendiste y al final te ayuda a memorizarlo."
        />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {documents.isLoading && <Skeleton className="h-24 w-full" />}
          {!documents.isLoading && ready.length === 0 && (
            <div className="card col-span-full p-6 text-center">
              <p className="text-[13px] text-fg/60">Todavía no tienes documentos con texto.</p>
              <Link to="/hermes/documentos" className="btn btn-primary btn-sm mt-3 inline-flex">
                <FileText size={14} /> Subir un documento
              </Link>
            </div>
          )}
          {ready.map((doc: HermesDocument) => (
            <button
              key={doc.id}
              onClick={() => setDocId(doc.id)}
              className="card flex items-center gap-3 p-4 text-left transition-colors hover:bg-fg/[.02]"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[.05] text-fg/60">
                <BookOpen size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-fg/85">{doc.name}</span>
                <span className="block text-[11px] text-fg/40">
                  {doc.pages ? `${doc.pages} pág.` : 'sin paginación'} · {formatBytes(doc.size)}
                </span>
              </span>
              <ChevronRight size={16} className="text-fg/30" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (stateQuery.isLoading || !state) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const progress = state.progress;
  const finished = state.finished;
  const stageIndex = current ? STAGE_INDEX[current.stage] : -1;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader
          eyebrow="Tutoría de estudio"
          title={state.document.name}
          description={
            finished
              ? 'Terminaste todo el contenido de este documento.'
              : 'Una idea a la vez: entender, decirlo en jurídico, comprobar y memorizar.'
          }
        />
        <button className="btn btn-sm" onClick={() => { stopLive(); setDocId(''); }}>
          <FileText size={14} /> Cambiar documento
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <section className="card relative overflow-hidden p-5 text-center">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-fg/[.03] to-transparent" />
            <div className="relative flex flex-col items-center">
              <HermesTutorAvatar size={190} state={avatar} />
              <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-fg/40">
                {AVATAR_LABEL[avatar] ?? 'Hermes'}
              </p>
              <div className="mt-4 w-full max-w-md">
                <div className="flex items-center justify-between text-[11px] text-fg/45">
                  <span>Aprendido</span>
                  <span className="tabular-nums">{progress.percent}%</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-fg/[.06]">
                  <div
                    className="h-full rounded-full bg-ink transition-[width] duration-500 dark:bg-fg"
                    style={{ width: `${Math.max(progress.percent, progress.total ? 2 : 0)}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-fg/40">
                  {progress.understood} de {progress.total} apartados · {progress.covered}% explicado
                </p>
              </div>
            </div>
          </section>

          {finished ? (
            <section className="card p-5">
              <h2 className="font-display text-lg text-fg">Terminaste el documento completo</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-fg/55">
                Estudiaste las {progress.total} secciones de «{state.document.name}»: cada una con explicación
                sencilla, lenguaje jurídico, comprobación y fijación para el examen. Si quieres reforzar algo,
                revisa la lista de la derecha.
              </p>
              {state.weak.length > 0 && (
                <button
                  className="btn btn-primary btn-sm mt-4"
                  onClick={() => explain.mutate({ sectionId: state.weak[0].id, step: 'simple' })}
                  disabled={busy}
                >
                  <Sparkles size={14} /> Reforzar lo que me falta
                </button>
              )}
            </section>
          ) : (
            <section className="card p-5">
              {current && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider', STATUS_TONE[current.status])}>
                      {STATUS_LABEL[current.status]}
                    </span>
                    <span className="text-[11px] text-fg/40">
                      Sección {current.position + 1} de {progress.total}
                      {current.page ? ` · página ${current.page}` : ''}
                    </span>
                  </div>
                  <h2 className="mt-2 font-display text-xl leading-tight text-fg">{current.title}</h2>

                  {/* Ruta de la clase: siempre las mismas cuatro etapas. */}
                  <ol className="mt-3 flex flex-wrap gap-1.5">
                    {STAGES.map((step, index) => {
                      const done = index < stageIndex;
                      const active = index === stageIndex;
                      return (
                        <li
                          key={step.id}
                          className={cn(
                            'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px]',
                            active
                              ? 'border-sky-500/30 bg-sky-500/[.08] text-sky-700 dark:text-sky-300'
                              : done
                                ? 'border-emerald-500/20 bg-emerald-500/[.06] text-emerald-700 dark:text-emerald-300'
                                : 'border-line/70 text-fg/40',
                          )}
                        >
                          <span className={cn('flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold', active ? 'bg-sky-500/20' : done ? 'bg-emerald-500/20' : 'bg-fg/[.06]')}>
                            {done ? <Check size={9} /> : index + 1}
                          </span>
                          {step.label}
                        </li>
                      );
                    })}
                  </ol>

                  {/* Clase en vivo: un solo botón para empezar o detener.
                      Hermes explica, pregunta y vuelve a escuchar solo. */}
                  <div className="mt-3 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                    <div className="flex flex-col items-center gap-2">
                      {live ? (
                        <button
                          className="btn btn-sm min-w-44 border-rose-500/30 text-rose-600 hover:bg-rose-500/[.06] dark:text-rose-300"
                          onClick={stopLive}
                        >
                          <Square size={13} /> Detener
                        </button>
                      ) : (
                        <div className="flex flex-wrap justify-center gap-2">
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => void startLive('start')}
                            disabled={busy}
                          >
                            <Play size={14} /> Comenzar clase
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => void startLive('continue')}
                            disabled={busy || !current}
                          >
                            <ChevronRight size={14} /> Continuar clase
                          </button>
                        </div>
                      )}
                      <p className="text-center text-[11px] leading-relaxed text-fg/45">
                        {live
                          ? livePhase === 'listening'
                            ? 'Te escucho… habla ahora. Cuando termines, sigo solo.'
                            : livePhase === 'thinking'
                              ? 'Revisando tu respuesta…'
                              : livePhase === 'speaking'
                                ? 'Hermes está hablando. Espera a que termine y responde.'
                                : 'La clase sigue sola. Habla cuando Hermes termine.'
                          : 'Comenzar explica el apartado desde cero; Continuar retoma donde quedaste. En ambos Hermes habla y luego te escucha.'}
                      </p>
                      {voice.preparing && (
                        <span className="text-[11px] text-fg/45">
                          Preparando tu voz clonada… puedes ir leyendo
                        </span>
                      )}
                    </div>
                    <p className="mt-3 text-center text-[10.5px] leading-relaxed text-fg/35">
                      Órdenes por voz: «más sencillo», «otro ejemplo», «repite», «siguiente», «detente».
                    </p>
                  </div>

                  {feedbackNote && current.stage === 'simple' && (
                    <p className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/[.06] px-3 py-2 text-[12px] leading-relaxed text-fg/70">
                      {feedbackNote}
                    </p>
                  )}

                  {current.stage === 'simple' && !current.simple && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="text-[13px] leading-relaxed text-fg/65">
                        {current.attempts > 0
                          ? 'La última vez nos quedamos aquí. Retomamos desde la explicación sencilla.'
                          : 'Empezamos desde cero: una idea cotidiana, un ejemplo y qué significa. Todavía no necesitas saber ningún término jurídico.'}
                      </p>
                    </div>
                  )}

                  {current.stage !== 'check' && (current.simple || current.legal || current.memory) && (
                    <div className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-4">
                      <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/75">
                        {currentText}
                      </p>
                      {current.stage === 'memory' && current.keywords.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {current.keywords.map((keyword) => (
                            <span key={keyword} className="rounded-full bg-fg/[.06] px-2.5 py-1 text-[11px] text-fg/65">
                              {keyword}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {current.stage === 'check' && (
                    <div className="mt-4 space-y-3">
                      <div className="rounded-2xl border border-sky-500/20 bg-sky-500/[.05] p-4">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-sky-700/80 dark:text-sky-300/80">
                            Comprueba si lo entendiste
                          </p>
                          <span className="text-[10.5px] text-fg/40">
                            {Math.min(current.checkIndex + 1, Math.max(current.checkTotal, 1))} de {Math.max(current.checkTotal, 1)}
                          </span>
                        </div>
                        <p className="mt-1 text-[14.5px] leading-relaxed text-fg/85">{current.question}</p>
                      </div>

                      {manualOpen ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (answer.trim()) {
                              stopLive();
                              answerMutation.mutate(answer.trim());
                            }
                          }}
                          className="space-y-2"
                        >
                          <textarea
                            ref={answerRef}
                            className="input min-h-[90px] w-full resize-y"
                            placeholder="Escribe tu respuesta con tus palabras…"
                            value={answer}
                            onChange={(event) => setAnswer(event.target.value)}
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <button type="submit" className="btn btn-primary btn-sm" disabled={!answer.trim() || busy}>
                              <Check size={14} /> Enviar respuesta
                            </button>
                            <button
                              type="button"
                              className={cn('btn btn-sm', listening && 'ring-2 ring-sky-400/40')}
                              onClick={startMic}
                              disabled={listening || busy}
                            >
                              {listening ? <MicOff size={14} /> : <Mic size={14} />}
                              {listening ? 'Escuchando…' : 'Dictar'}
                            </button>
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setManualOpen(false)}>
                              Ocultar teclado
                            </button>
                          </div>
                          {feedbackNote && (
                            <p className="rounded-xl border border-amber-500/20 bg-amber-500/[.06] px-3 py-2 text-[12px] leading-relaxed text-fg/70">
                              {feedbackNote}
                            </p>
                          )}
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line/70 bg-fg/[.02] p-3">
                          <p className="text-[12px] leading-relaxed text-fg/55">
                            {live
                              ? 'Habla cuando Hermes termine: tu respuesta se envía sola.'
                              : 'Puedes responder hablando con la clase en vivo o escribir.'}
                          </p>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              stopLive();
                              setManualOpen(true);
                            }}
                          >
                            <PenLine size={13} /> Prefiero escribir
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Conversación real de la clase: lo que Hermes explicó,
                      lo que preguntó y lo que el estudiante respondió. */}
                  <section className="mt-4 rounded-2xl border border-line/70 bg-fg/[.02] p-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg/40">Conversación</p>
                      {live && <span className="text-[10.5px] text-fg/40">{LIVE_PHASE_LABEL[livePhase]}</span>}
                    </div>
                    <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
                      {(state.messages ?? []).slice(-10).map((message) => (
                        <div
                          key={message.id}
                          className={cn(
                            'rounded-2xl px-3 py-2 text-[12px] leading-relaxed',
                            message.role === 'user'
                              ? 'ml-6 bg-sky-500/10 text-fg/80'
                              : 'mr-6 bg-fg/[.04] text-fg/70',
                          )}
                        >
                          {message.content}
                        </div>
                      ))}
                      {interim && (
                        <div className="ml-6 rounded-2xl bg-sky-500/10 px-3 py-2 text-[12px] italic text-sky-700 dark:text-sky-300">
                          {interim}…
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Controles manuales para quien prefiera botones. La clase
                      en vivo los deja fuera del camino principal. */}
                  {!live && (
                  <details className="mt-4 border-t border-line/60 pt-3">
                    <summary className="cursor-pointer text-[11.5px] text-fg/45">Controles manuales (opcional)</summary>
                    <div className="mt-3 flex flex-wrap gap-2">
                    <button className="btn btn-sm" onClick={startClass} disabled={busy}>
                      <Play size={13} /> Continuar explicación
                    </button>
                    {current.stage === 'simple' && current.simple && (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => explain.mutate({ sectionId: current.id, step: 'legal' })}
                        disabled={busy}
                      >
                        Ya lo entendí: lenguaje jurídico <ChevronRight size={13} />
                      </button>
                    )}
                    {current.stage === 'legal' && (
                      <>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, step: 'check' })}
                          disabled={busy}
                        >
                          Comprobar lo que entendí <ChevronRight size={13} />
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() => explain.mutate({ sectionId: current.id, step: 'simple' })}
                          disabled={busy}
                        >
                          <RotateCcw size={13} /> Ver otra vez lo sencillo
                        </button>
                      </>
                    )}
                    {current.stage === 'memory' && (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => complete.mutate()}
                        disabled={busy}
                      >
                        <Check size={13} /> Ya puedo explicarlo
                      </button>
                    )}

                    <button
                      className="btn btn-sm"
                      onClick={() => explain.mutate({ sectionId: current.id, step: 'simpler' })}
                      disabled={busy}
                    >
                      <Lightbulb size={13} /> Más sencillo
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => explain.mutate({ sectionId: current.id, step: 'example' })}
                      disabled={busy}
                    >
                      <Sparkles size={13} /> Otro ejemplo
                    </button>
                    {current.stage === 'check' && (
                      <button className="btn btn-ghost btn-sm" onClick={() => skip.mutate(current.id)} disabled={busy}>
                        <SkipForward size={13} /> Saltar apartado
                      </button>
                    )}
                    </div>
                  </details>
                  )}

                  {notice && <p className="mt-2 text-[11.5px] text-fg/45">{notice}</p>}
                  {voice.error && (
                    <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-300">
                      {voice.error}
                    </p>
                  )}
                </>
              )}
            </section>
          )}
        </div>

        <aside className="space-y-4">
          <section className="card p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[15px] text-fg">Índice del documento</h3>
              <button className="text-[11px] text-fg/40 hover:text-fg" onClick={() => setShowIndex((v) => !v)}>
                {showIndex ? 'Ocultar' : 'Ver todo'}
              </button>
            </div>
            <ul className={cn('mt-2 space-y-1 overflow-y-auto pr-1', showIndex ? 'max-h-[420px]' : 'max-h-56')}>
              {state.sections.map((section) => (
                <li key={section.id}>
                  <button
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fg/[.04]"
                    onClick={() => explain.mutate({ sectionId: section.id, step: 'simple' })}
                    disabled={busy}
                  >
                    <span className={cn('mt-0.5 h-2 w-2 shrink-0 rounded-full', section.status === 'understood' ? 'bg-emerald-500' : section.status === 'needs_review' ? 'bg-amber-500' : section.status === 'skipped' ? 'bg-rose-400' : section.status === 'evaluating' ? 'bg-sky-500' : 'bg-fg/20')} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-[12px]', current?.id === section.id ? 'font-medium text-fg' : 'text-fg/65')}>
                        {section.title}
                      </span>
                      <span className="block text-[10px] text-fg/35">
                        {section.page ? `Página ${section.page} · ` : ''}{STATUS_LABEL[section.status]}
                        {section.status !== 'understood' ? ` · ${STAGES[STAGE_INDEX[section.stage]].label}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="card p-4">
            <h3 className="font-display text-[15px] text-fg">Lo que te falta</h3>
            {state.weak.length === 0 ? (
              <p className="mt-2 text-[12px] text-fg/45">Nada pendiente: ya aprendiste todas las secciones.</p>
            ) : (
              <>
                <ul className="mt-2 space-y-1.5">
                  {state.weak.slice(0, 8).map((item) => (
                    <li key={item.id} className="flex items-start gap-2 text-[12px] text-fg/60">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                      <span className="min-w-0">
                        <span className="block truncate">{item.title}</span>
                        <span className="block text-[10px] text-fg/35">
                          {item.page ? `Página ${item.page} · ` : ''}{STATUS_LABEL[item.status]}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <button
                  className="btn btn-sm mt-3 w-full"
                  onClick={() => explain.mutate({ sectionId: state.weak[0].id, step: 'simple' })}
                  disabled={busy}
                >
                  <Sparkles size={13} /> Reforzar lo que me falta
                </button>
              </>
            )}
          </section>

          <section className="card p-4">
            <h3 className="flex items-center gap-1.5 font-display text-[15px] text-fg"><Volume2 size={15} /> Voz</h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg/45">
              {voice.engine === 'neural'
                ? 'Hermes usa la misma voz neuronal configurada en todos los modos.'
                : 'Hermes usa la misma voz natural de este dispositivo en chat, tutoría, exámenes y grupos.'}
            </p>
            <Link to="/hermes/personalizar" className="mt-2 inline-flex text-[11.5px] text-fg/50 hover:text-fg">
              Ajustar la voz <ChevronRight size={12} className="ml-0.5" />
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
