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
    let knownChars = 0;
    for (const part of parts) {
        const length = part.end - part.start;
        if (!part.known && length < 3)
            return null;
        if (part.known)
            knownChars += length;
    }
    if (knownChars / n < 0.6)
        return null;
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
    return letters === letters.toLocaleUpperCase('es') && /\p{L}/u.test(letters);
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
//# sourceMappingURL=text.js.map