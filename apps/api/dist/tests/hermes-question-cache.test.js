/**
 * La caché de preguntas es lo que permite que la IA siga siendo la fuente
 * principal con un plan gratuito: el mismo contenido se genera una vez y se
 * reutiliza. Estas pruebas comprueban la huella estable y el guardado.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
process.env.AI_PROVIDER = 'none';
process.env.AI_MODEL = '';
process.env.AI_FALLBACK_PROVIDER = 'none';
process.env.AI_FALLBACK_MODEL = '';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eton-question-cache-'));
process.env.DATABASE_PATH = path.join(process.env.DATA_DIR, 'prueba.db');
process.env.BACKUP_DIR = path.join(process.env.DATA_DIR, 'backups');
const { clearQuestionCache, questionCacheKey, readQuestionCache, writeQuestionCache, } = await import('../modules/hermes/question-cache.js');
test('la huella depende del contenido y no del orden de las claves', () => {
    assert.equal(questionCacheKey('tutor', { titulo: 'Libertad sexual', count: 8 }), questionCacheKey('tutor', { count: 8, titulo: 'Libertad sexual' }));
    assert.notEqual(questionCacheKey('tutor', { titulo: 'Libertad sexual' }), questionCacheKey('lesson', { titulo: 'Libertad sexual' }));
    assert.notEqual(questionCacheKey('tutor', { titulo: 'Libertad sexual' }), questionCacheKey('tutor', { titulo: 'Indemnidad sexual' }));
});
test('guarda, recupera y nunca reemplaza una respuesta por una vacía', () => {
    clearQuestionCache();
    const key = questionCacheKey('tutor', { titulo: 'Libertad sexual' });
    assert.equal(readQuestionCache(key), null);
    writeQuestionCache(key, '["¿Qué protege la libertad sexual?"]');
    assert.equal(readQuestionCache(key), '["¿Qué protege la libertad sexual?"]');
    writeQuestionCache(key, '   ');
    assert.equal(readQuestionCache(key), '["¿Qué protege la libertad sexual?"]', 'un fallo vacío no debe borrar lo ya generado');
});
//# sourceMappingURL=hermes-question-cache.test.js.map