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
import { streamChat } from '../ai/providers.js';
import { bestQuote, contentTerms, fold, parseJsonObject, quote, splitSentences, } from './grounding.js';
import { badRequest, notFound } from '../../lib/http.js';
const AI_TIMEOUT_MS = 70_000;
const builds = new Map();
// Subir esta versión invalida los análisis guardados para que se regeneren con
// las reglas nuevas. Sin esto, un documento ya analizado seguiría mostrando
// conceptos defectuosos en los juegos y en el esquema.
const ANALYSIS_VERSION = 4;
// Un concepto nunca empieza con un conector, pronombre, determinante o verbo:
// si empieza así, es un fragmento de oración y no un término del documento.
const TERM_STOPWORDS = new Set(('el la los las un una unos unas lo le les se su sus mi mis tu tus al del de en con por para sin sobre entre desde hasta ' +
    'que cual cuales quien quienes cuando donde como porque si no ni pero aunque mientras tambien ademas entonces asi ' +
    'esto esta este estos estas ese esa esos esas aquel aquella aquello ello ellos ellas nos te me os muy mas menos ' +
    'todo toda todos todas otro otra otros otras cada algun alguna ningun ninguna mismo misma mismos mismas ' +
    'primer primer primera primeros primeras segundo segunda tercer tercera ultimo ultima ultimos ultimas ' +
    'ser son era eran eres fue fueron han ha haber habia tiene tienen tener hace hacen puede pueden debe deben ' +
    'es estan estaba estaban sido siendo hay hubo sera seran finalmente luego despues antes durante incluso ademas ' +
    'pese tras').split(/\s+/));
// Palabras demasiado generales: no describen un concepto jurídico por sí solas.
const GENERIC_TERMS = new Set(('horas tiempo lugar forma modo caso parte cosa hecho manera ejemplo punto tema finalidad objetivo aspecto ' +
    'elemento tipo clase nivel grupo momento situacion circunstancia problema pregunta respuesta actividad ' +
    'sesion curso unidad semana dia mes ano porcentaje cifra datos informacion contenido texto documento ' +
    'autor profesor alumno estudiante pagina dia dias persona personas').split(/\s+/));
const LEGAL_HINTS = /(derecho|ley|leyes|codigo|delito|pena|penal|articulo|constitucion|tribunal|corte|juez|juzgado|principio|garantia|accion|proceso|procedimiento|contrato|obligacion|responsabilidad|sancion|recurso|demanda|sentencia|norma|regla|figura|sujeto|bien|patrimonio|familia|asistencia|omision|trata|explotacion|libertad|sexual|indemnizacion|victima|fiscalia|policia|ministerio|congreso|jurisprudencia|doctrina|capacidad|domicilio|nacionalidad|matrimonio|filiacion|sucesion|testamento|propiedad|posesion|usufructo|hipoteca|credito|deudor|acreedor|arrendamiento|mandato|deposito|prescripcion|caducidad|nulidad|anulabilidad|dolo|culpa|negligencia|imprudencia|autor|complice|instigador|tentativa|consumacion|agravante|atenuante|eximente|excusa|medida|cautelar|prision|detencion|multa|reparacion|administrativo|laboral|tributario|internacional|procesal|mercantil)/i;
// Vocabulario jurídico que sirve de respaldo cuando la IA no está disponible:
// solo se aceptan los términos que realmente aparecen en el documento.
const LEGAL_TERMS = [
    'trata de personas', 'explotación sexual', 'explotación laboral', 'explotación', 'libertad sexual',
    'indemnización', 'reparación civil', 'ministerio público', 'poder judicial', 'tribunal constitucional',
    'corte suprema', 'código penal', 'código civil', 'código procesal penal', 'bien jurídico',
    'principio de legalidad', 'presunción de inocencia', 'debido proceso', 'derechos humanos',
    'asistencia familiar', 'organización criminal', 'criminalidad organizada', 'trabajo forzoso',
    'menor de edad', 'sujeto activo', 'sujeto pasivo', 'trata', 'delito', 'delitos', 'pena', 'víctima',
    'víctimas', 'agresor', 'imputado', 'procesado', 'sentencia', 'fiscalía', 'constitución', 'artículo',
    'garantía', 'prueba', 'investigación', 'denuncia', 'condena', 'prisión', 'cárcel', 'consentimiento',
    'adolescente', 'prostitución', 'pornografía', 'esclavitud', 'servidumbre', 'migrante', 'extranjero',
    'frontera', 'tratante', 'captación', 'traslado', 'acogida', 'recepción', 'libertad', 'sexual',
    'omisión', 'filiación', 'sucesión', 'patrimonio', 'contrato', 'obligación', 'nulidad', 'dolo', 'culpa',
].sort((a, b) => b.split(/\s+/).length - a.split(/\s+/).length);
function appearsInText(doc, term) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    try {
        return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, 'iu').test(doc.text);
    }
    catch {
        return fold(doc.text).includes(fold(term));
    }
}
/**
 * Decide si un texto parece un concepto real y no un trozo de oración
 * («su finalidad», «Ello», «cuan- do sí», «primeras horas»).
 */
