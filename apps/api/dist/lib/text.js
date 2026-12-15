/**
 * Reparación del texto extraído de PDF/DOCX.
 *
 * Algunos PDF justificados llegan sin espacios entre palabras
 * («Silavíctimatieneentrecatorce…») o con huecos de completar
 * («edad,________,física»). Hermes no puede preguntar sobre un texto así: la
 * pregunta sale ilegible. Aquí se reconstruyen los espacios usando el propio
 * vocabulario del documento (más palabras frecuentes del español) y se limpian
 * los huecos, sin inventar contenido ni cambiar el sentido.
 */
const COMMON_WORDS = new Set(('a al algo algun alguna algunas alguno algunos ante antes aqui asi aun bajo bien cada casi ' +
    'como con contra cual cuales cualquier cuando cuanto de del desde donde dos durante e el ella ' +
    'ellas ello ellos en entre era eran es esa esas ese eso esos esta estaba estado estan estar ' +
    'estas este esto estos fue fueron ha habia han hasta hay la las le les lo los mas me menos mi ' +
    'mis mismo mucha muchas mucho muchos muy nada ni no nos o otro otra otros otras para pero poco ' +
    'pocos por porque que quien quienes se sea segun ser si sin sobre solo son su sus tal tambien ' +
    'tanta tantas tanto tantos te tiene tienen todo toda todas todos tu tus u un una unas uno unos ' +
    'y ya cinco cuatro diecinueve dieciocho dieciseis diecisiete diez doce dos nueve ocho once ' +
    'quince seis siete trece tres veinte treinta cuarenta cincuenta sesenta setenta ochenta ' +
    'noventa cien ciento mil millon millones primero primera segundo segunda tercero tercera ' +
    'victima victimas agente agentes delito delitos pena penas codigo penal articulo articulos ' +
    'constitucion derecho derechos persona personas autoridad juez jueza tribunal fiscal ley leyes ' +
    'norma normas hecho hechos conducta sancion responsabilidad obligacion contrato propiedad ' +
    'libertad sexual genero mujer mujeres nino nina ninos ninas menor menores edad anos trata ' +
    'explotacion proxenetismo violencia amenaza consentimiento agravante agravantes circunstancia ' +
    'circunstancias supuesto supuestos requisito requisitos condicion condiciones consecuencia ' +
    'consecuencias finalidad fundamento caracteristica caracteristicas definicion concepto ' +
    'elemento elementos diferencia diferencias aplicacion ejemplo caso casos situacion situaciones ' +
    'proteccion garantia garantias interes bien bienes servicio servicios estado poder publico ' +
    'publica privada privado social sociedad familia trabajo trabajador empleador empresa comercio ' +
    'consumidor usuario dato datos documento documentos prueba pruebas proceso procesal civil ' +
    'comercial laboral administrativo internacional nacional juridico juridica legal ilegal ' +
    'valido valida nulo nula eficacia ejecucion cumplimiento incumplimiento deber facultad ' +
    'potestad capacidad incapacidad representacion mandato acto actos negocio negocios fisica ' +
    'fisico sensorial mental moral economica economico patrimonial cultural politica publica ' +
    'penal civil constitucional administrativo laboral procesal internacional privado publico ' +
    'derecho deber garantia tutela dignidad igualdad justicia seguridad juridica debido proceso ' +
    'culpa dolo negligencia imputabilidad imputable autor coautor complice instigador tentativa ' +
    'consumacion tipicidad antijuricidad culpabilidad punibilidad eximente atenuante agravante ' +
    'reparacion indemnizacion dano danos perjuicio perjuicios victima familiar alimentos ' +
    'matrimonio divorcio separacion filiacion patria potestad tenencia custodia adopcion ' +
    'sucesion herencia testamento legado heredero herederos bienes inmueble inmuebles mueble ' +
    'muebles arrendamiento compraventa donacion hipoteca prenda sociedad accion acciones socio ' +
    'socios junta directorio gerente representante apoderado trabajador empleador remuneracion ' +
    'beneficio beneficios utilidad utilidades tributo tributos impuesto impuestos tasa tasas ' +
    'contribucion contribuciones infraccion infracciones sancion sanciones multa multas ' +
    'delito delitos crimen crimenes delincuente delincuentes victima victimas agraviado ' +
    'imputado procesado acusado sentencia resolucion fallo apelacion casacion demanda denuncia ' +
    'querella fiscalia juzgado corte tribunal juez jueza magistrado magistrada abogado abogada ' +
    'defensor defensora patrocinio prueba pruebas testimonio testimonial documento documentos ' +
    'peritaje perito peritos informe informes audiencia juicio debate alegato alegatos ' +
    'fundamento fundamentos motivacion motivaciones parte partes tercero terceros interesado ' +
    'interesados competencia jurisdiccion territorio materia cuantia plazo plazos termino ' +
    'terminos notificacion notificaciones citacion emplazamiento rebeldia nulidad nulidades ' +
    'ejecucion ejecuciones embargo embargos remate adjudicacion inscripcion registro registral ' +
    'predio predios lote lotes terreno terrenos propiedad propiedades poseedor posesion ' +
    'servidumbre usufructo usufructuario arrendador arrendatario inquilino comodato mutuo ' +
    'credito creditos deuda deudas obligacion obligaciones pago pagos acreedor acreedores ' +
    'deudor deudores interes intereses mora moratoria compensacion novacion cesion subrogacion ' +
    'fianza aval garantia garantias incumplimiento resolucion rescision resarcimiento ' +
    'responsabilidad civil penal administrativa disciplinaria contractual extracontractual ' +
    'subjetiva objetiva solidaria mancomunada limitada ilimitada directa indirecta ' +
    'base bases tipo tipos modalidad modalidades violacion violaciones acceso carnal ' +
    'acto sexual actos sexuales consentido consentida consentimiento dignidad humana').split(/\s+/));
