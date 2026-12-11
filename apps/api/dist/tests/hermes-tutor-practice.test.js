/** El paso «Aplicación práctica» de la tutoría de Hermes debe ser aceptado. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..', '..');
test('la tutoría acepta el paso practice y mantiene check', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-hermes-practica-'));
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
    const result = spawnSync(process.execPath, ['--import', 'tsx', path.join(here, 'hermes-tutor-practice-probe.ts')], {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        timeout: 120_000,
    });
    assert.equal(result.status, 0, `hermes-tutor-practice-probe.ts falló:\n${result.stdout}\n${result.stderr}`);
    const line = result.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
    assert.ok(line, 'el probe no produjo salida');
    const out = JSON.parse(line);
    assert.equal(out.ok, true);
    assert.equal(out.invalidRejected, true);
});
//# sourceMappingURL=hermes-tutor-practice.test.js.map