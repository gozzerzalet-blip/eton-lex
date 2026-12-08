/**
 * Análisis reutilizable de un documento.
 *
 * Una sola llamada al modelo (o un generador extractivo si no hay IA) produce:
 *  - conceptos clave con su definición y la cita literal del documento;
 *  - un esquema jerárquico con títulos y páginas reales.
 *
 * El resultado se guarda en `hermes_document_analyses` y se reutiliza en
 * «Jugando con Hermes», «Esquema jerárquico» y el perfil. Nunca se vuelve a
 * procesar el mismo archivo salvo que cambie su texto.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { streamChat, type ChatMessage } from '../ai/providers.js';
import {
  bestQuote,
  contentTerms,
  fold,
  parseJsonObject,
  quote,
  splitSentences,
  type HermesChunk,
} from './grounding.js';
import { badRequest, notFound } from '../../lib/http.js';

export type ConceptCard = {
  id: string;
  term: string;
  definition: string;
  category: string;
  page: number | null;
  quote: string;
};

export type OutlineNode = {
  id: string;
  title: string;
  summary: string;
  page: number | null;
  children: OutlineNode[];
};

export type DocAnalysis = {
  documentId: string;
  documentName: string;
  concepts: ConceptCard[];
  outline: OutlineNode;
  generatedBy: 'ai' | 'fallback';
  updatedAt: string;
};

export type LoadedDocument = {
  id: string;
  name: string;
  pages: number | null;
  text: string;
  chunks: HermesChunk[];
};

const AI_TIMEOUT_MS = 70_000;
const builds = new Map<string, Promise<DocAnalysis>>();

export function loadDocument(userId: string, documentId: string): LoadedDocument {
  const doc = db
    .prepare('SELECT id, name, pages, extracted FROM ai_documents WHERE id = ? AND user_id = ?')
    .get(documentId, userId) as
    | { id: string; name: string; pages: number | null; extracted: string | null }
    | undefined;
  if (!doc) throw notFound('Documento no encontrado o no te pertenece.');
  const text = String(doc.extracted ?? '').trim();
  if (!text) {
    throw badRequest('Este archivo no tiene texto legible. Hermes no puede analizarlo sin inventar su contenido.');
  }
  const rows = db
    .prepare(
      `SELECT id, chunk_index AS chunkIndex, page, section, char_offset AS charOffset, text, label
         FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index`,
    )
    .all(documentId, userId) as any[];
  const chunks: HermesChunk[] = rows.length
    ? (rows as HermesChunk[])
    : [{
        id: `single-${documentId}`,
        chunkIndex: 0,
        page: null,
        section: null,
        charOffset: 0,
        text,
        label: doc.name,
      }];
  return { id: doc.id, name: doc.name, pages: doc.pages, text, chunks };
}

function contentHash(doc: LoadedDocument): string {
  return crypto
    .createHash('sha1')
    .update(`${doc.name}\n${doc.chunks.length}\n${doc.text.slice(0, 200_000)}`)
    .digest('hex');
}

const compact = (value: string) => value.replace(/\s+/g, ' ').trim();
const textFold = (doc: LoadedDocument) => fold(doc.text).replace(/\s+/g, ' ');

function literalQuote(doc: LoadedDocument, candidate: string, seed: string): string {
  const clean = compact(candidate);
  if (clean.length >= 12 && clean.length <= 500 && textFold(doc).includes(fold(clean))) {
    return clean;
  }
  return bestQuote(doc.text, seed || clean);
}

/**
 * Los títulos inventados no pasan: al menos la mitad de sus palabras con
 * contenido deben existir en el documento. Así el esquema conserva el texto
 * real y no agrega categorías artificiales.
 */
function titleGrounded(doc: LoadedDocument, title: string): boolean {
  const terms = contentTerms(title).filter((term) => term.length >= 4);
  if (terms.length === 0) return true;
  const haystack = textFold(doc);
  const found = terms.filter((term) => haystack.includes(fold(term).slice(0, 12)));
  return found.length / terms.length >= 0.5;
}

// ── Generación extractiva (sin IA) ─────────────────────────────