const SINGLE_LETTER_WORDS = new Set(['a', 'o', 'y', 'e', 'u']);
export const foldText = (value) => value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
/** Vocabulario real del documento: palabras que ya aparecen separadas. */
export function buildVocabulary(text) {
    const vocab = new Set(COMMON_WORDS);
    for (const raw of text.split(/[^\p{L}\p{N}]+/u)) {
        if (raw.length < 2 || raw.length > 24)
            continue;
        const token = foldText(raw);
        if (!token || /^\d+$/.test(token))
            continue;
        vocab.add(token);
    }
    // Un PDF roto puede dejar «eldelitobasede» como si fuera una palabra. Si la
    // tira se descompone por completo en palabras conocidas, no entra al
    // vocabulario: así la reparación puede separarla en la siguiente pasada.
    for (const token of [...vocab]) {
        if (token.length < 12 || COMMON_WORDS.has(token))
            continue;
        if (fullySegments(token, vocab))
            vocab.delete(token);
    }
    return vocab;
}
/**
 * Indica si una tira se puede cubrir entera con dos o más palabras conocidas.
 * Se exige cobertura total para no confundir palabras largas legítimas
 * («constitucionalidad») con texto pegado.
 */
function fullySegments(token, vocab) {
    const n = token.length;
    if (n < 12)
        return false;
    const reachable = Array(n + 1).fill(false);
    reachable[0] = true;
    for (let i = 0; i < n; i += 1) {
        if (!reachable[i])
            continue;
        // Se excluye la pieza completa solo al inicio: hacen falta al menos dos palabras.
        const maxLen = Math.min(24, i === 0 ? n - 1 : n - i);
        for (let len = 1; len <= maxLen; len += 1) {
            const piece = token.slice(i, i + len);
            if (!vocab.has(piece) && !(len === 1 && SINGLE_LETTER_WORDS.has(piece)))
                continue;
            reachable[i + len] = true;
        }
    }
    return reachable[n];
}
/**
 * Divide una tira de letras pegadas en palabras conocidas. Solo se acepta si
 * al menos el 60 % de las letras pertenecen a palabras del vocabulario y no
 * quedan trozos raros de una o dos letras. Así una palabra normal larga
 * («constitucionalidad») se queda intacta.
 */
