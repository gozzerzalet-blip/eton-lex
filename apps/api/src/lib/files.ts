import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config.js';
import { ApiError } from './http.js';
import { repairMojibake } from './filenames.js';
import { buildVocabulary, repairText } from './text.js';

const ALLOWED = new Map<string, string>([
  ['application/pdf', '.pdf'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/msword', '.doc'],
  ['text/plain', '.txt'],
  ['text/markdown', '.md'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['audio/webm', '.webm'],
  ['audio/ogg', '.ogg'],
  ['audio/mpeg', '.mp3'],
  ['audio/mp4', '.m4a'],
  ['audio/wav', '.wav'],
]);

export function storageFor(subdir: 'documents' | 'ai' | 'avatars' | 'covers' | 'voice') {
  const dir = path.join(config.paths.uploads, subdir);
  fs.mkdirSync(dir, { recursive: true });
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, dir),
    filename: (_req, file, cb) => {
      const ext = ALLOWED.get(file.mimetype) ?? path.extname(file.originalname) ?? '.bin';
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  });
}

export type HermesUploader = {
  single(field: string): RequestHandler;
  array(field: string, maxCount?: number): RequestHandler;
  fields(fields: ReadonlyArray<{ name: string; maxCount?: number }>): RequestHandler;
};

function decodeNames(req: Request) {
  const single = (req.file ? [req.file] : []) as Express.Multer.File[];
  const multiple = Array.isArray(req.files)
    ? (req.files as Express.Multer.File[])
    : req.files
      ? (Object.values(req.files as Record<string, Express.Multer.File[]>).flat())
      : [];
  for (const file of [...single, ...multiple]) {
    file.originalname = repairMojibake(file.originalname);
  }
}

/**
 * Envuelve un middleware de multer para corregir la codificación del nombre
 * original. Busboy entrega el nombre como latin-1 aunque el navegador lo envíe
 * en UTF-8; sin esta corrección se guardaría «SESIÃ“N» en la base de datos.
 */
function withDecodedNames(middleware: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    middleware(req, res, (err?: unknown) => {
      if (!err) {
        try {
          decodeNames(req);
        } catch {
          /* un nombre no válido no debe impedir la subida */
        }
      }
      next(err);
    });
  };
}

export function uploader(subdir: 'documents' | 'ai' | 'avatars' | 'covers' | 'voice'): HermesUploader {
  const instance = multer({
    storage: storageFor(subdir),
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 5 },
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED.has(file.mimetype)) {
        cb(new ApiError(415, 'UNSUPPORTED_TYPE', `Tipo de archivo no permitido: ${file.mimetype}`));
        return;
      }
      cb(null, true);
    },
  });
  return {
    single: (field: string) => withDecodedNames(instance.single(field)),
    array: (field: string, maxCount?: number) => withDecodedNames(instance.array(field, maxCount)),
    fields: (fields: ReadonlyArray<{ name: string; maxCount?: number }>) =>
      withDecodedNames(instance.fields(fields as Array<{ name: string; maxCount?: number }>)),
  };
}

export async function extractText(filePath: string, mime: string): Promise<string | null> {
  try {
    if (mime === 'application/pdf') {
      const pdfParse = (await import('pdf-parse/lib/pdf-parse.js')).default as unknown as (buf: Buffer) => Promise<{ text: string }>;
      const data = await pdfParse(fs.readFileSync(filePath));
      return data.text?.trim() || null;
    }
    if (mime.includes('wordprocessingml') || mime === 'application/msword') {
      const mammoth = (await import('mammoth')).default as unknown as {
        extractRawText: (input: { path: string }) => Promise<{ value: string }>;
      };
      const result = await mammoth.extractRawText({ path: filePath });
      return result.value?.trim() || null;
    }
    if (mime.startsWith('text/')) {
      return fs.readFileSync(filePath, 'utf8').slice(0, 500_000);
    }
  } catch (err) {
    console.warn('[files] no se pudo extraer texto:', (err as Error).message);
  }
  return null;
}

export type DocumentSection = { offset: number; title: string };

export type ExtractedDocument = {
  /** Texto normalizado; los saltos de página `\f` se convierten en `\n`. */
  text: string;
  /** Páginas informadas por el extractor; null si el formato no las define. */
  pages: number | null;
  /** Desplazamientos donde empieza cada página. Vacío si no se puede saber. */
  pageStarts: number[];
  sections: DocumentSection[];
};

export type DocumentChunk = {
  index: number;
  page: number | null;
  charOffset: number;
  section: string | null;
  text: string;
};

const SECTION_RE = /^(?:CAP[IÍ]TULO|T[IÍ]TULO|SECCI[OÓ]N|SUBSECCI[OÓ]N|ART[IÍ]CULO|ANEXO|AP[IÉ]NDICE|PARTE|LIBRO)\b.{0,120}$/i;
// Los apuntes del estudiante suelen numerar sus apartados ("1. Concepto",
// "2.1 Consentimiento"). También se reconocen para que la tutoría avance
// sección por sección en documentos cortos, no solo en códigos y libros.
const NUMBERED_HEADING_RE = /^\d{1,2}(?:\.\d{1,2})*[.)]?\s+[A-ZÁÉÍÓÚÜÑ]/;

