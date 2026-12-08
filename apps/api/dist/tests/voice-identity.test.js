/**
 * La voz oficial de Hermes debe ser una sola, honesta y estable.
 *
 * Estas pruebas fallan si:
 *  - la muestra oficial desaparece o deja de ser un MP3;
 *  - el estado afirma que la muestra está clonada sin proveedor ni clon;
 *  - alguna pantalla de Hermes deja de usar la configuración vocal compartida
 *    o empieza a llamar a la voz del navegador por su cuenta.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..', '..');
const apiRoot = path.resolve(here, '..', '..');
const webSrc = path.resolve(repoRoot, 'apps', 'web', 'src');
const samplePath = path.resolve(apiRoot, 'src', 'data', 'hermes-voice-sample.mp3');
function readStatus(extra) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-voice-'));
    const env = {
        ...process.env,
        DATA_DIR: path.join(temp, 'data'),
        DATABASE_PATH: path.join(temp, 'prueba.db'),
        BACKUP_DIR: path.join(temp, 'backups'),
        AI_PROVIDER: 'none',
        HERMES_TTS_PROVIDER: 'none',
        ELEVENLABS_API_KEY: '',
        HERMES_VOICE_ID: '',
        OPENAI_TTS_API_KEY: '',
        OPENAI_API_KEY: '',
        ...extra,
    };
    const result = spawnSync(process.execPath, ['--import', 'tsx', path.join(here, 'voice-identity-probe.ts')], {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
    });
    assert.equal(result.status, 0, `voice-identity-probe falló:\n${result.stdout}\n${result.stderr}`);
    const line = result.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
    assert.ok(line, 'sin salida del probe');
    return JSON.parse(line);
}
test('la muestra oficial existe, es MP3 y coincide con su huella', () => {
    assert.ok(fs.existsSync(samplePath), 'falta apps/api/src/data/hermes-voice-sample.mp3');
    const bytes = fs.readFileSync(samplePath);
    assert.ok(bytes.length > 10_000, 'la muestra es demasiado pequeña para clonar una voz');
    const isMp3 = bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    assert.ok(isMp3, 'la muestra oficial debe ser un MP3 válido');
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const out = readStatus({});
    assert.equal(out.mime, 'audio/mpeg');
    assert.equal(out.bytes, bytes.length);
    assert.equal(out.sha, sha, 'el servidor debe servir exactamente la muestra oficial');
    assert.equal(out.status.referenceHash, sha, 'la huella persistida debe corresponder a la muestra');
});
test('sin proveedor no se afirma que la voz oficial esté activa', () => {
    const out = readStatus({ HERMES_TTS_PROVIDER: 'none' });
    assert.equal(out.status.exactVoice, false);
    assert.equal(out.status.cloned, false);
    assert.equal(out.status.sampleAvailable, true);
    assert.match(out.status.reason, /no hay proveedor|no se está usando/i);
});
test('sin claves, XTTS clona la muestra oficial en vez de usar una voz genérica', () => {
    const out = readStatus({ HERMES_TTS_PROVIDER: '' });
    assert.equal(out.status.provider, 'xtts');
    assert.equal(out.status.configured, true);
    assert.equal(out.status.cloned, true, 'debe usar la muestra oficial');
    assert.equal(out.status.approximate, true);
    assert.equal(out.status.exactVoice, false, 'XTTS aproxima el timbre, no es la copia exacta');
    assert.match(out.status.reason, /muestra oficial|timbre/i);
});
test('la muestra WAV para XTTS existe, es PCM y está limpia sin perder la voz', () => {
    const wavPath = path.resolve(apiRoot, 'src', 'data', 'hermes-voice-sample.wav');
    assert.ok(fs.existsSync(wavPath), 'falta apps/api/src/data/hermes-voice-sample.wav');
    const bytes = fs.readFileSync(wavPath);
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WAVE');
    const channels = bytes.readUInt16LE(22);
    const sampleRate = bytes.readUInt32LE(24);
    const bits = bytes.readUInt16LE(34);
    let offset = 12;
    let dataBytes = 0;
    while (offset + 8 <= bytes.length) {
        const id = bytes.subarray(offset, offset + 4).toString('latin1');
        const size = bytes.readUInt32LE(offset + 4);
        if (id === 'data') {
            dataBytes = size;
            break;
        }
        offset += 8 + size + (size % 2);
    }
    assert.ok(dataBytes > 0, 'el WAV no tiene bloque de datos');
    const seconds = dataBytes / (sampleRate * channels * (bits / 8));
    assert.equal(channels, 1);
    assert.equal(bits, 16);
    // El MP3 original dura 15,6 s; al quitar 3 s de silencio inicial y normalizar
    // quedan unos 12 s de voz. Menos de 10 s indicaría que se recortó de más.
    assert.ok(seconds > 10 && seconds < 16, `duración inesperada: ${seconds.toFixed(1)} s`);
});
test('con proveedor pero sin clon todavía no se declara voz exacta', () => {
    const out = readStatus({ HERMES_TTS_PROVIDER: 'elevenlabs', ELEVENLABS_API_KEY: 'clave-de-prueba' });
    assert.equal(out.status.configured, true);
    assert.equal(out.status.exactVoice, false, 'no debe afirmar clonación antes de crear el clon');
    assert.match(out.status.reason, /se creará|primera reproducción/i);
});
test('ninguna pantalla de Hermes reproduce audio ni abre el micrófono', () => {
    const pages = fs
        .readdirSync(path.join(webSrc, 'pages'))
        .filter((name) => name.startsWith('Hermes') && name.endsWith('.tsx'));
    for (const page of pages) {
        const source = fs.readFileSync(path.join(webSrc, 'pages', page), 'utf8');
        assert.doesNotMatch(source, /voice\.(speak|listen|stop|pause|resume|repeat)\b/, `${page} todavía reproduce audio o abre el micrófono`);
    }
});
test('la selección de voz vive en un único módulo central', () => {
    const lib = path.join(webSrc, 'lib');
    const files = fs.readdirSync(lib).filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'));
    const owners = files.filter((name) => {
        const source = fs.readFileSync(path.join(lib, name), 'utf8');
        return /function pickSpanishMaleVoice/.test(source);
    });
    assert.deepEqual(owners, ['hermesVoice.ts'], 'pickSpanishMaleVoice debe existir solo en hermesVoice.ts');
});
test('por defecto Hermes no sustituye la voz oficial por otra', () => {
    const settings = fs.readFileSync(path.join(webSrc, 'lib', 'hermesVoice.ts'), 'utf8');
    assert.match(settings, /allowDeviceVoice:\s*false/, 'la voz del dispositivo debe estar desactivada por defecto');
    const hook = fs.readFileSync(path.join(webSrc, 'lib', 'useHermesVoice.ts'), 'utf8');
    assert.match(hook, /OFFICIAL_VOICE_PENDING/, 'debe existir un aviso de voz oficial pendiente');
    assert.match(hook, /!allowDevice/, 'el hook debe respetar la decisión de no usar otra voz');
});
test('todas las pantallas de Hermes responden sin reproducir audio', () => {
    for (const page of ['HermesChat.tsx', 'HermesTutor.tsx', 'HermesExams.tsx', 'HermesGroups.tsx', 'HermesCustomize.tsx']) {
        const source = fs.readFileSync(path.join(webSrc, 'pages', page), 'utf8');
        assert.doesNotMatch(source, /useHermesVoice/, `${page} todavía usa el hook de voz`);
        assert.doesNotMatch(source, /window\.speechSynthesis/, `${page} todavía llama a speechSynthesis`);
        assert.doesNotMatch(source, /voice\.(?:speak|listen|prefetch)\(/, `${page} todavía pide audio`);
        assert.doesNotMatch(source, /Volume2|VolumeX/, `${page} todavía muestra controles de volumen`);
        if (/<Mic[\s>]/.test(source)) {
            assert.match(source, /useDictation/, `${page} abre el micrófono sin el dictado controlado`);
        }
    }
});
test('la tutoría en vivo separa Comenzar y Continuar, y todo se lee en pantalla', () => {
    const source = fs.readFileSync(path.join(webSrc, 'pages', 'HermesTutor.tsx'), 'utf8');
    assert.match(source, /Comenzar clase/, 'falta el botón «Comenzar clase»');
    assert.match(source, /Continuar clase/, 'falta el botón «Continuar clase»');
    assert.match(source, /PASAR AL SIGUIENTE SUBTEMA/, 'falta el botón para omitir el subtema');
    assert.match(source, /Subtema anterior/, 'falta el botón para volver al subtema anterior');
    assert.match(source, /Explicación sencilla/, 'falta la explicación sencilla');
    assert.match(source, /Explicación jurídica/, 'falta la explicación jurídica');
    assert.match(source, /Examen final/, 'falta el examen final');
    assert.doesNotMatch(source, /window\.speechSynthesis/, 'la tutoría no debe elegir voz por su cuenta');
    assert.doesNotMatch(source, /voice\.speak/, 'la tutoría ya no debe hablar');
});
test('el modo texto no reproduce voz y el dictado se centraliza', () => {
    const pages = ['HermesChat.tsx', 'HermesTutor.tsx', 'HermesExams.tsx', 'HermesGroups.tsx'];
    for (const page of pages) {
        const source = fs.readFileSync(path.join(webSrc, 'pages', page), 'utf8');
        assert.doesNotMatch(source, /tts\/prefetch/, `${page} no debe pedir audio por adelantado`);
        assert.doesNotMatch(source, /speechSynthesis\.speak/, `${page} no debe reproducir voz`);
    }
    const dictation = fs.readFileSync(path.join(webSrc, 'lib', 'useDictation.ts'), 'utf8');
    assert.match(dictation, /SpeechRecognition/, 'el dictado debe vivir en un único módulo');
    assert.doesNotMatch(dictation, /speechSynthesis/, 'el dictado no debe reproducir audio');
    const tutor = fs.readFileSync(path.join(webSrc, 'pages', 'HermesTutor.tsx'), 'utf8');
    // Abrir la página no debe reiniciar la etapa guardada.
    assert.doesNotMatch(tutor, /hermesTutor\.explain\(docId, \{ step: 'simple', sectionId: current\.id \}\)/, 'abrir la tutoría no debe generar ni reiniciar la explicación guardada');
});
test('el texto hablado queda limpio: sin símbolos, sin risas y sin puntuación rota', async () => {
    const mod = await import(pathToFileURL(path.join(webSrc, 'lib', 'useHermesVoice.ts')).href);
    const clean = mod.normalizeForSpeech('### Requisitos:\n- Capacidad\n- Imputabilidad\n\nJaja, mmm... el art. 11 [F1] 😀 → sanción!!! Correo a.b@c.com');
    // Nada que la voz pueda leer como basura.
    assert.doesNotMatch(clean, /[()\[\]{}*_#<>@]/u, 'quedaron marcas o símbolos sin significado');
    assert.doesNotMatch(clean, /(?:\.{2,}|,{2,}|:{2,}|!{2,}|\?{2,})/, 'quedó puntuación repetida');
    assert.doesNotMatch(clean, /[:;,]\s*\./, 'quedó una puntuación pegada a otra');
    assert.doesNotMatch(clean, /^\s*[.,;:]/, 'el texto no debe empezar con puntuación suelta');
    assert.doesNotMatch(clean, /\b(?:jaja|mmm|ehh)\b/iu, 'quedaron risas o muletillas');
    assert.doesNotMatch(clean, /[\u{1F300}-\u{1FAFF}]/u, 'quedaron emojis');
    // Lo que sí debe decirse, se dice con palabras.
    assert.match(clean, /implica/, 'la flecha debe convertirse en una palabra');
    assert.match(clean, /artículo 11/, 'las abreviaturas deben expandirse');
    assert.match(clean, /sanción/, 'no debe perder el contenido');
    assert.doesNotMatch(clean, /a\.b|c\.com/, 'un correo no debe leerse letra por letra');
    const parts = mod.speechParts(clean);
    assert.ok(parts.length >= 1, 'el texto limpio debe poder dividirse para la voz');
    assert.ok(parts.every((part) => part.text.length > 0), 'ningún fragmento puede quedar vacío');
});
test('Hermes no numera apartados ni menciona al profesor', async () => {
    // La tutoría no debe anteponer «Apartado 2»: el estudiante lo escuchaba como
    // «punto dos» y no forma parte del contenido del documento.
    const tutor = fs.readFileSync(path.join(webSrc, 'pages', 'HermesTutor.tsx'), 'utf8');
    assert.doesNotMatch(tutor, /`Apartado \$\{section\.position \+ 1\}: /, 'la voz no debe anunciar «Apartado 2» ni «punto dos»');
    // El limpiador del servidor también cubre las explicaciones que ya estaban
    // guardadas antes de esta corrección.
    const mod = await import(pathToFileURL(path.join(apiRoot, 'src', 'modules', 'hermes', 'questions.ts')).href);
    const clean = mod.cleanTutorText('Como vimos en el punto dos, el profesor señala que la universidad exige repasar el curso. ' +
        'La profesora añade que 2.1 Requisitos: capacidad e imputabilidad.');
    assert.doesNotMatch(clean, /\bpunto dos\b/i, 'quedó la numeración hablada «punto dos»');
    assert.doesNotMatch(clean, /\bprofesor(?:a)?\b|\bdocente\b|\bmaestr[oa]\b/i, 'quedó una mención al profesor');
    assert.doesNotMatch(clean, /\buniversidad\b|\bfacultad\b|\bcurso\b/i, 'quedó una mención académica');
    assert.doesNotMatch(clean, /2\.1/, 'quedó la numeración «2.1»');
    assert.match(clean, /capacidad e imputabilidad/, 'no debe borrar el contenido real');
    assert.match(clean, /texto|institución|documento/i, 'las menciones deben sustituirse, no romper la frase');
    // La síntesis conserva la prosodia: no recorta silencios ni reutiliza audio
    // grabado con la receta anterior, que sonaba entrecortada.
    const tts = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'modules', 'hermes', 'tts.ts'), 'utf8');
    assert.match(tts, /const REMOVE_SILENCE = false/, 'no se deben recortar los silencios naturales');
    assert.match(tts, /VOICE_RECIPE/, 'la caché debe invalidarse cuando cambia la receta de voz');
});
//# sourceMappingURL=voice-identity.test.js.map