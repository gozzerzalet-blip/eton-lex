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
import { fileURLToPath } from 'node:url';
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
        HERMES_TTS_PROVIDER: '',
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
    const out = readStatus({});
    assert.equal(out.status.exactVoice, false);
    assert.equal(out.status.cloned, false);
    assert.equal(out.status.sampleAvailable, true);
    assert.match(out.status.reason, /no hay proveedor|no se está usando/i);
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
//# sourceMappingURL=voice-identity.test.js.map