export function plausibleTerm(term, options = {}) {
    const clean = compact(term);
    if (clean.length < 3 || clean.length > 70)
        return false;
    if (/[?!¿¡;:,]/.test(clean))
        return false;
    if (/\s[-–—]\s|[-–—]\s|\s[-–—]|\.\.|^[^\p{L}]|[^\p{L}]$/u.test(clean))
        return false;
    const words = clean.split(/\s+/);
    if (words.length > 6)
        return false;
    if (words.length === 1 && clean.length > 32)
        return false;
    const first = fold(words[0]);
    if (TERM_STOPWORDS.has(first))
        return false;
    if (words.length === 1 && (first.length < 4 || GENERIC_TERMS.has(first)))
        return false;
    const meaningful = words.filter((word) => !TERM_STOPWORDS.has(fold(word)) && fold(word).length >= 3);
    if (meaningful.length === 0)
        return false;
    if (meaningful.length === 1 && GENERIC_TERMS.has(fold(meaningful[0])))
        return false;
    const inHeading = options.doc?.chunks.some((chunk) => chunk.section ? fold(chunk.section).includes(fold(clean)) : false) ?? false;
    if (options.strict) {
        const legal = LEGAL_HINTS.test(clean);
        const capitalizedWords = words.filter((word) => /^[A-ZÁÉÍÓÚÑÜ]/.test(word)).length;
        const capitalized = capitalizedWords >= Math.ceil(words.length / 2);
        if (!inHeading && !legal && !capitalized)
            return false;
    }
    if (options.doc && options.requireInText && !appearsInText(options.doc, clean))
        return false;
    return true;
}
export function loadDocument(userId, documentId) {
    const doc = db
        .prepare('SELECT id, name, pages, extracted FROM ai_documents WHERE id = ? AND user_id = ?')
        .get(documentId, userId);
    if (!doc)
        throw notFound('Documento no encontrado o no te pertenece.');
    const text = String(doc.extracted ?? '').trim();
    if (!text) {
        throw badRequest('Este archivo no tiene texto legible. Hermes no puede analizarlo sin inventar su contenido.');
    }
    const rows = db
        .prepare(`SELECT id, chunk_index AS chunkIndex, page, section, char_offset AS charOffset, text, label
         FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index`)
        .all(documentId, userId);
    const chunks = rows.length
        ? rows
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
function contentHash(doc) {
    return crypto
        .createHash('sha1')
        .update(`${ANALYSIS_VERSION}\n${doc.name}\n${doc.chunks.length}\n${doc.text.slice(0, 200_000)}`)
        .digest('hex');
}
const compact = (value) => value.replace(/\s+/g, ' ').trim();
const textFold = (doc) => fold(doc.text).replace(/\s+/g, ' ');
/** Une palabras cortadas por el salto de línea del PDF: «ac- tos» → «actos». */
function cleanSentence(value) {
    return value
        .replace(/(\p{Ll})-\s+(\p{Ll})/gu, '$1$2')
        .replace(/^\d+(?:\.\d+)*[.)]?\s+/, '')
        .replace(/\s+/g, ' ')
        .trim();
}
function looksLikeProse(value) {
    const text = cleanSentence(value);
    if (text.length < 45 || text.length > 700)
        return false;
    if (!/[.!?]$/.test(text))
        return false;
    if (/material de estudio|derecho penal\s*·|sesi[oó]n\s*\d|p[aá]gina\s*\d|·/i.test(text))
        return false;
    const start = text.replace(/^[^\p{L}]+/u, '');
    const firstLetter = start.match(/\p{L}/u)?.[0] ?? '';
    if (!firstLetter || firstLetter !== firstLetter.toUpperCase())
        return false;
    const letters = text.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, '');
    if (!letters)
        return false;
    const upper = letters.replace(/[^A-ZÁÉÍÓÚÑÜ]/g, '').length;
    return upper / letters.length < 0.6;
}
/** Divide en oraciones completas (solo . ! ?) para no cortar por «:» o «;». */
function proseSentences(source) {
    return source
        .replace(/(\p{Ll})-\s+(\p{Ll})/gu, '$1$2')
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
        .filter((sentence) => sentence.length >= 45 && sentence.length <= 400);
}
/**
 * Elige la oración del documento que mejor define un término. Descarta
 * encabezados, numeración y frases que solo mencionan el término de pasada.
 */