function conceptFromPair(term: string, sentence: string, category: string, page: number | null): ConceptCard | null {
  const cleanTerm = compact(term).replace(/^[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]+/, '').replace(/[.:;,]+$/, '');
  if (!cleanTerm || cleanTerm.length < 3 || cleanTerm.length > 76) return null;
  if (cleanTerm.split(/\s+/).length > 8) return null;
  if (sentence.length < 30) return null;
  return {
    id: '',
    term: cleanTerm,
    definition: quote(sentence, 320),
    category,
    page,
    quote: quote(sentence, 360),
  };
}

export function extractFallbackConcepts(doc: LoadedDocument): ConceptCard[] {
  const cards: ConceptCard[] = [];
  const push = (card: ConceptCard | null) => {
    if (!card) return;
    const key = fold(card.term);
    if (cards.some((existing) => fold(existing.term) === key)) return;
    cards.push(card);
  };

  const definitionPattern = /^([^.!?]{3,80}?)\s+(?:es|son|se define como|se entiende como|consiste en|comprende|implica|abarca)\s+(.{20,300}[.!?])$/i;
  for (const chunk of doc.chunks) {
    for (const sentence of splitSentences(chunk.text)) {
      const match = sentence.match(definitionPattern);
      if (!match) continue;
      const term = match[1].replace(/^(?:el|la|los|las|un|una|unos|unas)\s+/i, '').trim();
      push(conceptFromPair(term, sentence, chunk.section ?? 'Conceptos', chunk.page));
    }
  }

  // Títulos y secciones reales del documento como conceptos verificables.
  for (const chunk of doc.chunks) {
    const title = compact(chunk.section ?? '');
    if (title.length < 4 || title.length > 76) continue;
    push({
      id: '',
      term: title,
      definition: bestQuote(chunk.text, title),
      category: 'Estructura del documento',
      page: chunk.page,
      quote: bestQuote(chunk.text, title),
    });
  }

  // Si aún faltan conceptos, se usan términos frecuentes con su cita literal.
  if (cards.length < 6) {
    const freq = new Map<string, { count: number; display: string; chunk: HermesChunk }>();
    for (const chunk of doc.chunks) {
      for (const term of contentTerms(chunk.text)) {
        if (term.length < 5) continue;
        const key = fold(term);
        const item = freq.get(key);
        if (item) item.count += 1;
        else freq.set(key, { count: 1, display: term, chunk });
      }
    }
    for (const item of [...freq.values()].sort((a, b) => b.count - a.count)) {
      if (cards.length >= 12) break;
      const sentence = bestQuote(item.chunk.text, item.display);
      push({
        id: '',
        term: item.display.charAt(0).toUpperCase() + item.display.slice(1),
        definition: sentence,
        category: item.chunk.section ?? 'Ideas clave',
        page: item.chunk.page,
        quote: sentence,
      });
    }
  }

  return cards.slice(0, 20).map((card, index) => ({ ...card, id: `c${index + 1}` }));
}

function fallbackOutline(doc: LoadedDocument, concepts: ConceptCard[]): OutlineNode {
  const groups = new Map<string, { page: number | null; chunks: HermesChunk[] }>();
  for (const chunk of doc.chunks) {
    const key = compact(chunk.section ?? '') || `Parte ${Math.floor(chunk.chunkIndex / 3) + 1}`;
    const group = groups.get(key) ?? { page: chunk.page, chunks: [] };
    group.chunks.push(chunk);
    groups.set(key, group);
  }

  let counter = 0;
  const nodeId = () => `o${(counter += 1)}`;
  const children: OutlineNode[] = [];
  for (const [title, group] of [...groups.entries()].slice(0, 14)) {
    const related = concepts.filter((concept) =>
      group.chunks.some((chunk) => chunk.page === concept.page),
    ).slice(0, 5);
    children.push({
      id: nodeId(),
      title: title.length > 90 ? `${title.slice(0, 88)}…` : title,
      summary: bestQuote(group.chunks.map((chunk) => chunk.text).join(' '), title),
      page: group.page,
      children: related.map((concept) => ({
        id: nodeId(),
        title: concept.term,
        summary: concept.definition,
        page: concept.page,
        children: [],
      })),
    });
  }

  return {
    id: nodeId(),
    title: doc.name.replace(/\.(pdf|docx?|txt|md)$/i, ''),
    summary: bestQuote(doc.text, doc.name),
    page: null,
    children,
  };
}

// ── Generación con IA ──────────────────────────────────────────

