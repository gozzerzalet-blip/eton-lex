/**
 * Cobertura temática de la conversación.
 *
 * Hermes no debe quedarse en la primera pregunta: mientras conversa sobre un
 * documento, va señalando la siguiente idea que aún no se ha tratado hasta
 * recorrer todo el material. Todo se calcula con lo que ya está guardado (los
 * conceptos del análisis y los títulos reales de las secciones), sin llamar al
 * modelo ni volver a procesar el archivo.
 */
import { db } from '../../db/index.js';
import { contentTerms, fold, tokens } from './grounding.js';

export type CoverageStatus = {
  total: number;
  asked: number;
  remaining: number;
  next: string | null;
};

export type NextCoverageQuestion = {
  question: string;
  term: string;
  page: number | null;
  total: number;
  asked: number;
  remaining: number;
};

type Item = {
  key: string;
  term: string;
  page: number | null;
  kind: 'concepto' | 'apartado';
  position: number;
};

const WEAK_TITLE =
  /^(consideraciones generales|introducci[oó]n|conclusiones?|resumen|objetivos?|material de estudio|contenido|bibliograf[ií]a|referencias|anexos?|p[aá]gina \d+|apartado \d+|sesi[oó]n \d+)$/i;

let ready = false;

function ensureTable() {
  if (ready) return;
  try {
    db.exec(
      `CREATE TABLE IF NOT EXISTS hermes_chat_coverage (
         user_id     TEXT NOT NULL,
         document_id TEXT NOT NULL,
         item_key    TEXT NOT NULL,
         term        TEXT NOT NULL,
         asked_at    TEXT NOT NULL DEFAULT (datetime('now')),
         PRIMARY KEY (user_id, document_id, item_key)
       )`,
    );
    ready = true;
  } catch {
    /* si la base todavía no está lista, se reintenta en la siguiente llamada */
  }
}

function storedConcepts(userId: string, documentId: string) {
  const row = db
    .prepare(
      'SELECT concepts_json FROM hermes_document_analyses WHERE document_id = ? AND user_id = ?',
    )
    .get(documentId, userId) as { concepts_json: string } | undefined;
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.concepts_json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item: any) => ({
        term: String(item?.term ?? '').replace(/\s+/g, ' ').trim(),
        page:
          item?.page === null || item?.page === undefined || item?.page === ''
            ? null
            : Number.isFinite(Number(item.page))
              ? Number(item.page)
              : null,
        category: String(item?.category ?? '').replace(/\s+/g, ' ').trim(),
      }))
      .filter((item: { term: string }) => item.term.length >= 4 && item.term.length <= 90);
  } catch {
    return [];
  }
}

/** Construye la lista ordenada de ideas que deben cubrirse. */
function itemsOf(userId: string, documentId: string): Item[] {
  const chunks = db
    .prepare(
      'SELECT chunk_index AS i, page, section, text FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index',
    )
    .all(documentId, userId) as Array<{
    i: number;
    page: number | null;
    section: string | null;
    text: string;
  }>;
  if (chunks.length === 0) return [];

  const foldedChunks = chunks.map((chunk) => fold(chunk.text));
  const positionOf = (term: string): number => {
    const needle = fold(term);
    const hit = foldedChunks.findIndex((text) => text.includes(needle));
    return hit >= 0 ? hit : Number.MAX_SAFE_INTEGER;
  };

  const items: Item[] = [];
  const seen = new Set<string>();
  const coveredSections = new Set<string>();

  for (const concept of storedConcepts(userId, documentId)) {
    const key = `c:${fold(concept.term)}`;
    if (seen.has(key)) continue;
    const position = positionOf(concept.term);
    if (position === Number.MAX_SAFE_INTEGER) continue;
    seen.add(key);
    if (concept.category) coveredSections.add(fold(concept.category));
    items.push({
      key,
      term: concept.term,
      page: concept.page,
      kind: 'concepto',
      position,
    });
  }

  // Apartados reales que ningún concepto del análisis representa todavía.
  const sections = new Map<string, { term: string; page: number | null; at: number }>();
  for (const chunk of chunks) {
    const term = (chunk.section ?? '').replace(/\s+/g, ' ').trim();
    if (term.length < 4 || term.length > 90) continue;
    const key = fold(term);
    if (sections.has(key)) continue;
    sections.set(key, { term, page: chunk.page ?? null, at: chunk.i });
  }
  for (const [key, section] of sections) {
    if (coveredSections.has(key)) continue;
    const itemKey = `s:${key}`;
    if (seen.has(itemKey)) continue;
    seen.add(itemKey);
    items.push({
      key: itemKey,
      term: section.term,
      page: section.page,
      kind: 'apartado',
      position: section.at,
    });
  }

  // Los títulos administrativos se usan solo si no hay nada mejor.
  const meaningful = items.filter((item) => !WEAK_TITLE.test(item.term));
  const list = meaningful.length > 0 ? meaningful : items;
  return list.sort((a, b) => a.position - b.position);
}