async function rawExtract(filePath: string, mime: string): Promise<{ text: string; pages: number | null } | null> {
  if (mime === 'application/pdf') {
    const pdfParse = (await import('pdf-parse/lib/pdf-parse.js')).default as unknown as (
      buf: Buffer,
    ) => Promise<{ text?: string; numpages?: number }>;
    const data = await pdfParse(fs.readFileSync(filePath));
    const text = data.text?.trim();
    return text ? { text, pages: data.numpages ?? null } : null;
  }
  if (mime.includes('wordprocessingml') || mime === 'application/msword') {
    const mammoth = (await import('mammoth')).default as unknown as {
      extractRawText: (input: { path: string }) => Promise<{ value: string }>;
    };
    const result = await mammoth.extractRawText({ path: filePath });
    const text = result.value?.trim();
    // DOCX no tiene paginación fija: no se inventa un número de página.
    return text ? { text, pages: null } : null;
  }
  if (mime.startsWith('text/')) {
    return { text: fs.readFileSync(filePath, 'utf8').slice(0, 500_000), pages: null };
  }
  return null;
}

function detectSections(text: string): DocumentSection[] {
  const sections: DocumentSection[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const title = line.trim();
    const words = title.split(/\s+/).filter(Boolean).length;
    const numbered = NUMBERED_HEADING_RE.test(title) && words <= 14 && !/[,;]$/.test(title);
    if (title.length >= 4 && title.length <= 140 && (SECTION_RE.test(title) || numbered)) {
      sections.push({ offset, title });
      if (sections.length >= 300) break;
    }
    offset += line.length + 1;
  }
  return sections;
}

/**
 * Extrae texto conservando los marcadores de página y detectando encabezados
 * de sección. Nunca inventa páginas: si el formato no las delimita, `pages` es
 * null y los fragmentos se entregan sin número de página.
 */
export async function extractDocument(filePath: string, mime: string): Promise<ExtractedDocument | null> {
  const raw = await rawExtract(filePath, mime);
  if (!raw || !raw.text.trim()) return null;

  // `\f` (form feed) es el separador de página que emiten pdf-parse y la
  // mayoría de las cadenas de OCR. Se normaliza a salto de línea sin perder
  // la posición exacta de cada inicio de página.
  const parts = raw.text.split('\f');
  // El vocabulario se construye con el documento completo antes de reparar:
  // así una palabra pegada puede reconstruirse con las apariciones normales
  // de esa misma palabra en otras páginas.
  const vocabulary = buildVocabulary(parts.join('\n'));
  const pageStarts: number[] = [];
  let text = '';
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) {
      text += '\n';
      pageStarts.push(text.length);
    }
    text += repairText(parts[i], vocabulary);
  }
  return {
    text,
    pages: raw.pages ?? (pageStarts.length > 0 ? pageStarts.length + 1 : null),
    pageStarts,
    sections: detectSections(text),
  };
}

function pageAt(doc: ExtractedDocument, offset: number): number | null {
  if (doc.pageStarts.length === 0) return null;
  let page = 1;
  for (const start of doc.pageStarts) {
    if (start <= offset) page += 1;
    else break;
  }
  return page;
}

function sectionAt(doc: ExtractedDocument, offset: number): string | null {
  let title: string | null = null;
  for (const section of doc.sections) {
    if (section.offset <= offset) title = section.title;
    else break;
  }
  return title;
}

/**
 * Divide un documento en fragmentos citables. Los cortes respetan páginas y
 * secciones cuando el texto las identifica, y se solapan ligeramente para no
 * perder una frase que cae justo en el límite.
 */
export function chunkDocument(doc: ExtractedDocument, target = 1400, overlap = 160): DocumentChunk[] {
  const boundaries = new Set<number>([0]);
  for (const start of doc.pageStarts) if (start > 0 && start < doc.text.length) boundaries.add(start);
  for (const section of doc.sections) if (section.offset > 0 && section.offset < doc.text.length) boundaries.add(section.offset);
  const sorted = [...boundaries].sort((a, b) => a - b);

  const chunks: DocumentChunk[] = [];
  for (let s = 0; s < sorted.length; s++) {
    const segmentStart = sorted[s];
    const segmentEnd = s + 1 < sorted.length ? sorted[s + 1] : doc.text.length;
    let cursor = segmentStart;
    while (cursor < segmentEnd) {
      let stop = Math.min(cursor + target, segmentEnd);
      if (stop < segmentEnd) {
        const window = doc.text.slice(cursor, stop);
        const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('. '), window.lastIndexOf(' '));
        if (cut > target * 0.7) stop = cursor + cut + 1;
      }
      const raw = doc.text.slice(cursor, stop).trim();
      // Los fragmentos demasiado cortos son ruido (páginas de copyright,
      // encabezados sueltos): no se envían al modelo.
      if (raw.length >= 40) {
        chunks.push({
          index: chunks.length,
          page: pageAt(doc, cursor),
          charOffset: cursor,
          section: sectionAt(doc, cursor),
          text: raw,
        });
      }
      if (stop >= segmentEnd) break;
      cursor = Math.max(segmentStart, stop - overlap);
    }
  }
  return chunks;
}

export function fileBase64(filePath: string): string {
  return fs.readFileSync(filePath).toString('base64');
}

export function safeUnlink(filePath: string) {
  try { fs.unlinkSync(filePath); } catch { /* ignore */ }
}
