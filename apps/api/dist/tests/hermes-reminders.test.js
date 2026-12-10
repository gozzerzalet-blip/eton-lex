/** Verifica el recordatorio diario de Hermes y su deduplicación por día. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..', '..');
test('el recordatorio diario de Hermes se guarda, se prueba y no se duplica', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-hermes-recordatorios-'));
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
        VAPID_SUBJECT: 'mailto:prueba@etonlex.pe',
    };
    const result = spawnSync(process.execPath, ['--import', 'tsx', path.join(here, 'hermes-reminders-probe.ts')], {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        timeout: 120_000,
    });
    assert.equal(result.status, 0, `hermes-reminders-probe.ts falló:\n${result.stdout}\n${result.stderr}`);
    const line = result.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
    assert.ok(line, 'el probe no produjo salida');
    const out = JSON.parse(line);
    assert.equal(out.ok, true);
    assert.equal(out.devices, 1);
    assert.equal(out.deduplicated, true);
});
//# sourceMappingURL=hermes-reminders.test.js.map