function sourceForModel(doc: LoadedDocument): string {
  const budget = Math.max(1200, Math.min(2600, Math.floor(18_000 / Math.max(doc.chunks.length, 1))));
  return doc.chunks
    .slice(0, 30)
    .map((chunk) => {
      const where = [chunk.page ? `página ${chunk.page}` : 'sin página', chunk.section || null]
        .filter(Boolean)
        .join(', ');
      return `[${chunk.chunkIndex + 1}] (${where})\n${quote(chunk.text, budget)}`;
    })
    .join('\n\n');
}

function normalizeConcepts(raw: unknown, doc: LoadedDocument): ConceptCard[] {
  if (!Array.isArray(raw)) return [];
  const out: ConceptCard[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, unknown>;
    const term = compact(String(value.term ?? ''));
    const definition = compact(String(value.definition ?? ''));
    if (term.length < 3 || term.length > 80 || definition.length < 20) continue;
    if (!titleGrounded(doc, term)) continue;
    const key = fold(term);
    if (seen.has(key)) continue;
    seen.add(key);
    const pageNumber = Number(value.page);
    const page = Number.isFinite(pageNumber) && pageNumber > 0 && pageNumber <= (doc.pages ?? 9999)
      ? Math.floor(pageNumber)
      : null;
    const category = compact(String(value.category ?? 'Conceptos')).slice(0, 60) || 'Conceptos';
    const quoteText = literalQuote(doc, String(value.quote ?? ''), term);
    out.push({
      id: `c${out.length + 1}`,
      term,
      definition: quote(definition, 340),
      category,
      page,
      quote: quoteText,
    });
    if (out.length >= 24) break;
  }
  return out;
}

function normalizeOutline(raw: unknown, doc: LoadedDocument, concepts: ConceptCard[]): OutlineNode | null {
  if (!raw || typeof raw !== 'object') return null;
  let counter = 0;
  let nodes = 0;
  const nodeId = () => `o${(counter += 1)}`;

  const walk = (value: unknown, depth: number): OutlineNode | null => {
    if (!value || typeof value !== 'object' || depth > 3 || nodes >= 60) return null;
    const item = value as Record<string, unknown>;
    const title = compact(String(item.title ?? ''));
    if (title.length < 3 || title.length > 110) return null;
    if (depth > 0 && !titleGrounded(doc, title)) return null;
    nodes += 1;
    const pageNumber = Number(item.page);
    const page = Number.isFinite(pageNumber) && pageNumber > 0 && pageNumber <= (doc.pages ?? 9999)
      ? Math.floor(pageNumber)
      : null;
    const childValues = Array.isArray(item.children) ? item.children : [];
    const children = childValues
      .slice(0, 8)
      .map((child) => walk(child, depth + 1))
      .filter((child): child is OutlineNode => child !== null);
    const summary = compact(String(item.summary ?? '')).slice(0, 320);
    return {
      id: nodeId(),
      title,
      summary: summary || (depth === 0 ? bestQuote(doc.text, doc.name) : ''),
      page,
      children,
    };
  };

  const root = walk(raw, 0);
  if (!root || root.children.length < 2) return null;

  // Un esquema sin ideas de apoyo se completa con los conceptos reales.
  if (root.children.every((child) => child.children.length === 0)) {
    for (const child of root.children.slice(0, 8)) {
      child.children = concepts.slice(0, 3).map((concept) => ({
        id: nodeId(),
        title: concept.term,
        summary: concept.definition,
        page: concept.page,
        children: [],
      }));
    }
  }
  return root;
}

