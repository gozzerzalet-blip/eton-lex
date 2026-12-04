/**
 * Configuración única de la voz de Hermes.
 *
 * El chat, la tutoría, los exámenes y las tutorías en grupo no eligen voces por
 * su cuenta: todos llaman a `useHermesVoice`, que resuelve la misma voz desde
 * este módulo. Así el estudiante no escucha una voz distinta al cambiar de
 * pantalla.
 *
 * La voz puede venir de:
 * 1. El perfil (si el estudiante eligió una voz concreta).
 * 2. La última voz natural detectada en este dispositivo (se guarda aquí).
 * 3. La voz más natural en español que ofrezca el navegador.
 *
 * Nota de honestidad: esto NO convierte la muestra MP3 en un clon. La clonación
 * real la hace el backend cuando hay un proveedor autorizado configurado; este
 * módulo solo garantiza que todos los modos usen la misma voz disponible.
 */

export type HermesVoiceSettings = {
  voiceUri: string | null;
  rate: number;
  pitch: number;
  lang: string;
  /**
   * Si es falso (valor por defecto), Hermes no usa ninguna voz distinta de la
   * oficial clonada. Si aún no hay clon, las respuestas se leen en pantalla.
   */
  allowDeviceVoice: boolean;
};

const STORAGE_KEY = 'hermes.voice.settings';
const EVENT = 'hermes:voice';

const DEFAULTS: HermesVoiceSettings = {
  voiceUri: null,
  rate: 1,
  pitch: 1,
  lang: 'es-PE',
  allowDeviceVoice: false,
};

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

/**
 * Elige la voz más natural disponible en español, con preferencia masculina.
 * Prioriza voces neuronales (Google, Microsoft Natural/Online) sobre las
 * voces compactas del sistema, que suenan metálicas.
 */
export function pickSpanishMaleVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const spanish = voices.filter((voice) => voice.lang?.toLowerCase().startsWith('es'));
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

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function readVoiceSettings(): HermesVoiceSettings {
  if (typeof window === 'undefined') return { ...DEFAULTS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<HermesVoiceSettings>;
    return {
      voiceUri: typeof parsed.voiceUri === 'string' && parsed.voiceUri ? parsed.voiceUri : null,
      rate: clamp(parsed.rate, DEFAULTS.rate, 0.6, 1.4),
      pitch: clamp(parsed.pitch, DEFAULTS.pitch, 0.6, 1.4),
      lang: typeof parsed.lang === 'string' && parsed.lang ? parsed.lang : DEFAULTS.lang,
      allowDeviceVoice: parsed.allowDeviceVoice === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeVoiceSettings(patch: Partial<HermesVoiceSettings>): HermesVoiceSettings {
  const next = { ...readVoiceSettings(), ...patch };
  if (typeof window === 'undefined') return next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* almacenamiento lleno o bloqueado: la voz sigue funcionando en memoria */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: next }));
  return next;
}

/** Suscripción para que varios componentes reaccionen al mismo ajuste. */
export function subscribeVoiceSettings(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener();
  window.addEventListener(EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function voiceSettingsSnapshot(): string {
  const settings = readVoiceSettings();
  return `${settings.voiceUri ?? ''}|${settings.rate}|${settings.pitch}|${settings.lang}|${settings.allowDeviceVoice}`;
}

/**
 * Devuelve la voz que debe usar TODA la aplicación. Si todavía no hay una
 * guardada, elige la mejor del dispositivo y la fija para las próximas
 * pantallas y visitas. Si la voz guardada ya no existe, vuelve a elegir.
 */
export function resolveVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const saved = readVoiceSettings().voiceUri;
  if (saved) {
    const match = voices.find((voice) => voice.voiceURI === saved);
    if (match) return match;
  }
  const picked = pickSpanishMaleVoice(voices);
  if (picked && picked.voiceURI !== saved) writeVoiceSettings({ voiceUri: picked.voiceURI });
  return picked;
}