function definitionSentence(source, term) {
    const needle = fold(term);
    const sentences = proseSentences(source).map(cleanSentence).filter(looksLikeProse);
    let best = null;
    for (const sentence of sentences) {
        const folded = fold(sentence);
        if (!folded.includes(needle))
            continue;
        let score = 0;
        if (/\b(es|son|consiste|se define|se entiende|implica|comprende|abarca|se refiere|se configura|significa)\b/.test(folded))
            score += 2;
        if (folded.indexOf(needle) < 40)
            score += 1;
        score += Math.min(2, folded.split(needle).length - 1);
        if (!best || score > best.score)
            best = { score, text: sentence };
    }
    return best?.text ?? null;
}
function literalQuote(doc, candidate, seed) {
    const clean = compact(candidate);
    if (clean.length >= 12 && clean.length <= 500 && looksLikeProse(clean) && textFold(doc).includes(fold(clean))) {
        return clean;
    }
    return definitionSentence(doc.text, seed || clean) ?? bestQuote(doc.text, seed || clean);
}
/**
 * Los títulos inventados no pasan: al menos la mitad de sus palabras con
 * contenido deben existir en el documento. Así el esquema conserva el texto
 * real y no agrega categorías artificiales.
 */
function titleGrounded(doc, title) {
    const terms = contentTerms(title).filter((term) => term.length >= 4);
    if (terms.length === 0)
        return true;
    const haystack = textFold(doc);
    const found = terms.filter((term) => haystack.includes(fold(term).slice(0, 12)));
    return found.length / terms.length >= 0.5;
}
// ── Generación extractiva (sin IA) ─────────────────────────────
function conceptFromPair(term, sentence, category, page) {
    const cleanTerm = compact(term).replace(/^[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]+/, '').replace(/[.:;,]+$/, '');
    if (!cleanTerm || cleanTerm.length < 3 || cleanTerm.length > 76)
        return null;
    if (cleanTerm.split(/\s+/).length > 8)
        return null;
    if (!plausibleTerm(cleanTerm))
        return null;
    if (sentence.length < 30 || !looksLikeProse(sentence))
        return null;
    return {
        id: '',
        term: cleanTerm,
        definition: quote(sentence, 320),
        category,
        page,
        quote: quote(sentence, 360),
    };
}
export function extractFallbackConcepts(doc) {
    const cards = [];
    const push = (card) => {
        if (!card)
            return;
        const key = fold(card.term);
        if (cards.some((existing) => fold(existing.term) === key))
            return;
        cards.push(card);
    };
    const definitionPattern = /^([^.!?]{3,80}?)\s+(?:es|son|se define como|se entiende como|consiste en|comprende|implica|abarca)\s+(.{20,300}[.!?])$/i;
    // 1) Vocabulario jurídico real del documento (la fuente más fiable sin IA).
    for (const candidate of LEGAL_TERMS) {
        if (!appearsInText(doc, candidate))
            continue;
        const chunk = doc.chunks.find((item) => fold(item.text).includes(fold(candidate)));
        if (!chunk)
            continue;
        const sentence = definitionSentence(chunk.text, candidate);
        if (!sentence)
            continue;
        push({
            id: '',
            term: candidate.charAt(0).toUpperCase() + candidate.slice(1),
            definition: quote(sentence, 320),
            category: chunk.section ?? 'Conceptos',
            page: chunk.page,
            quote: quote(sentence, 360),
        });
    }
    // 2) Definiciones explícitas del tipo «X es ...».
    for (const chunk of doc.chunks) {
        for (const sentence of splitSentences(chunk.text)) {
            const match = sentence.match(definitionPattern);
            if (!match)
                continue;
            const term = match[1].replace(/^(?:el|la|los|las|un|una|unos|unas)\s+/i, '').trim();
            push(conceptFromPair(term, sentence, chunk.section ?? 'Conceptos', chunk.page));
        }
    }
    // Títulos y secciones reales del documento como conceptos verificables.
    for (const chunk of doc.chunks) {
        const title = compact(chunk.section ?? '');
        if (title.length < 4 || title.length > 76)
            continue;
        if (!plausibleTerm(title))
            continue;
        const sentence = definitionSentence(chunk.text, title) ?? bestQuote(chunk.text, title);
        if (!sentence || !looksLikeProse(sentence))
            continue;
        push({
            id: '',
            term: title,
            definition: sentence,
            category: 'Estructura del documento',
            page: chunk.page,
            quote: sentence,
        });
    }
    // Si aún faltan conceptos, se usan términos frecuentes con su cita literal.
    if (cards.length < 6) {
        const freq = new Map();
        for (const chunk of doc.chunks) {
            for (const term of contentTerms(chunk.text)) {
                if (term.length < 5)
                    continue;
                if (!plausibleTerm(term, { doc, requireInText: true, strict: true }))
                    continue;
                const key = fold(term);
                const item = freq.get(key);
                if (item)
                    item.count += 1;
                else
                    freq.set(key, { count: 1, display: term, chunk });
            }
        }
        for (const item of [...freq.values()].sort((a, b) => b.count - a.count)) {
            if (cards.length >= 12)
                break;
            const sentence = definitionSentence(item.chunk.text, item.display) ?? bestQuote(item.chunk.text, item.display);
            if (!sentence || !looksLikeProse(sentence))
                continue;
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
function fallbackOutline(doc, concepts) {
    const groups = new Map();
    for (const chunk of doc.chunks) {
        const key = compact(chunk.section ?? '') || `Parte ${Math.floor(chunk.chunkIndex / 3) + 1}`;
        const group = groups.get(key) ?? { page: chunk.page, chunks: [] };
        group.chunks.push(chunk);
        groups.set(key, group);
    }
    let counter = 0;
    const nodeId = () => `o${(counter += 1)}`;
    const children = [];
    for (const [title, group] of [...groups.entries()].slice(0, 14)) {
        const related = concepts.filter((concept) => group.chunks.some((chunk) => chunk.page === concept.page)).slice(0, 5);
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
function sourceForModel(doc) {
    // El proveedor gratuito rechaza prompts de más de 16.000 caracteres, así que
    // el texto enviado se mantiene holgado por debajo de ese límite.
    const budget = Math.max(500, Math.min(1400, Math.floor(8000 / Math.max(Math.min(doc.chunks.length, 24), 1))));
    return doc.chunks
        .slice(0, 24)
        .map((chunk) => {
        const where = [chunk.page ? `página ${chunk.page}` : 'sin página', chunk.section || null]
            .filter(Boolean)
            .join(', ');
        return `[${chunk.chunkIndex + 1}] (${where})\n${quote(chunk.text, budget)}`;
    })
        .join('\n\n');
}
function normalizeConcepts(raw, doc) {
    if (!Array.isArray(raw))
        return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        if (!item || typeof item !== 'object')
            continue;
        const value = item;
        const term = compact(String(value.term ?? ''));
        const definition = compact(String(value.definition ?? ''));
        if (term.length < 3 || term.length > 80 || definition.length < 20)
            continue;
        if (!plausibleTerm(term, { doc, requireInText: true }))
            continue;
        if (!titleGrounded(doc, term))
            continue;
        const key = fold(term);
        if (seen.has(key))
            continue;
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
        if (out.length >= 24)
            break;
    }
    return out;
}
function normalizeOutline(raw, doc, concepts) {
    if (!raw || typeof raw !== 'object')
        return null;
    let counter = 0;
    let nodes = 0;
    const nodeId = () => `o${(counter += 1)}`;
    const walk = (value, depth) => {
        if (!value || typeof value !== 'object' || depth > 3 || nodes >= 60)
            return null;
        const item = value;
        const title = compact(String(item.title ?? ''));
        if (title.length < 3 || title.length > 110)
            return null;
        if (depth > 0 && !titleGrounded(doc, title))
            return null;
        nodes += 1;
        const pageNumber = Number(item.page);
        const page = Number.isFinite(pageNumber) && pageNumber > 0 && pageNumber <= (doc.pages ?? 9999)
            ? Math.floor(pageNumber)
            : null;
        const childValues = Array.isArray(item.children) ? item.children : [];
        const children = childValues
            .slice(0, 8)
            .map((child) => walk(child, depth + 1))
            .filter((child) => child !== null);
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
    if (!root || root.children.length < 2)
        return null;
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
async function askAnalysis(doc) {
    if (!config.ai.configured)
        return { concepts: [], outline: null };
    const messages = [
        {
            role: 'system',
            content: 'Eres Hermes, analista académico de Derecho. Trabajas SOLO con el texto entregado. ' +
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
                '   El term debe ser un concepto jurídico o una frase nominal completa (por ejemplo «omisión a la asistencia familiar»,',
                '   «trata de personas», «principio de legalidad»). Nunca uses pronombres («Ello», «Esto»), conectores («si», «cuando»,',
                '   «por lo general»), fragmentos de oración ni frases cortadas por el salto de línea del PDF.',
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
    for await (const delta of streamChat(messages, AbortSignal.timeout(AI_TIMEOUT_MS)))
        raw += delta;
    const parsed = parseJsonObject(raw);
    if (!parsed)
        return { concepts: [], outline: null };
    const concepts = normalizeConcepts(parsed.concepts, doc);
    return {
        concepts,
        outline: normalizeOutline(parsed.outline, doc, concepts),
    };
}
// ── Entrada pública ────────────────────────────────────────────
function cachedAnalysis(userId, documentId, hash) {
    const row = db
        .prepare('SELECT * FROM hermes_document_analyses WHERE document_id = ? AND user_id = ?')
        .get(documentId, userId);
    if (!row || row.content_hash !== hash)
        return null;
    try {
        const concepts = JSON.parse(row.concepts_json);
        const outline = JSON.parse(row.outline_json);
        if (!Array.isArray(concepts) || concepts.length === 0 || !outline?.title)
            return null;
        return {
            documentId,
            documentName: String(db.prepare('SELECT name FROM ai_documents WHERE id = ?').get(documentId)?.name ?? ''),
            concepts,
            outline,
            generatedBy: row.generated_by === 'ai' ? 'ai' : 'fallback',
            updatedAt: row.updated_at,
        };
    }
    catch {
        return null;
    }
}
function saveAnalysis(userId, documentId, hash, analysis, generatedBy) {
    db.prepare(`INSERT INTO hermes_document_analyses
       (document_id, user_id, content_hash, concepts_json, outline_json, generated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(document_id) DO UPDATE SET
       user_id = excluded.user_id,
       content_hash = excluded.content_hash,
       concepts_json = excluded.concepts_json,
       outline_json = excluded.outline_json,
       generated_by = excluded.generated_by,
       updated_at = datetime('now')`).run(documentId, userId, hash, JSON.stringify(analysis.concepts), JSON.stringify(analysis.outline), generatedBy);
}
export async function getAnalysis(userId, documentId, options = {}) {
    const doc = loadDocument(userId, documentId);
    const hash = contentHash(doc);
    if (!options.force) {
        const cached = cachedAnalysis(userId, documentId, hash);
        if (cached)
            return cached;
    }
    const running = builds.get(documentId);
    if (running)
        return running;
    const job = (async () => {
        let generatedBy = 'fallback';
        let concepts = [];
        let outline = null;
        try {
            const ai = await askAnalysis(doc);
            concepts = ai.concepts;
            outline = ai.outline;
            if (concepts.length >= 4)
                generatedBy = 'ai';
        }
        catch (err) {
            console.warn('[hermes] análisis con IA no disponible:', err.message);
        }
        if (concepts.length < 4)
            concepts = extractFallbackConcepts(doc);
        if (!outline)
            outline = fallbackOutline(doc, concepts);
        if (!outline || outline.children.length === 0)
            outline = fallbackOutline(doc, concepts);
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
    }
    finally {
        builds.delete(documentId);
    }
}
//# sourceMappingURL=analysis.js.map