async function askAnalysis(doc: LoadedDocument): Promise<{ concepts: ConceptCard[]; outline: OutlineNode | null }> {
  if (!config.ai.configured) return { concepts: [], outline: null };
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        'Eres Hermes, analista académico de Derecho. Trabajas SOLO con el texto entregado. ' +
        'Nunca inventes conceptos, artículos, sentencias ni títulos que no estén en el documento. ' +
        'Devuelves únicamente JSON válido, sin markdown ni comentarios.',
    },
    {
      role: 'user',
      content: [
        `DOCUMENTO: ${doc.name}`,
        sourceForModel(doc),
        '',
        'TAREA:',
        '1. Extrae entre 8 y 20 conceptos importantes que aparezcan realmente en el texto. Para cada uno:',
        '   term (2 a 6 palabras, tal como aparece), definition (explicación sencilla de 10 a 40 palabras, fiel al texto),',
        '   category (tema al que pertenece), page (número de página si consta) y quote (fragmento literal de 10 a 50 palabras).',
        '2. Construye un esquema jerárquico con el tema principal, sus temas y subtemas reales, en el orden del documento.',
        '   Cada nodo lleva title, summary, page y children (máximo 3 niveles). No agregues categorías artificiales.',
        '',
        'FORMATO EXACTO:',
        '{"concepts":[{"term":"...","definition":"...","category":"...","page":1,"quote":"..."}],',
        ' "outline":{"title":"...","summary":"...","page":null,"children":[{"title":"...","summary":"...","page":1,"children":[]}]}}',
      ].join('\n'),
    },
  ];
  let raw = '';
  for await (const delta of streamChat(messages, AbortSignal.timeout(AI_TIMEOUT_MS))) raw += delta;
  const parsed = parseJsonObject(raw);
  if (!parsed) return { concepts: [], outline: null };
  const concepts = normalizeConcepts(parsed.concepts, doc);
  return {
    concepts,
    outline: normalizeOutline(parsed.outline, doc, concepts),
  };
}

// ── Entrada pública ────────────────────────────────────────────

function cachedAnalysis(userId: string, documentId: string, hash: string): DocAnalysis | null {
  const row = db
    .prepare('SELECT * FROM hermes_document_analyses WHERE document_id = ? AND user_id = ?')
    .get(documentId, userId) as any;
  if (!row || row.content_hash !== hash) return null;
  try {
    const concepts = JSON.parse(row.concepts_json) as ConceptCard[];
    const outline = JSON.parse(row.outline_json) as OutlineNode;
    if (!Array.isArray(concepts) || concepts.length === 0 || !outline?.title) return null;
    return {
      documentId,
      documentName: String((db.prepare('SELECT name FROM ai_documents WHERE id = ?').get(documentId) as any)?.name ?? ''),
      concepts,
      outline,
      generatedBy: row.generated_by === 'ai' ? 'ai' : 'fallback',
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

function saveAnalysis(userId: string, documentId: string, hash: string, analysis: Omit<DocAnalysis, 'documentId' | 'documentName' | 'updatedAt' | 'generatedBy'>, generatedBy: 'ai' | 'fallback') {
  db.prepare(
    `INSERT INTO hermes_document_analyses
       (document_id, user_id, content_hash, concepts_json, outline_json, generated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(document_id) DO UPDATE SET
       user_id = excluded.user_id,
       content_hash = excluded.content_hash,
       concepts_json = excluded.concepts_json,
       outline_json = excluded.outline_json,
       generated_by = excluded.generated_by,
       updated_at = datetime('now')`,
  ).run(
    documentId,
    userId,
    hash,
    JSON.stringify(analysis.concepts),
    JSON.stringify(analysis.outline),
    generatedBy,
  );
}

export async function getAnalysis(
  userId: string,
  documentId: string,
  options: { force?: boolean } = {},
): Promise<DocAnalysis> {
  const doc = loadDocument(userId, documentId);
  const hash = contentHash(doc);
  if (!options.force) {
    const cached = cachedAnalysis(userId, documentId, hash);
    if (cached) return cached;
  }

  const running = builds.get(documentId);
  if (running) return running;

  const job = (async (): Promise<DocAnalysis> => {
    let generatedBy: 'ai' | 'fallback' = 'fallback';
    let concepts: ConceptCard[] = [];
    let outline: OutlineNode | null = null;

    try {
      const ai = await askAnalysis(doc);
      concepts = ai.concepts;
      outline = ai.outline;
      if (concepts.length >= 4) generatedBy = 'ai';
    } catch (err) {
      console.warn('[hermes] análisis con IA no disponible:', (err as Error).message);
    }

    if (concepts.length < 4) concepts = extractFallbackConcepts(doc);
    if (!outline) outline = fallbackOutline(doc, concepts);
    if (!outline || outline.children.length === 0) outline = fallbackOutline(doc, concepts);

    saveAnalysis(userId, documentId, hash, { concepts, outline }, generatedBy);
    return cachedAnalysis(userId, documentId, hash) ?? {
      documentId,
      documentName: doc.name,
      concepts,
      outline,
      generatedBy,
      updatedAt: new Date().toISOString(),
    };
  })();

  builds.set(documentId, job);
  try {
    return await job;
  } finally {
    builds.delete(documentId);
  }
}
