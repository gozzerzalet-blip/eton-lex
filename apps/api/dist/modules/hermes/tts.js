/**
 * Voz neuronal opcional de Hermes.
 *
 * Sin claves externas, Hermes usa la voz del navegador (Web Speech API): es
 * real, gratuita y funciona en el dispositivo. Si se configura ElevenLabs u
 * OpenAI, el backend entrega audio natural y el frontend lo reproduce.
 *
 * ElevenLabs puede clonar la muestra que envió el usuario
 * (`src/data/hermes-voice-sample.mp3`): la primera vez crea la voz y guarda su
 * identificador en `schema_meta`; después solo sintetiza texto. La clave nunca
 * llega al navegador.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_PATH = path.resolve(__dirname, '../../data/hermes-voice-sample.mp3');
const VOICE_META_KEY = 'hermes_tts_voice_id';
const SAMPLE_META_KEY = 'hermes_tts_sample_sha';
const MAX_CHARS = 1200;
const cache = new Map();
const CACHE_LIMIT = 60;
/** Huella de la muestra oficial: si cambia, el clon anterior deja de ser válido. */
function sampleSha() {
    try {
        if (!fs.existsSync(SAMPLE_PATH))
            return null;
        return crypto.createHash('sha256').update(fs.readFileSync(SAMPLE_PATH)).digest('hex');
    }
    catch {
        return null;
    }
}
function metaValue(key) {
    try {
        const row = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get(key);
        return row?.value ?? null;
    }
    catch {
        return null;
    }
}
function setMeta(key, value) {
    db.prepare('INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
/**
 * La identidad vocal pertenece a la muestra, no al modelo de IA. Si la muestra
 * oficial cambia (nueva grabación), se descarta el identificador clonado para
 * que el proveedor vuelva a crear la voz desde el audio correcto. Así ninguna
 * actualización puede dejar activo un clon de una muestra anterior.
 */
function syncReference() {
    const current = sampleSha();
    if (!current)
        return null;
    const saved = metaValue(SAMPLE_META_KEY);
    if (saved !== current) {
        try {
            db.prepare('DELETE FROM schema_meta WHERE key = ?').run(VOICE_META_KEY);
        }
        catch {
            /* sin tabla todavía: se reintenta en la próxima petición */
        }
        setMeta(SAMPLE_META_KEY, current);
    }
    return current;
}
export function ttsStatus() {
    const reference = syncReference();
    const configured = config.voice.configured;
    const provider = config.voice.provider;
    const voiceId = config.voice.voiceId || storedVoiceId();
    const cloned = Boolean(configured && voiceId);
    // Solo es "voz exacta" cuando el proveedor configurado clona la muestra y ya
    // existe un clon creado a partir de la huella actual del audio oficial.
    const exactVoice = Boolean(configured && provider === 'elevenlabs' && voiceId);
    return {
        configured,
        provider,
        engine: configured ? 'neural' : 'browser',
        model: config.voice.model,
        maxChars: MAX_CHARS,
        cloned,
        exactVoice,
        referenceHash: reference,
        referenceBytes: fs.existsSync(SAMPLE_PATH) ? fs.statSync(SAMPLE_PATH).size : 0,
        sampleAvailable: fs.existsSync(SAMPLE_PATH),
        sampleUrl: '/api/hermes/tts/sample',
        reason: configured
            ? exactVoice
                ? 'La muestra de voz oficial está clonada en el proveedor y se usa en todos los modos.'
                : provider === 'elevenlabs'
                    ? 'El proveedor de clonación está configurado. La voz se creará desde la muestra oficial en la primera reproducción.'
                    : 'Hay una voz neuronal activa, pero no es un clon de la muestra oficial.'
            : 'No hay proveedor de clonación configurado. La muestra oficial no se está usando. Por defecto Hermes no reproduce otra voz; el estudiante puede habilitar la voz del dispositivo en Personalizar → Voz.',
    };
}
/** Devuelve la muestra original para que el estudiante pueda compararla. */
export function voiceSample() {
    try {
        if (!fs.existsSync(SAMPLE_PATH))
            return null;
        return { audio: fs.readFileSync(SAMPLE_PATH), mime: 'audio/mpeg' };
    }
    catch {
        return null;
    }
}
function storedVoiceId() {
    return metaValue(VOICE_META_KEY);
}
function saveVoiceId(id) {
    setMeta(VOICE_META_KEY, id);
}
function cleanup(text) {
    return text
        .replace(/\s+/g, ' ')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, MAX_CHARS);
}
function remember(key, value) {
    if (cache.size >= CACHE_LIMIT) {
        const oldest = cache.keys().next().value;
        if (oldest)
            cache.delete(oldest);
    }
    cache.set(key, value);
}
async function elevenLabsVoiceId() {
    if (config.voice.voiceId)
        return config.voice.voiceId;
    const saved = storedVoiceId();
    if (saved)
        return saved;
    if (!fs.existsSync(SAMPLE_PATH)) {
        throw new Error('No se encontró la muestra de voz de Hermes para clonarla.');
    }
    const form = new FormData();
    form.append('name', 'Hermes');
    form.append('description', 'Voz de Hermes creada con la muestra de voz del usuario.');
    form.append('files', new Blob([fs.readFileSync(SAMPLE_PATH)], { type: 'audio/mpeg' }), 'hermes-voice-sample.mp3');
    const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
        method: 'POST',
        headers: { 'xi-api-key': config.voice.elevenLabsKey },
        body: form,
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`ElevenLabs no pudo crear la voz (${response.status}). ${detail.slice(0, 200)}`);
    }
    const data = (await response.json());
    if (!data.voice_id)
        throw new Error('ElevenLabs no devolvió el identificador de la voz.');
    saveVoiceId(data.voice_id);
    return data.voice_id;
}
async function elevenLabs(text) {
    const voiceId = await elevenLabsVoiceId();
    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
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
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`ElevenLabs no pudo sintetizar la voz (${response.status}). ${detail.slice(0, 200)}`);
    }
    return { audio: Buffer.from(await response.arrayBuffer()), mime: 'audio/mpeg' };
}
async function openai(text) {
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
            instructions: 'Habla en español latinoamericano con tono cálido, juvenil, alegre y natural, como un tutor que conversa y disfruta enseñar. Usa pausas breves, entonación humana y una sonrisa en la voz, sin exagerar ni sonar infantil.',
        }),
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`OpenAI no pudo sintetizar la voz (${response.status}). ${detail.slice(0, 200)}`);
    }
    return { audio: Buffer.from(await response.arrayBuffer()), mime: 'audio/mpeg' };
}
/** Devuelve audio real o `null` cuando no hay proveedor configurado. */
export async function synthesize(text) {
    if (!config.voice.configured)
        return null;
    // Asegura que el clon corresponda a la muestra oficial vigente.
    const reference = syncReference();
    const clean = cleanup(text);
    if (!clean)
        return null;
    // La clave incluye la identidad vocal (proveedor + clon + huella de la
    // muestra): si cambia la voz oficial, no se reutiliza audio de la anterior.
    const identity = config.voice.voiceId || storedVoiceId() || 'auto';
    const key = crypto
        .createHash('sha1')
        .update(`${config.voice.provider}:${identity}:${reference ?? 'sin-muestra'}:${text}`)
        .digest('hex');
    const cached = cache.get(key);
    if (cached)
        return cached;
    const result = config.voice.provider === 'elevenlabs' ? await elevenLabs(clean) : await openai(clean);
    if (result.audio.length === 0)
        throw new Error('El proveedor de voz devolvió audio vacío.');
    remember(key, result);
    return result;
}
//# sourceMappingURL=tts.js.map