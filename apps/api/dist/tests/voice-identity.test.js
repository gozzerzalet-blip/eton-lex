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
test('todas las pantallas de Hermes comparten la misma configuración vocal', () => {
    const pages = fs
        .readdirSync(path.join(webSrc, 'pages'))
        .filter((name) => name.startsWith('Hermes') && name.endsWith('.tsx'));
    for (const page of pages) {
        const source = fs.readFileSync(path.join(webSrc, 'pages', page), 'utf8');
        const speaks = /voice\.(speak|listen|stop|pause|resume|repeat)\b/.test(source);
        if (!speaks)
            continue;
        assert.match(source, /useHermesVoice/, `${page} emite audio pero no usa el hook compartido useHermesVoice`);
        assert.doesNotMatch(source, /window\.speechSynthesis/, `${page} llama directamente a speechSynthesis y puede cambiar la voz`);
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
test('cada pantalla con voz explica por qué no suena', () => {
    for (const page of ['HermesChat.tsx', 'HermesTutor.tsx', 'HermesExams.tsx', 'HermesGroups.tsx']) {
        const source = fs.readFileSync(path.join(webSrc, 'pages', page), 'utf8');
        assert.match(source, /voice\.error/, `${page} debe mostrar voice.error para no dejar una respuesta muda sin explicación`);
    }
});
test('la tutoría en vivo separa Comenzar y Continuar, y ambas hablan con la voz compartida', () => {
    const source = fs.readFileSync(path.join(webSrc, 'pages', 'HermesTutor.tsx'), 'utf8');
    assert.match(source, /Comenzar clase/, 'falta el botón «Comenzar clase»');
    assert.match(source, /Continuar clase/, 'falta el botón «Continuar clase»');
    assert.match(source, /startLive\('start'\)/, '«Comenzar clase» debe llamar al modo start');
    assert.match(source, /startLive\('continue'\)/, '«Continuar clase» debe llamar al modo continue');
    // Cada botón dice algo distinto: comenzar reinicia la explicación sencilla;
    // continuar retoma la etapa guardada sin reiniciarla.
    assert.match(source, /mode === 'start' \? 'Empecemos la clase\.' : 'Continuamos donde lo dejamos\.'/, 'cada botón debe hablar con un mensaje propio');
    assert.match(source, /if \(mode === 'start'\)[\s\S]{0,900}explainLive\('simple'/, 'Comenzar debe volver a la explicación sencilla');
    assert.match(source, /const runLive = async/, 'Continuar debe retomar el bucle de la etapa guardada');
    // La voz de la clase sale del mismo perfil que la de las preguntas.
    assert.match(source, /voiceUri: settings\?\.voiceUri \?\? null[\s\S]{0,120}rate: settings\?\.voiceRate \?\? 1/, 'la tutoría debe usar los mismos ajustes vocales del perfil que los exámenes');
    assert.doesNotMatch(source, /window\.speechSynthesis/, 'la tutoría no debe elegir otra voz por su cuenta');
});
test('la voz prepara el turno completo, cachea el audio y limpia el texto antes de hablar', () => {
    const hook = fs.readFileSync(path.join(webSrc, 'lib', 'useHermesVoice.ts'), 'utf8');
    const tutor = fs.readFileSync(path.join(webSrc, 'pages', 'HermesTutor.tsx'), 'utf8');
    const tts = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'modules', 'hermes', 'tts.ts'), 'utf8');
    const routes = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'modules', 'hermes', 'hermes.routes.ts'), 'utf8');
    // El texto se limpia de símbolos y marcas que la voz leería como basura.
    assert.match(hook, /export function normalizeForSpeech/, 'falta la limpieza del texto hablado');
    assert.match(hook, /\\p\{L\}\\p\{N\}/, 'la limpieza debe conservar solo letras, números y puntuación básica');
    assert.match(hook, /jaja\(\?:ja\)\*/, 'las risas de la IA deben eliminarse antes de hablar');
    // El audio se prepara por adelantado y se cachea; nunca se corta el turno.
    assert.match(hook, /tts\/prefetch/, 'el frontend debe poder pedir audio por adelantado');
    assert.match(hook, /export function speechParts/, 'el turno debe dividirse en fragmentos amplios y cacheables');
    assert.match(tts, /tts-cache/, 'el servidor debe guardar el audio sintetizado en disco');
    assert.match(tts, /export function warmVoice/, 'las frases de apertura deben presintetizarse al arrancar');
    assert.match(tts, /const inflight = new Map/, 'dos peticiones de la misma frase deben compartir síntesis');
    assert.match(routes, /'\/tts\/prefetch'/, 'falta el endpoint de prefetch');
    // El watchdog ya no puede cortar una explicación a mitad de reproducción.
    assert.doesNotMatch(tutor, /Math\.max\(45_000, clean\.length \* 220\)/, 'quedó el corte prematuro de la voz');
    assert.match(tutor, /voice\.isActive\(\)/, 'el límite de seguridad debe renovarse mientras Hermes habla');
    assert.match(tutor, /voice\.prefetch\(/, 'la tutoría debe adelantar el audio de lo que dirá');
    // Abrir la página solo calienta audio: generar una explicación ahí reiniciaría
    // la etapa guardada y «Continuar clase» ya no retomaría el progreso.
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