function segmentGlued(token, vocab) {
    const folded = foldText(token);
    const n = folded.length;
    if (n < 13)
        return null;
    if (vocab.has(folded))
        return null;
    const best = Array(n + 1).fill(null);
    best[0] = { cost: 0, parts: 0, prev: -1, len: 0 };
    for (let i = 0; i < n; i += 1) {
        const current = best[i];
        if (!current)
            continue;
        const maxLen = Math.min(24, n - i);
        for (let len = 1; len <= maxLen; len += 1) {
            const piece = folded.slice(i, i + len);
            if (!/^[a-z0-9]+$/.test(piece))
                continue;
            const known = vocab.has(piece) || (piece.length === 1 && SINGLE_LETTER_WORDS.has(piece));
            if (!known && piece.length < 2)
                continue;
            // Una palabra conocida cuesta 1; cada letra desconocida cuesta 10.
            const cost = current.cost + (known ? 1 : piece.length * 10);
            const next = i + len;
            if (!best[next] || cost < best[next].cost) {
                best[next] = { cost, parts: current.parts + 1, prev: i, len };
            }
        }
    }
    const end = best[n];
    if (!end || end.parts < 2)
        return null;
    const parts = [];
    let index = n;
    while (index > 0) {
        const node = best[index];
        if (!node)
            return null;
        const start = node.prev;
        const piece = folded.slice(start, index);
        const known = vocab.has(piece) || (piece.length === 1 && SINGLE_LETTER_WORDS.has(piece));
        parts.push({ start, end: index, known });
        index = start;
    }
    parts.reverse();
    // Solo se separa cuando todas las piezas son palabras reales del documento y
    // hay al menos tres. Antes bastaba con que el 60 % de las letras perteneciera
    // a palabras conocidas, y eso partía palabras legítimas:
    // «fundamentales» → «fundamental es», «fundamental» → «fund a mental».
    if (parts.length < 3)
        return null;
    for (const part of parts) {
        if (!part.known)
            return null;
    }
    // Se conservan los caracteres originales (con tildes y mayúsculas).
    return parts.map((part) => token.slice(part.start, part.end)).join(' ');
}
function repairLine(line, vocab) {
    let out = line
        .replace(/[\u00ad\u200b\u200c\u200d\ufeff]/g, '')
        .replace(/\u00a0/g, ' ')
        // Huecos de completar: «edad,________,física» → «edad, física».
        .replace(/_{2,}/g, ' ')
        // Espacios que sobran antes de un signo de puntuación.
        .replace(/\s+([,.;:!?])/g, '$1')
        // Comas o puntos duplicados que dejan los huecos.
        .replace(/([,;:])\s*\1+/g, '$1')
        .replace(/,\s*,/g, ',');
    // Separa palabras que el PDF pegó por cambios de caja o de tipo de carácter.
    out = out
        .replace(/([\p{Ll}])([\p{Lu}])/gu, '$1 $2')
        .replace(/([\p{L}])([\p{N}])/gu, '$1 $2')
        .replace(/([\p{N}])([\p{L}])/gu, '$1 $2')
        .replace(/([.,;:!?])([\p{L}\p{N}¿¡«"(])/gu, (match, punct, next, offset, whole) => {
        const previous = whole[offset - 1] ?? '';
        // No romper decimales ni horas: «2.45», «10:30».
        if (/[.,:]/.test(punct) && /\d/.test(previous) && /\d/.test(next))
            return match;
        return `${punct} ${next}`;
    })
        .replace(/([»”’)])([\p{L}\p{N}¿¡«"(])/gu, '$1 $2')
        .replace(/([\p{L}\p{N}])([¿¡«"“])/gu, '$1 $2')
        // Viñetas pegadas al texto: «•Eldelitobasede» → «• El delito base de».
        .replace(/([•▪◦‣·])([\p{L}\p{N}])/gu, '$1 $2')
        .replace(/([\p{L}\p{N}])([•▪◦‣·])/gu, '$1 $2');
    // Reconstruye tiras largas sin espacios usando el vocabulario del documento.
    out = out.replace(/[\p{L}]{13,}/gu, (token) => segmentGlued(token, vocab) ?? token);
    return out
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\s+([,.;:!?])/g, '$1')
        .replace(/([¿¡])\s+/g, '$1')
        .trim();
}
/**
 * Repara un texto conservando sus saltos de línea (para poder detectar
 * encabezados y páginas). Si se conoce el vocabulario del documento completo,
 * pásalo en `vocabulary`; si no, se construye con el propio texto.
 */
export function repairText(text, vocabulary) {
    if (!text)
        return text;
    const normalized = text.replace(/\r\n?/g, '\n');
    const vocab = vocabulary ?? buildVocabulary(normalized);
    // Une palabras cortadas al final de una línea: «inhabilita-\nción».
    const joined = normalized.replace(/([\p{Ll}])-\s*\n\s*([\p{Ll}])/gu, '$1$2');
    return joined
        .split('\n')
        .map((line) => repairLine(line, vocab))
        .join('\n');
}
/** ¿Todo el texto está en mayúsculas, como un rótulo de diapositiva? */
function isShouty(value) {
    const letters = value.replace(/[^\p{L}]/gu, '');
    if (letters.length < 4)
        return false;
    const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
    // Un rótulo puede traer una letra suelta en minúscula por la extracción
    // («bIEN JURIDICO PROTEGIDO»); se considera gritado si casi todo va en caja
    // alta.
    return upper / letters.length >= 0.8;
}
/**
 * Separa un rótulo de PDF que llegó unido a su contenido:
 * «BIEN JURÍDICO PROTEGIDO • El bien jurídico protegido» → «El bien jurídico
 * protegido». Se queda con el segmento legible, no con el encabezado gritado,
 * y convierte un rótulo totalmente en mayúsculas a escritura natural.
 */
export function stripHeadingLabel(value) {
    if (!value)
        return value;
    const parts = value
        .split(/[•▪◦‣·]+/u)
        .map((part) => part.trim())
        .filter(Boolean);
    let candidate = parts.length > 1
        ? ([...parts].reverse().find((part) => !isShouty(part)) ?? parts[parts.length - 1])
        : value.trim();
    // «BIEN JURÍDICO PROTEGIDO El bien jurídico» → «El bien jurídico».
    candidate = candidate.replace(/^(?:\p{Lu}{2,}(?:\s+\p{Lu}{2,}){1,8})\s+(?=\p{Lu}?\p{Ll})/u, '');
    if (isShouty(candidate))
        candidate = candidate.toLocaleLowerCase('es');
    return candidate.trim();
}
/**
 * Quita de un texto corrido los rótulos de PDF que quedaron pegados al
 * contenido, incluso en medio de una oración:
 * «bIEN JURIDICO PROTEGIDO • El bien jurídico protegido es la Libertad Sexual.»
 * → «El bien jurídico protegido es la libertad sexual.»
 */
export function stripHeadingLabels(value) {
    if (!value)
        return value;
    let out = value;
    for (let pass = 0; pass < 3; pass += 1) {
        const before = out;
        // Segmentos separados por viñetas: se descarta el que es un rótulo.
        out = out
            .split(/[•▪◦‣·]+/u)
            .map((part) => part.trim())
            .filter((part) => part && !isShouty(part))
            .join(' ');
        // Rótulo sin viñeta al inicio: «BIEN JURIDICO PROTEGIDO El bien…».
        out = out.replace(/^(?:\p{Lu}[\p{Lu}\p{M}]{1,}\s+){1,8}(?=[\p{Lu}]?[\p{Ll}])/u, '');
        if (out === before)
            break;
    }
    return out.replace(/[•▪◦‣·]+/gu, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}
/**
 * Palabras que inician una oración en español. Si una de ellas aparece en
 * mayúscula justo después de una minúscula, lo más probable es que el PDF haya
 * pegado un rótulo delante de la oración:
 * «Bien jurídico protegido también El bien jurídico…» → «El bien jurídico…».
 */
const SENTENCE_STARTERS = new Set(('el la los las un una unos unas este esta estos estas ese esa esos esas aquel aquella aquellos aquellas ' +
    'todo toda todos todas cuando si no en para con por se su sus al del como quien quienes donde aunque ' +
    'mientras tambien ademas cada ningun ninguna otro otra otros otras').split(/\s+/));
const HEADING_END_CONNECTOR = /\b(?:de|del|la|el|los|las|un|una|unos|unas|y|o|u|en|con|sin|por|para|que|su|sus|al|como)\s*$/i;
const HEADING_TRAILING_CONNECTOR = /\s+(?:tambi[eé]n|adem[aá]s|incluso|asimismo|entonces|pues)\s*$/i;
const HEADING_STOPWORDS = new Set(('para como cuando donde porque sobre entre desde hasta tambien ademas entonces pues cada todo toda ' +
    'todos todas otro otra otros otras este esta estos estas ese esa esos esas aquel aquella').split(/\s+/));
/** Palabras con contenido suficiente para comparar dos fragmentos. */
function headingTerms(value) {
    return foldText(value)
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((word) => word.length >= 4 && !HEADING_STOPWORDS.has(word));
}
function sharesHeadingTerm(left, right) {
    const terms = new Set(headingTerms(right));
    return headingTerms(left).some((term) => terms.has(term));
}
/**
 * Quita un rótulo que el PDF dejó pegado delante de una oración completa.
 * Solo actúa cuando hay una mayúscula inesperada después de una minúscula y la
 * parte que sigue parece una oración: así no toca nombres propios ni citas.
 */
export function stripGluedHeading(value) {
    if (!value)
        return value;
    let out = value.replace(/\s+/g, ' ').trim();
    for (let pass = 0; pass < 4; pass += 1) {
        const next = stripOneGluedHeading(out);
        if (next === out)
            break;
        out = next;
    }
    return out;
}
function stripOneGluedHeading(value) {
    const boundary = /([\p{Ll}])\s+(?=[\p{Lu}])/gu;
    let match;
    while ((match = boundary.exec(value))) {
        const cut = match.index + match[1].length + 1;
        const start = Math.max(value.lastIndexOf('.', match.index), value.lastIndexOf('!', match.index), value.lastIndexOf('?', match.index), value.lastIndexOf(';', match.index), value.lastIndexOf(':', match.index)) + 1;
        const head = value.slice(start, match.index + 1).trim();
        const tail = value.slice(cut);
        const headWords = head.split(/\s+/).filter(Boolean).length;
        // Un rótulo tiene entre dos y catorce palabras y no termina en conector:
        // si termina en «de», «la», «que»… es una línea partida, no un rótulo.
        if (headWords < 2 || headWords > 14)
            continue;
        if (HEADING_END_CONNECTOR.test(head))
            continue;
        if (tail.split(/\s+/).filter(Boolean).length < 5)
            continue;
        const first = tail.match(/^[\p{Lu}][\p{Ll}]+/u)?.[0] ?? '';
        const looksLikeSentence = SENTENCE_STARTERS.has(foldText(first));
        const endsWithConnector = HEADING_TRAILING_CONNECTOR.test(head);
        if (!looksLikeSentence && !endsWithConnector && !sharesHeadingTerm(head, tail))
            continue;
        return `${value.slice(0, start)}${tail}`.trim();
    }
    return value;
}
/**
 * Limpia el título de una sección para usarlo dentro de una pregunta.
 * «Artículo 175°. Violación sexual mediante engaño» → «Violación sexual
 * mediante engaño». Si solo queda una etiqueta estructural («Página 3»,
 * «Capítulo II»), devuelve cadena vacía: nunca se pregunta por la maqueta.
 */
export function cleanSectionTitle(value) {
    if (!value)
        return '';
    let out = stripHeadingLabel(value)
        .replace(/[«»"“”]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^[\s•▪◦‣·*‒–—-]+/u, '')
        .replace(/^\d{1,3}(?:\.\d{1,3})*[.)-]?\s+/, '');
    out = out
        .replace(/^(?:(?:cap[ií]tulo|t[ií]tulo|secci[oó]n|subsecci[oó]n|art[ií]culo|anexo|ap[eé]ndice|parte|libro|unidad|sesi[oó]n|semana|tema|apartado|p[aá]gina|diapositiva)\s*(?:[ivxlcdm]+|\d+(?:\.\d+)*)?\s*[°º.·:;)\]\-–—]*\s*)/i, '')
        .replace(/^[\s\d.,°º·:;)\]\-–—]+/u, '')
        .replace(HEADING_TRAILING_CONNECTOR, '')
        .trim();
    if (/^(?:p[aá]gina|apartado|secci[oó]n|documento|texto|material|t[ií]tulo|cap[ií]tulo|parte|libro|anexo|unidad|semana|sesi[oó]n|tema|diapositiva)\b/i.test(out)) {
        return '';
    }
    return out;
}
/** Corta las repeticiones de una misma idea dentro de un enunciado. */
export function repeatsSameConcept(value) {
    const words = headingTerms(value);
    if (words.length < 6)
        return false;
    const seen = new Set();
    for (let index = 0; index + 3 <= words.length; index += 1) {
        const trigram = words.slice(index, index + 3).join(' ');
        if (seen.has(trigram))
            return true;
        seen.add(trigram);
    }
    return false;
}
/**
 * Palabras jurídicas frecuentes que un PDF en mayúsculas deja sin tilde.
 * Solo se aplica a términos inequívocos para no cambiar verbos ni nombres.
 */
const SPANISH_ACCENTS = {
    juridico: 'jurídico',
    juridica: 'jurídica',
    juridicos: 'jurídicos',
    juridicas: 'jurídicas',
    victima: 'víctima',
    victimas: 'víctimas',
    sancion: 'sanción',
    sanciones: 'sanciones',
    aplicacion: 'aplicación',
    aplicaciones: 'aplicaciones',
    definicion: 'definición',
    definiciones: 'definiciones',
    regulacion: 'regulación',
    regulaciones: 'regulaciones',
    proteccion: 'protección',
    protecciones: 'protecciones',
    configuracion: 'configuración',
    configuraciones: 'configuraciones',
    relacion: 'relación',
    relaciones: 'relaciones',
    obligacion: 'obligación',
    obligaciones: 'obligaciones',
    legislacion: 'legislación',
    legislaciones: 'legislaciones',
    interpretacion: 'interpretación',
    interpretaciones: 'interpretaciones',
    constitucion: 'constitución',
    constituciones: 'constituciones',
    decision: 'decisión',
    decisiones: 'decisiones',
    ejecucion: 'ejecución',
    ejecuciones: 'ejecuciones',
    investigacion: 'investigación',
    investigaciones: 'investigaciones',
    valoracion: 'valoración',
    valoraciones: 'valoraciones',
    motivacion: 'motivación',
    motivaciones: 'motivaciones',
    notificacion: 'notificación',
    notificaciones: 'notificaciones',
    citacion: 'citación',
    citaciones: 'citaciones',
    tipificacion: 'tipificación',
    calificacion: 'calificación',
    calificaciones: 'calificaciones',
    apelacion: 'apelación',
    apelaciones: 'apelaciones',
    casacion: 'casación',
    casaciones: 'casaciones',
    prision: 'prisión',
    prisiones: 'prisiones',
    detencion: 'detención',
    detenciones: 'detenciones',
    reclusion: 'reclusión',
    reparacion: 'reparación',
    reparaciones: 'reparaciones',
    indemnizacion: 'indemnización',
    indemnizaciones: 'indemnizaciones',
    prescripcion: 'prescripción',
    informacion: 'información',
    informaciones: 'informaciones',
    fundamentacion: 'fundamentación',
    argumentacion: 'argumentación',
    conclusion: 'conclusión',
    conclusiones: 'conclusiones',
    introduccion: 'introducción',
    sesion: 'sesión',
    sesiones: 'sesiones',
    capitulo: 'capítulo',
    capitulos: 'capítulos',
    articulo: 'artículo',
    articulos: 'artículos',
    parrafo: 'párrafo',
    parrafos: 'párrafos',
    codigo: 'código',
    codigos: 'códigos',
    pagina: 'página',
    paginas: 'páginas',
    fiscalia: 'fiscalía',
    genero: 'género',
    etnico: 'étnico',
    etnica: 'étnica',
    politico: 'político',
    politica: 'política',
    economico: 'económico',
    economica: 'económica',
    publico: 'público',
    publica: 'pública',
    basico: 'básico',
    basica: 'básica',
    practico: 'práctico',
    practica: 'práctica',
    teorico: 'teórico',
    teorica: 'teórica',
    analisis: 'análisis',
    diagnostico: 'diagnóstico',
    tramite: 'trámite',
    tramites: 'trámites',
    metodo: 'método',
    metodos: 'métodos',
    caracter: 'carácter',
    regimen: 'régimen',
    examenes: 'exámenes',
    asi: 'así',
    segun: 'según',
    tambien: 'también',
    ademas: 'además',
    despues: 'después',
    razon: 'razón',
    habia: 'había',
    tenia: 'tenía',
    podia: 'podía',
    debia: 'debía',
    solo: 'solo',
};
/** Siglas que no deben convertirse a minúsculas al normalizar un rótulo. */
const KEEP_ACRONYMS = new Set([
    'onu',
    'oea',
    'ue',
    'tcp',
    'tc',
    'pnp',
    'mp',
    'reniec',
    'sunat',
    'sunarp',
    'inei',
    'dni',
    'ruc',
    'igv',
    'iva',
    'ong',
    'sav',
    'sac',
    'eirl',
    'cadh',
    'dudh',
    'pidcp',
    'corteidh',
]);
/** Nombres comunes que, tras un artículo, van en minúscula en español. */
const COMMON_LOWERCASE = new Set([
    'libertad',
    'sexual',
    'sexuales',
    'delito',
    'delitos',
    'pena',
    'penas',
    'conducta',
    'conductas',
    'tipicidad',
    'antijuricidad',
    'antijuridicidad',
    'culpabilidad',
    'consentimiento',
    'victima',
    'victimas',
    'agente',
    'agentes',
    'autor',
    'autores',
    'sujeto',
    'sujetos',
    'objeto',
    'bien',
    'bienes',
    'juridico',
    'juridica',
    'juridicos',
    'juridicas',
    'protegido',
    'protegida',
    'protegidos',
    'protegidas',
    'norma',
    'normas',
    'elemento',
    'elementos',
    'requisito',
    'requisitos',
    'consecuencia',
    'consecuencias',
    'finalidad',
    'finalidades',
    'hecho',
    'hechos',
    'acto',
    'actos',
    'apartado',
    'documento',
]);
const applyAccents = (word) => SPANISH_ACCENTS[foldText(word)] ?? word;
const capitalizeFirst = (word) => word ? word.charAt(0).toLocaleUpperCase('es') + word.slice(1) : word;
/**
 * Deja un texto en escritura natural: quita rótulos gritados, corrige
 * mayúsculas mezcladas («bIEN», «JURIDICO») y repone tildes en palabras
 * jurídicas frecuentes. No cambia nombres propios ni el contenido.
 */
export function normalizeSpanishText(value) {
    if (!value)
        return value;
    let out = stripHeadingLabels(value);
    // Secuencias de dos o más palabras en caja alta: eran encabezados.
    out = out.replace(/(?<![\p{L}])(?:\p{Lu}[\p{Lu}\p{M}]{1,}\s+){1,}\p{Lu}[\p{Lu}\p{M}]{1,}(?![\p{L}])/gu, (run) => {
        const words = run.trim().split(/\s+/);
        return words
            .map((word, index) => {
            if (KEEP_ACRONYMS.has(foldText(word)))
                return word;
            const low = applyAccents(word.toLocaleLowerCase('es'));
            return index === 0 ? capitalizeFirst(low) : low;
        })
            .join(' ');
    });
    // Palabras sueltas: «bIEN» → «bien», «JURIDICO» → «jurídico».
    out = out.replace(/[\p{L}\p{M}]+/gu, (word) => {
        if ([...word].length < 2)
            return word;
        if (KEEP_ACRONYMS.has(foldText(word)))
            return word;
        const upper = word === word.toLocaleUpperCase('es');
        const lower = word === word.toLocaleLowerCase('es');
        if (lower)
            return applyAccents(word);
        if (upper)
            return applyAccents(word.toLocaleLowerCase('es'));
        const rest = word.slice(1);
        if (rest === rest.toLocaleLowerCase('es'))
            return applyAccents(word);
        return applyAccents(word.toLocaleLowerCase('es'));
    });
    // «la Libertad Sexual» → «la libertad sexual» cuando son nombres comunes.
    out = out.replace(/\b(el|la|los|las|un|una|unos|unas|del|de la|de los|de las)\s+(\p{Lu}\p{Ll}+)(?:[ \t]+(\p{Lu}\p{Ll}+))?/gu, (match, article, first, second) => {
        const firstLower = COMMON_LOWERCASE.has(foldText(first))
            ? first.toLocaleLowerCase('es')
            : first;
        const secondLower = second && COMMON_LOWERCASE.has(foldText(second))
            ? second.toLocaleLowerCase('es')
            : second;
        return `${article} ${firstLower}${second ? ` ${secondLower}` : ''}`;
    });
    // Mayúscula inicial de oración y después de los signos de apertura.
    out = out
        .replace(/(^|[.!?]\s+)([\p{Ll}])/gu, (_m, start, letter) => start + letter.toLocaleUpperCase('es'))
        .replace(/([¿¡])(\s*)([\p{Ll}])/gu, (_m, sign, space, letter) => sign + space + letter.toLocaleUpperCase('es'));
    return out
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+([,.;:!?])/g, '$1')
        .trim();
}
//# sourceMappingURL=text.js.map