export function coverageStatus(userId: string, documentId: string): CoverageStatus {
  ensureTable();
  const items = itemsOf(userId, documentId);
  if (items.length === 0) return { total: 0, asked: 0, remaining: 0, next: null };
  const askedKeys = new Set(
    (
      db
        .prepare('SELECT item_key FROM hermes_chat_coverage WHERE user_id = ? AND document_id = ?')
        .all(userId, documentId) as Array<{ item_key: string }>
    ).map((row) => row.item_key),
  );
  const asked = items.filter((item) => askedKeys.has(item.key)).length;
  const next = items.find((item) => !askedKeys.has(item.key)) ?? null;
  return {
    total: items.length,
    asked,
    remaining: items.length - asked,
    next: next?.term ?? null,
  };
}

/**
 * Devuelve la siguiente pregunta de cobertura y la marca como realizada. Si ya
 * se recorrió todo el documento, devuelve null (no repite preguntas).
 */
export function takeNextCoverageQuestion(userId: string, documentId: string): NextCoverageQuestion | null {
  ensureTable();
  const items = itemsOf(userId, documentId);
  if (items.length === 0) return null;
  const askedKeys = new Set(
    (
      db
        .prepare('SELECT item_key FROM hermes_chat_coverage WHERE user_id = ? AND document_id = ?')
        .all(userId, documentId) as Array<{ item_key: string }>
    ).map((row) => row.item_key),
  );
  const item = items.find((candidate) => !askedKeys.has(candidate.key));
  if (!item) return null;

  db.prepare(
    'INSERT OR IGNORE INTO hermes_chat_coverage (user_id, document_id, item_key, term) VALUES (?, ?, ?, ?)',
  ).run(userId, documentId, item.key, item.term);

  const asked = items.filter((candidate) => askedKeys.has(candidate.key) || candidate.key === item.key).length;
  const question =
    item.kind === 'concepto'
      ? `Para cubrir todo el tema: según el documento, ¿cómo se define «${item.term}» y para qué sirve?`
      : `Para cubrir todo el tema: según el documento, ¿qué se explica en «${item.term}»?`;

  return {
    question,
    term: item.term,
    page: item.page,
    total: items.length,
    asked,
    remaining: items.length - asked,
  };
}

/**
 * Preguntas que se refieren al estudio del material aunque no repitan palabras
 * del documento («resume», «dame un ejemplo», «explícame»). En esos casos no se
 * bloquea nada: el modelo decide con los fragmentos.
 */
const STUDY_INTENT =
  /(resum|de qu[eé] (se )?trata|de qu[eé] va|de qu[eé] habla|expl[ií]c|defin|concepto|signific|diferencia|ejemplo|importancia|caracter|clasific|requisit|elemento|idea principal|puntos importantes|conceptos clave|dame|cu[eé]nt|habl[aá]|ens[eé][nñ]|estudi|practic|repas|aplic|caso|norma|ley|art[ií]culo|penal|delito|derecho|tema|apartado|secci[oó]n|texto|p[aá]gina|autor|fuente)/i;

