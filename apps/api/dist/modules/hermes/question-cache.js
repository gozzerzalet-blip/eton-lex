/**
 * Caché compartida de las respuestas del modelo para las preguntas de Hermes.
 *
 * El plan gratuito de Pollinations permite una respuesta cada 45 segundos por
 * IP; con varios estudiantes, el mismo apartado se regeneraba una y otra vez y
 * acababa mostrándose el respaldo local. Aquí se guarda la respuesta cruda del
 * modelo (JSON) asociada al contenido exacto que la produjo:
 *
 *  - sobrevive a reinicios del contenedor;
 *  - se comparte entre sesiones y usuarios con el mismo material;
 *  - no guarda identificadores personales, solo un hash del contenido;
 *  - se invalida sola cuando cambia el proveedor, el modelo o la versión.
 *
 * Nunca se cachea una respuesta vacía ni un fallo: si el modelo no respondió,
 * el siguiente intento vuelve a llamarlo.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
/** Subir este número invalida toda la caché anterior. */
const CACHE_VERSION = 1;
const MAX_ENTRIES = 600;
/** Serialización estable: el orden de las claves no cambia la huella. */
function stableSerialize(value) {
    if (value === null || typeof value !== 'object')
        return JSON.stringify(value) ?? 'null';
    if (Array.isArray(value))
        return `[${value.map(stableSerialize).join(',')}]`;
    const record = value;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`;
}
/**
 * Huella de una generación. Incluye el modelo y la temperatura porque el mismo
 * texto puede producir preguntas distintas con otra configuración.
 */
export function questionCacheKey(kind, payload) {
    const identity = [
        kind,
        `v${CACHE_VERSION}`,
        config.ai.provider,
        config.ai.model,
        String(config.ai.temperature),
    ].join('|');
    return crypto
        .createHash('sha256')
        .update(identity)
        .update('\u0000')
        .update(stableSerialize(payload))
        .digest('hex');
}
export function readQuestionCache(key) {
    try {
        const row = db
            .prepare('SELECT payload_json FROM hermes_question_cache WHERE cache_key = ?')
            .get(key);
        if (!row?.payload_json)
            return null;
        db.prepare(`UPDATE hermes_question_cache
          SET hits = hits + 1, updated_at = datetime('now')
        WHERE cache_key = ?`).run(key);
        return row.payload_json;
    }
    catch {
        // Una caché rota nunca debe impedir que Hermes pregunte.
        return null;
    }
}
export function writeQuestionCache(key, value) {
    const text = value?.trim();
    if (!text)
        return;
    try {
        db.prepare(`INSERT INTO hermes_question_cache (cache_key, payload_json, hits)
       VALUES (?, ?, 0)
       ON CONFLICT(cache_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = datetime('now')`).run(key, text);
        // Se conservan las entradas más recientes para que la base no crezca sin fin.
        db.prepare(`DELETE FROM hermes_question_cache
        WHERE cache_key IN (
          SELECT cache_key FROM hermes_question_cache
           ORDER BY updated_at DESC, created_at DESC
           LIMIT -1 OFFSET ?
        )`).run(MAX_ENTRIES);
    }
    catch (err) {
        console.warn('[hermes] no se pudo guardar la caché de preguntas:', err.message);
    }
}
/** Solo para pruebas y mantenimiento. */
export function clearQuestionCache() {
    try {
        db.prepare('DELETE FROM hermes_question_cache').run();
    }
    catch {
        /* sin tabla todavía: nada que borrar */
    }
}
//# sourceMappingURL=question-cache.js.map