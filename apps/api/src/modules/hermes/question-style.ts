/**
 * Método de redacción de las preguntas de Hermes.
 *
 * El modelo no debe limitarse a preguntar «qué dice el texto»: redacta un banco
 * de análisis por subtema, como el que un profesor prepara para un curso de
 * Derecho. Cada pregunta evalúa una sola idea y obliga a razonar sobre la
 * figura, sus elementos, sus diferencias o un caso concreto del material.
 *
 * Este módulo solo aporta el texto de las instrucciones. Las reglas de
 * verificación (fuente obligatoria, longitud, una sola interrogación) siguen en
 * `question-quality.ts` y `grounding.ts`.
 */
import type { HermesChunk } from './grounding.js';

/** Los enunciados más largos se descartan; el límite real está en 280. */
export const MAX_PROMPT_CHARS = 260;

/** Subtemas reales del lote, agrupados por título y en orden de aparición. */
export function subtopics(chunks: HermesChunk[]): Array<{ title: string; refs: number[]; pages: number[] }> {
  const out: Array<{ title: string; refs: number[]; pages: number[] }> = [];
  chunks.forEach((chunk, index) => {
    const title =
      (chunk.section ?? '').trim() ||
      (chunk.page ? `Página ${chunk.page}` : `Apartado ${index + 1}`);
    const found = out.find((item) => item.title.toLowerCase() === title.toLowerCase());
    if (found) {
      found.refs.push(index + 1);
      if (chunk.page && !found.pages.includes(chunk.page)) found.pages.push(chunk.page);
      return;
    }
    out.push({
      title,
      refs: [index + 1],
      pages: chunk.page ? [chunk.page] : [],
    });
  });
  return out;
}

/** Lista legible de subtemas, en el orden en que aparecen en el documento. */
export function subtopicLines(chunks: HermesChunk[]): string[] {
  return subtopics(chunks).map((item) => {
    const refs = item.refs.map((ref) => `[S${ref}]`).join(', ');
    const pages = item.pages.length > 0 ? ` — página${item.pages.length > 1 ? 's' : ''} ${item.pages.join(', ')}` : '';
    return `- ${item.title}: ${refs}${pages}`;
  });
}

/**
 * Instrucciones de redacción. Se incluyen tanto en los exámenes como en las
 * preguntas de tutoría para que ambos usen el mismo criterio.
 */
export const ANALYSIS_METHOD = [
  'MÉTODO DEL BANCO DE PREGUNTAS DE ANÁLISIS:',
  '1. Recorre los subtemas en el orden del documento. Ningún subtema se queda sin pregunta mientras otro tenga dos.',
  '2. Salvo las de verdadero/falso, cada pregunta se responde razonando con el texto; ninguna se contesta con una palabra suelta.',
  '3. Dentro de cada subtema alterna estos ejes, usando solo los que el texto permita:',
  '   a) caso: un hecho concreto que el material describe, y qué figura o conducta típica se configura y por qué;',
  '   b) elementos: qué debe probarse para afirmar la tipicidad objetiva o subjetiva;',
  '   c) bien jurídico: cuál se afecta y por qué ese y no otro;',
  '   d) sujetos: quién puede ser autor y quién sujeto pasivo, y qué cualidad exige el tipo;',
  '   e) imputación: dolo o culpa, y qué dato concreto del caso lo demuestra;',
  '   f) fronteras: en qué se diferencia de la figura más próxima que el propio documento contrapone;',
  '   g) límites: consentimiento, error, ausencia de un elemento o causa que excluya la tipicidad;',
  '   h) consecuencias: consumación, tentativa o agravantes que el texto menciona.',
  '4. Si el documento trae ejemplos, casos o supuestos, aprovéchalos: convierte al menos uno de cada subtema en pregunta de caso.',
  '5. Si el documento contrapone dos figuras («diferencia importante»), incluye una pregunta de diferencias y otra sobre por qué no se aplica la figura descartada.',
  '6. Los hechos salen del material. Puedes cambiar nombres o detalles accesorios, pero no añadas artículos, penas, sujetos ni supuestos que el texto no mencione.',
  '7. La respuesta esperada se redacta como la daría un profesor: una o dos frases con el fundamento que aparece en el texto, no una lista de etiquetas. En los casos debe explicar por qué los hechos encajan en el tipo y por qué se descarta la figura cercana; no basta con citar el número del artículo.',
  '8. En opción múltiple, los distractores deben ser figuras o elementos que también aparezcan en el documento y sean cercanos al correcto; solo una opción es verdadera.',
  '9. Varía la apertura: «En el caso de…», «¿Qué debe probarse…?», «¿Por qué…?», «¿Qué diferencia…?», «Si faltara…», «¿Qué consecuencia…?».',
  `10. Máximo ${MAX_PROMPT_CHARS} caracteres por enunciado, una sola pregunta y un solo signo de interrogación.`,
  '11. No preguntes por lo que el alumno ya sabe de memoria (el nombre del delito o del artículo): pregunta qué elemento, hecho o consecuencia permite aplicarlo.',
].join('\n');

/** Reparto de tipos para un lote concreto, respetando los tipos permitidos. */
export function distributionRules(count: number, subtopics: number, kinds: string[]): string {
  const allowed = kinds.join(', ');
  return [
    'REPARTO DEL LOTE:',
    `- Hay ${subtopics} subtema(s) y ${count} pregunta(s). Cubre primero todos los subtemas posibles, en orden.`,
    `- Tipos permitidos en este lote: ${allowed}. Si el reparto ideal usa un tipo no permitido, sustitúyelo por el más cercano de la lista.`,
    '- Reparto de referencia por cada cinco preguntas: dos de caso o razonamiento, una de diferencias o elementos, una de opción múltiple y una de verdadero/falso o completar.',
    '- No repitas el mismo eje dos veces seguidas en el mismo subtema.',
  ].join('\n');
}

/** Recordatorio breve para el mensaje de sistema. */
export const ANALYSIS_SYSTEM =
  'Redactas un banco de preguntas de análisis jurídico por subtemas: casos concretos del material, elementos del tipo, bien jurídico, sujetos, dolo o culpa, diferencias entre figuras y límites de la tipicidad. ' +
  'Cada pregunta evalúa una sola idea y se responde razonando, no repitiendo etiquetas. ' +
  'Nunca preguntes el nombre del delito o del artículo como si fuera un dato memorístico: pregunta qué elemento o hecho permite aplicarlo. ' +
  'Prohibido inventar artículos, penas, sujetos o hechos que no estén en los fragmentos.';
