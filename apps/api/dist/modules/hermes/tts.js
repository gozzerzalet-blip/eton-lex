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
const MAX_CHARS = 1200;
const cache = new Map();
const CACHE_LIMIT = 60;
export function ttsStatus() {
    const configured = config.voice.configured;
    const provider = config.voice.provider;
    const cloned = Boolean(configured && (config.voice.voiceId || storedVoiceId()));
    const exactVoice = Boolean(configured && provider === 'elevenlabs');
    return {
        configured,
        provider,
        engine: configured ? 'neural' : 'browser',
        maxChars: MAX_CHARS,
        cloned,
        // `exactVoice` solo es verdadero cuando el servidor puede clonar la
        // muestra con un proveedor autorizado. Nunca se afirma que la muestra se
        // está usando si en realidad se recurre a la voz del dispositivo.
        exactVoice,
        sampleAvailable: fs.existsSync(SAMPLE_PATH),
        sampleUrl: '/api/hermes/tts/sample',
        reason: configured
            ? exactVoice
                ? 'La muestra de voz está clonada en el proveedor configurado.'
                : 'Hay una voz neuronal activa, pero no es un clon de la muestra.'
            : 'No hay proveedor de clonación configurado. Hermes usa la mejor voz natural del dispositivo; la muestra MP3 no se está usando.',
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
    try {
        const row = db
            .prepare('SELECT value FROM schema_meta WHERE key = ?')
            .get(VOICE_META_KEY);
        return row?.value ?? null;
    }
    catch {
        return null;
    }
}
function saveVoiceId(id) {
    db.prepare('INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(VOICE_META_KEY, id);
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
                stability: 0.42,
                similarity_boost: 0.82,
                style: 0.28,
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
            instructions: 'Habla en español neutro con tono cálido, juvenil y natural, como un tutor que conversa. Usa pausas breves y entonación humana.',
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
    const clean = cleanup(text);
    if (!clean)
        return null;
    const key = crypto
        .createHash('sha1')
        .update(`${config.voice.provider}:${text}`)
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