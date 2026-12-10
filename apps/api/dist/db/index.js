import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { repairMojibake } from '../lib/filenames.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.dirname(config.paths.db), { recursive: true });
export const db = new DatabaseSync(config.paths.db);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
export function migrate() {
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    // Las bases creadas antes de la identidad pública no tienen estas columnas.
    // Deben agregarse antes de ejecutar el esquema, porque éste crea índices
    // sobre username/public_id y fallaría en una tabla users antigua.
    const legacyUserTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
    if (legacyUserTable) {
        const existing = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
        // Se agregan todas las columnas que el esquema indexa o que el código usa.
        // Un subconjunto hacía fallar `db.exec(schema)` en bases muy antiguas con
        // índices sobre `university` u otras columnas de identidad.
        const essential = [
            ['avatar_url', 'TEXT'],
            ['university', 'TEXT'],
            ['university_id', 'TEXT'],
            ['campus_id', 'TEXT'],
            ['university_type', 'TEXT'],
            ['iq', 'INTEGER'],
            ['faculty', 'TEXT'],
            ['career', 'TEXT'],
            ['country', "TEXT DEFAULT 'Perú'"],
            ['city', 'TEXT'],
            ['cycle', 'TEXT'],
            ['bio', 'TEXT'],
            ['cover_url', 'TEXT'],
            ['username', 'TEXT'],
            ['public_id', 'TEXT'],
            ['links', "TEXT NOT NULL DEFAULT '[]'"],
            ['privacy_fields', "TEXT NOT NULL DEFAULT '{}'"],
            ['bubble_colors', "TEXT NOT NULL DEFAULT '{}'"],
            ['role', "TEXT NOT NULL DEFAULT 'student'"],
            ['email_verified', 'INTEGER NOT NULL DEFAULT 0'],
            ['privacy', 'TEXT NOT NULL DEFAULT \'{"profile":"community","activity":"friends"}\''],
            ['theme', "TEXT NOT NULL DEFAULT 'light'"],
            ['onboarded', 'INTEGER NOT NULL DEFAULT 0'],
            ['created_at', 'TEXT'],
            ['updated_at', 'TEXT'],
            ['last_seen_at', 'TEXT'],
        ];
        for (const [name, ddl] of essential) {
            if (!existing.has(name))
                db.exec(`ALTER TABLE users ADD COLUMN ${name} ${ddl}`);
        }
    }
    // Fase 2: la primera definición del índice FTS de fragmentos declaraba
    // `chunk_id` como UNINDEXED, lo que impedía limpiarlo al borrar un documento
    // en cascada. Si se detecta, se retira para que el esquema actual lo recree.
    const ftsDefinition = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'document_chunks_fts'").get();
    if (ftsDefinition?.sql?.includes('UNINDEXED')) {
        db.exec(`
      DROP TRIGGER IF EXISTS document_chunks_ai;
      DROP TRIGGER IF EXISTS document_chunks_ad;
      DROP TRIGGER IF EXISTS document_chunks_au;
      DROP TABLE IF EXISTS document_chunks_fts;
    `);
    }
    db.exec(schema);
    // Los estudiantes que ya tienen material en Hermes reciben el recordatorio
    // diario desde el primer despliegue. Si lo desactivan, la preferencia se
    // conserva: INSERT OR IGNORE nunca pisa una decisión existente.
    db.exec(`
    INSERT OR IGNORE INTO hermes_reminders (user_id, enabled, hour, minute, timezone)
    SELECT DISTINCT user_id, 1, 20, 0, 'America/Lima'
      FROM ai_documents
     WHERE conversation_id IS NULL
       AND extracted IS NOT NULL AND LENGTH(TRIM(extracted)) > 0
  `);
    // Reconstrucción idempotente del índice: si una versión anterior dejó menos
    // filas que fragmentos, se insertan solo los que faltan.
    const chunkCount = db.prepare('SELECT COUNT(*) AS n FROM document_chunks').get().n;
    const ftsCount = db.prepare('SELECT COUNT(*) AS n FROM document_chunks_fts').get().n;
    if (ftsCount < chunkCount) {
        db.exec(`
      INSERT INTO document_chunks_fts(rowid, chunk_id, label, text)
      SELECT rowid, id, label, text FROM document_chunks
      WHERE rowid NOT IN (SELECT rowid FROM document_chunks_fts)
    `);
    }
    // Migraciones incrementales para bases de datos creadas antes de que el
    // articulado incorporara la estructura jerárquica y el estado por artículo.
    const articleColumns = new Set(db.prepare('PRAGMA table_info(articles)').all().map((c) => c.name));
    const additions = [
        ['book', 'TEXT'],
        ['section', 'TEXT'],
        ['title', 'TEXT'],
        ['chapter', 'TEXT'],
        ['status', "TEXT NOT NULL DEFAULT 'vigente'"],
        ['provenance', 'TEXT'],
    ];
    for (const [name, ddl] of additions) {
        if (!articleColumns.has(name))
            db.exec(`ALTER TABLE articles ADD COLUMN ${name} ${ddl}`);
    }
    const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
    const userAdditions = [
        ['university_id', 'TEXT'],
        ['campus_id', 'TEXT'],
        ['iq', 'INTEGER'],
        ['faculty', 'TEXT'],
        ['career', 'TEXT'],
        ['cover_url', 'TEXT'],
        ['username', 'TEXT'],
        ['public_id', 'TEXT'],
        ["links", "TEXT NOT NULL DEFAULT '[]'"],
        ["privacy_fields", "TEXT NOT NULL DEFAULT '{}'"],
        ["bubble_colors", "TEXT NOT NULL DEFAULT '{}'"],
        ['email_verified', 'INTEGER NOT NULL DEFAULT 0'],
    ];
    for (const [name, ddl] of userAdditions) {
        if (!userColumns.has(name))
            db.exec(`ALTER TABLE users ADD COLUMN ${name} ${ddl}`);
    }
    // Identidad pública estable para cuentas creadas antes de esta migración.
    db.exec(`
    UPDATE users
    SET public_id = COALESCE(public_id, UPPER(SUBSTR(id, 1, 8)))
    WHERE public_id IS NULL OR public_id = '';
    UPDATE users
    SET username = COALESCE(username, 'estudiante-' || SUBSTR(id, 1, 8))
    WHERE username IS NULL OR username = '';
  `);
    try {
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(username)');
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_id_unique ON users(public_id)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_users_university_id ON users(university_id)');
    }
    catch { /* índices parciales ya presentes */ }
    const memberColumns = new Set(db.prepare('PRAGMA table_info(conversation_members)').all().map((c) => c.name));
    if (!memberColumns.has('pinned'))
        db.exec('ALTER TABLE conversation_members ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
    if (!memberColumns.has('archived'))
        db.exec('ALTER TABLE conversation_members ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    if (!memberColumns.has('muted'))
        db.exec('ALTER TABLE conversation_members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0');
    const messageColumns = new Set(db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name));
    if (!messageColumns.has('sticker_pack'))
        db.exec('ALTER TABLE messages ADD COLUMN sticker_pack TEXT');
    if (!messageColumns.has('one_time'))
        db.exec('ALTER TABLE messages ADD COLUMN one_time INTEGER NOT NULL DEFAULT 0');
    if (!messageColumns.has('viewed_at'))
        db.exec('ALTER TABLE messages ADD COLUMN viewed_at TEXT');
    // Tutoría por etapas: entender → lenguaje jurídico → comprobar → recordar.
    // Las columnas nuevas conservan el material ya generado para reanudar la
    // clase exactamente donde se quedó, sin volver a llamar al modelo.
    const tutorColumns = new Set(db.prepare('PRAGMA table_info(hermes_tutor_sections)').all().map((c) => c.name));
    const tutorAdditions = [
        ['stage', "TEXT NOT NULL DEFAULT 'simple'"],
        ['simple_explanation', 'TEXT'],
        ['legal_explanation', 'TEXT'],
        ['check_questions_json', "TEXT NOT NULL DEFAULT '[]'"],
        ['check_index', 'INTEGER NOT NULL DEFAULT 0'],
        ['check_attempts', 'INTEGER NOT NULL DEFAULT 0'],
        ['keywords_json', "TEXT NOT NULL DEFAULT '[]'"],
        ['memory_tip', 'TEXT'],
        ['practice_explanation', 'TEXT'],
    ];
    for (const [name, ddl] of tutorAdditions) {
        if (!tutorColumns.has(name))
            db.exec(`ALTER TABLE hermes_tutor_sections ADD COLUMN ${name} ${ddl}`);
    }
    // Los documentos pueden pertenecer a un curso. Las bases antiguas no tenían
    // esa columna; se agrega sin mover ni borrar ningún archivo existente.
    const documentColumns = new Set(db.prepare('PRAGMA table_info(ai_documents)').all().map((c) => c.name));
    if (!documentColumns.has('course_id')) {
        db.exec('ALTER TABLE ai_documents ADD COLUMN course_id TEXT REFERENCES ai_courses(id) ON DELETE SET NULL');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_ai_documents_course ON ai_documents(course_id)');
    // Las secciones creadas antes de esta etapa guardaban una sola explicación y
    // una sola pregunta. Se reutilizan como primera etapa para no perder avance.
    db.exec(`
    UPDATE hermes_tutor_sections
    SET simple_explanation = COALESCE(simple_explanation, last_explanation)
    WHERE simple_explanation IS NULL AND last_explanation IS NOT NULL
  `);
    const legacyTutor = db
        .prepare(`SELECT id, last_question, check_questions_json FROM hermes_tutor_sections
       WHERE check_questions_json = '[]' AND last_question IS NOT NULL AND last_question != ''`)
        .all();
    const setTutorQuestion = db.prepare('UPDATE hermes_tutor_sections SET check_questions_json = ? WHERE id = ?');
    for (const row of legacyTutor)
        setTutorQuestion.run(JSON.stringify([row.last_question]), row.id);
    const sourceColumns = new Set(db.prepare('PRAGMA table_info(sources)').all().map((c) => c.name));
    if (!sourceColumns.has('last_error'))
        db.exec('ALTER TABLE sources ADD COLUMN last_error TEXT');
    // Las fuentes internacionales pasaron a ser todas en español. Los titulares
    // anteriores venían de fuentes en inglés: se retiran una sola vez y la ingesta
    // siguiente los repuebla con las fuentes hispanohablantes.
    db.exec("CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    const metaColumns = new Set(db.prepare('PRAGMA table_info(schema_meta)').all().map((column) => column.name));
    if (!metaColumns.has('value'))
        db.exec('ALTER TABLE schema_meta ADD COLUMN value TEXT');
    if (!db.prepare("SELECT 1 FROM schema_meta WHERE key = 'news_sources_spanish'").get()) {
        db.exec("DELETE FROM news WHERE scope = 'internacional'");
        db.prepare("INSERT INTO schema_meta (key) VALUES ('news_sources_spanish')").run();
    }
    // La voz de Hermes pasó a tono y velocidad neutros (1.00) para sonar natural.
    // Solo se ajustan los perfiles que nunca eligieron una voz propia.
    if (!db.prepare("SELECT 1 FROM schema_meta WHERE key = 'hermes_voice_natural'").get()) {
        db.exec(`
      UPDATE hermes_profiles
      SET voice_rate = 1, voice_pitch = 1
      WHERE voice_uri IS NULL AND voice_rate = 0.98 AND voice_pitch = 0.9
    `);
        db.prepare("INSERT INTO schema_meta (key) VALUES ('hermes_voice_natural')").run();
    }
    // Nombres guardados antes de corregir la codificación de subida. Solo se
    // actualiza el nombre visible; la ruta física aleatoria no cambia.
    const fixNames = (table, column) => {
        const rows = db.prepare(`SELECT rowid AS rid, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`).all();
        const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
        for (const row of rows) {
            const fixed = repairMojibake(row.value);
            if (fixed !== row.value)
                update.run(fixed, row.rid);
        }
    };
    try {
        fixNames('ai_documents', 'name');
        fixNames('ai_courses', 'name');
        fixNames('document_chunks', 'label');
        fixNames('hermes_exams', 'title');
        fixNames('hermes_tutor_sections', 'title');
        fixNames('users', 'name');
    }
    catch (err) {
        console.warn('[db] no se pudieron reparar nombres con codificación antigua:', err.message);
    }
}
export const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
export const uuid = () => crypto.randomUUID();
/** Transacción explícita (node:sqlite no incluye helper). */
export function tx(fn) {
    db.exec('BEGIN');
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    }
    catch (err) {
        try {
            db.exec('ROLLBACK');
        }
        catch { /* sin transacción activa */ }
        throw err;
    }
}
export function logAudit(userId, action, meta, ip) {
    db.prepare('INSERT INTO audit_log (id, user_id, action, meta, ip) VALUES (?, ?, ?, ?, ?)').run(uuid(), userId, action, JSON.stringify(meta ?? {}), ip ?? null);
}
migrate();
//# sourceMappingURL=index.js.map