// Vocabulario por documento: los archivos no cambian una vez procesados, así
// que se guarda en memoria y no se recorre el texto en cada mensaje.
type DocLexicon = {
  signature: string;
  /** Todas las palabras del cuerpo. */
  body: Set<string>;
  /** Título, conceptos del análisis y títulos de apartados: la columna del tema. */
  backbone: Set<string>;
};

const lexiconCache = new Map<string, DocLexicon>();

const stemOf = (token: string) => (token.length > 5 ? token.replace(/(es|s)$/, '') : token);

function addWords(target: Set<string>, text: string | null | undefined) {
  for (const token of tokens(text ?? '')) {
    target.add(token);
    const stem = stemOf(token);
    if (stem !== token) target.add(stem);
  }
}

function lexiconOf(userId: string, documentId: string): DocLexicon {
  const count = db
    .prepare('SELECT COUNT(*) AS c, COALESCE(MAX(chunk_index), -1) AS last FROM document_chunks WHERE document_id = ? AND user_id = ?')
    .get(documentId, userId) as { c: number; last: number };
  const signature = `${count.c}:${count.last}`;
  const cached = lexiconCache.get(`${userId}:${documentId}`);
  if (cached && cached.signature === signature) return cached;

  const body = new Set<string>();
  const rows = db
    .prepare('SELECT text FROM document_chunks WHERE document_id = ? AND user_id = ?')
    .all(documentId, userId) as Array<{ text: string }>;
  for (const row of rows) addWords(body, row.text);

  const backbone = new Set<string>();
  const doc = db
    .prepare('SELECT name FROM ai_documents WHERE id = ? AND user_id = ?')
    .get(documentId, userId) as { name: string } | undefined;
  addWords(backbone, doc?.name);

  const analysis = db
    .prepare('SELECT concepts_json FROM hermes_document_analyses WHERE document_id = ? AND user_id = ?')
    .get(documentId, userId) as { concepts_json: string } | undefined;
  if (analysis) {
    try {
      const concepts = JSON.parse(analysis.concepts_json) as Array<{ term?: string; category?: string }>;
      if (Array.isArray(concepts)) {
        for (const concept of concepts) {
          addWords(backbone, concept?.term);
          addWords(backbone, concept?.category);
        }
      }
    } catch {
      /* un análisis dañado no impide conversar: se usan los apartados */
    }
  }

  const sections = db
    .prepare(
      `SELECT DISTINCT section FROM document_chunks
        WHERE document_id = ? AND user_id = ? AND TRIM(COALESCE(section, '')) <> ''`,
    )
    .all(documentId, userId) as Array<{ section: string }>;
  for (const row of sections) addWords(backbone, row.section);

  // Sin análisis ni apartados, el cuerpo es la única referencia posible.
  if (backbone.size === 0) for (const word of body) backbone.add(word);

  const lexicon = { signature, body, backbone };
  lexiconCache.set(`${userId}:${documentId}`, lexicon);
  return lexicon;
}

/**
 * ¿La pregunta se sale del tema del documento? Se reconduce cuando no toca la
 * columna del tema (título, conceptos, apartados) y tampoco aporta términos
 * propios del cuerpo. Es conservador: ante la duda, deja responder al modelo.
 */
export function isOffTopicQuestion(userId: string, documentId: string, question: string): boolean {
  const terms = contentTerms(question);
  if (terms.length === 0) return false;
  // Una palabra suelta y corta suele ser un seguimiento («¿y eso?»).
  if (terms.length === 1 && terms[0].length < 8) return false;
  if (STUDY_INTENT.test(question)) return false;

  const { body, backbone } = lexiconOf(userId, documentId);
  if (body.size === 0) return false;

  const hits = (set: Set<string>, term: string) => set.has(term) || set.has(stemOf(term));
  if (terms.some((term) => hits(backbone, term))) return false;

  const bodyHits = terms.filter((term) => hits(body, term));
  if (bodyHits.length >= 2) return false;
  if (bodyHits.some((term) => term.length >= 8)) return false;
  return true;
}

