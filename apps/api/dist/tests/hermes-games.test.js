/** Pruebas de codificación, análisis reutilizable y juegos de Hermes. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..', '..');
function runProbe(name) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-hermes-juegos-'));
    const env = {
        ...process.env,
        DATABASE_PATH: path.join(temp, 'prueba.db'),
        DATA_DIR: path.join(temp, 'data'),
        BACKUP_DIR: path.join(temp, 'backups'),
        EMBEDDING_MODEL: '',
        AI_PROVIDER: 'none',
        AI_MODEL: '',
        AI_FALLBACK_PROVIDER: 'none',
        AI_FALLBACK_MODEL: '',
        AI_WEB_RESEARCH: 'false',
    };
    const result = spawnSync(process.execPath, ['--import', 'tsx', path.join(here, name)], {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        timeout: 120_000,
    });
    assert.equal(result.status, 0, `${name} falló:\n${result.stdout}\n${result.stderr}`);
    const line = result.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
    assert.ok(line, `${name} no produjo salida`);
    return JSON.parse(line);
}
test('los nombres dañados se reparan y los juegos usan el contenido real', () => {
    const out = runProbe('hermes-games-probe.ts');
    assert.equal(out.ok, true);
    assert.ok(out.concepts >= 4, 'el análisis debe extraer conceptos del documento');
    assert.ok(out.outlineChildren >= 2, 'el esquema debe tener ramas reales');
    assert.ok(out.games >= 4, 'las partidas se guardan en el historial del usuario');
    assert.equal(out.cacheReused, true, 'el segundo acceso reutiliza el análisis guardado');
});
//# sourceMappingURL=hermes-games.test.js.map